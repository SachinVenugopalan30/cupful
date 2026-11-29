// SPDX-License-Identifier: AGPL-3.0-or-later
//! Google Health v4 total calories: one daily rollup into `google_burn`. Show only; the budget
//! never reads it.

use jiff::ToSpan;
use jiff::civil::Date;
use serde::Deserialize;
use serde_json::json;

use super::read_json;
use super::sync::{Civil, checked, civil, unreadable};
use crate::AppState;
use crate::error::Result;
use crate::sync::WINDOW_DAYS;
use crate::time::now_ms;

#[derive(Deserialize)]
struct Rollups {
    #[serde(default, rename = "rollupDataPoints")]
    points: Vec<Point>,
}
#[derive(Deserialize)]
struct Point {
    #[serde(rename = "civilStartTime")]
    start: Civil,
    #[serde(rename = "totalCalories")]
    total: Option<Total>,
}
#[derive(Deserialize)]
struct Total {
    #[serde(rename = "kcalSum")]
    kcal_sum: f64,
}

/// Stores the last 14 days of total calories (Google's range and page limit for this type).
/// Returns the days stored.
pub(super) async fn sync(s: &AppState, user_id: i64, token: &str, today: Date) -> Result<usize> {
    let body = json!({
        "range": {
            "start": civil(today.saturating_sub((WINDOW_DAYS - 1).days())),
            "end": civil(today.saturating_add(1.day())),
        },
        "windowSizeDays": 1,
        "pageSize": WINDOW_DAYS,
    });
    let res = s
        .google_http
        .post(format!(
            "{}/users/me/dataTypes/total-calories/dataPoints:dailyRollUp",
            s.config.google_health_url
        ))
        .bearer_auth(token)
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await;
    let res = checked(s, user_id, res).await?;
    let Some(rollups) = read_json::<Rollups>(res).await else {
        return Err(unreadable(s, user_id).await?);
    };
    let now = now_ms();
    let mut stored = 0;
    for p in rollups.points {
        let (Some(t), Ok(date)) = (p.total, p.start.date()) else {
            continue;
        };
        // A day's burn is a few thousand kcal; anything outside this is a bad reading.
        if !(0.0..=20_000.0).contains(&t.kcal_sum) {
            continue;
        }
        let date = date.to_string();
        sqlx::query!(
            "INSERT INTO google_burn (user_id, date, kcal, synced_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (user_id, date) DO UPDATE SET kcal = excluded.kcal, synced_at = excluded.synced_at",
            user_id,
            date,
            t.kcal_sum,
            now
        )
        .execute(&s.db)
        .await?;
        stored += 1;
    }
    Ok(stored)
}

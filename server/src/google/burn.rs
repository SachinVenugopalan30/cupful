// SPDX-License-Identifier: AGPL-3.0-or-later
//! Google Health v4 total calories: one daily rollup into `google_burn`. Show only; the budget
//! never reads it.

use jiff::civil::Date;
use serde::Deserialize;

use super::sync::{Civil, daily_rollup};
use crate::AppState;
use crate::error::Result;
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

/// Stores the last 14 days of total calories (Google's range limit for this type). Returns the days
/// stored.
pub(super) async fn sync(s: &AppState, user_id: i64, token: &str, today: Date) -> Result<usize> {
    let rollups: Rollups = daily_rollup(s, user_id, token, today, "total-calories").await?;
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

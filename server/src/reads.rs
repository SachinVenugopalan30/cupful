// SPDX-License-Identifier: AGPL-3.0-or-later
//! Read endpoints for logged data and the budget (PLAN.md §6).

use std::collections::HashMap;

use crate::error::Query;
use axum::Json;
use axum::extract::{Path, State};
use jiff::ToSpan;
use jiff::civil::Date;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;

use crate::AppState;
use crate::auth::User;
use crate::budget::{self, DayActivity, ProfileVersion};
use crate::error::{Error, Result};
use crate::history::{load_meals, meal_json};
use crate::time::parse_date;

const MAX_RANGE_DAYS: i32 = 400;

struct DayRow {
    date: String,
    steps: Option<i64>,
    steps_source: Option<String>,
    gym_minutes: Option<i64>,
    gym_source: Option<String>,
    trained: Option<String>,
    weight_kg: Option<f64>,
}

impl DayRow {
    /// A date with nothing logged.
    fn empty(date: String) -> Self {
        DayRow {
            date,
            steps: None,
            steps_source: None,
            gym_minutes: None,
            gym_source: None,
            trained: None,
            weight_kg: None,
        }
    }

    fn trained(&self) -> Vec<String> {
        self.trained
            .as_deref()
            .and_then(|t| serde_json::from_str(t).ok())
            .unwrap_or_default()
    }

    fn to_json(&self) -> Value {
        json!({
            "date": self.date,
            "steps": self.steps,
            "steps_source": self.steps_source,
            "gym_minutes": self.gym_minutes,
            "gym_source": self.gym_source,
            "trained": self.trained(),
            "weight_kg": self.weight_kg,
        })
    }
}

async fn days_between(db: &SqlitePool, user_id: i64, from: &str, to: &str) -> Result<Vec<DayRow>> {
    Ok(sqlx::query_as!(
        DayRow,
        "SELECT date, steps, steps_source, gym_minutes, gym_source, trained, weight_kg
         FROM days WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date",
        user_id,
        from,
        to
    )
    .fetch_all(db)
    .await?)
}

struct Burn {
    date: String,
    kcal: f64,
    synced_at: i64,
}

/// Google's total calories by date (`google_burn`), for the day and trends reads.
async fn burns_between(
    db: &SqlitePool,
    user_id: i64,
    from: &str,
    to: &str,
) -> Result<HashMap<String, Burn>> {
    let rows = sqlx::query_as!(
        Burn,
        "SELECT date, kcal, synced_at FROM google_burn WHERE user_id = ? AND date BETWEEN ? AND ?",
        user_id,
        from,
        to
    )
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(|b| (b.date.clone(), b)).collect())
}

/// Per-day totals from the meals that count toward Trends. A day with a meal but no items is a
/// logged day with zero calories, not a gap.
struct MealDay {
    date: String,
    kcal: f64,
    protein_g: f64,
    carbs_g: f64,
    fat_g: f64,
    breakfast_kcal: f64,
    lunch_kcal: f64,
    dinner_kcal: f64,
    snack_kcal: f64,
}

/// Rounds four non-negative averages to whole kcal with the largest-remainder method, so the
/// parts still add up to the rounded total.
fn rounded_kcal(values: [f64; 4]) -> [i64; 4] {
    let target = values.iter().sum::<f64>().round() as i64;
    let mut out = values.map(|v| v.floor() as i64);
    let mut order: Vec<usize> = (0..4).collect();
    order.sort_by(|&a, &b| {
        let fa = values[a] - values[a].floor();
        let fb = values[b] - values[b].floor();
        fb.partial_cmp(&fa).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut left = target - out.iter().sum::<i64>();
    for i in order {
        if left <= 0 {
            break;
        }
        out[i] += 1;
        left -= 1;
    }
    out
}

pub async fn day(
    State(s): State<AppState>,
    user: User,
    Path(date): Path<String>,
) -> Result<Json<Value>> {
    let date = parse_date(&date)?.to_string();
    let row = days_between(&s.db, user.id, &date, &date).await?.pop();
    let burn = burns_between(&s.db, user.id, &date, &date)
        .await?
        .remove(&date);
    let mut out = row.unwrap_or(DayRow::empty(date)).to_json();
    out["burned_kcal"] = json!(burn.as_ref().map(|b| b.kcal.round() as i64));
    out["burned_synced_at"] = json!(
        burn.map(|b| crate::time::rfc3339(b.synced_at))
            .transpose()?
    );
    Ok(Json(out))
}

#[derive(Deserialize)]
pub struct Range {
    pub(crate) from: String,
    pub(crate) to: String,
}

pub(crate) fn check_span(from: Date, to: Date) -> Result<()> {
    if !(0..MAX_RANGE_DAYS).contains(&(to - from).get_days()) {
        return Err(Error::bad_request(format!(
            "`from` must be on or before `to`, at most {MAX_RANGE_DAYS} days apart"
        )));
    }
    Ok(())
}

pub async fn days(
    State(s): State<AppState>,
    user: User,
    Query(r): Query<Range>,
) -> Result<Json<Value>> {
    let (from, to) = (parse_date(&r.from)?, parse_date(&r.to)?);
    check_span(from, to)?;
    let (f, t) = (from.to_string(), to.to_string());
    let rows = days_between(&s.db, user.id, &f, &t).await?;
    let burns = burns_between(&s.db, user.id, &f, &t).await?;
    // A day with a burn but no logged row is still listed, as an empty day carrying its burn.
    let mut rows = rows;
    for date in burns.keys() {
        if !rows.iter().any(|r| &r.date == date) {
            rows.push(DayRow::empty(date.clone()));
        }
    }
    rows.sort_by(|a, b| a.date.cmp(&b.date));
    let days: Vec<Value> = rows
        .iter()
        .map(|r| {
            let mut v = r.to_json();
            v["burned_kcal"] = json!(burns.get(&r.date).map(|b| b.kcal.round() as i64));
            v
        })
        .collect();
    Ok(Json(json!({ "days": days })))
}

#[derive(Deserialize)]
pub struct DateQuery {
    date: String,
}

pub async fn meals(
    State(s): State<AppState>,
    user: User,
    Query(q): Query<DateQuery>,
) -> Result<Json<Value>> {
    let date = parse_date(&q.date)?.to_string();
    let mut meals = load_meals(&s.db, user.id, &date, &date).await?;
    meals.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(Json(json!({
        "meals": meals.iter().map(meal_json).collect::<Vec<_>>(),
    })))
}

/// The budget for `date` from already-loaded inputs (`weight` = latest weigh-in on or before
/// it, `row` = that day's activity), or `None` before the first profile version.
fn day_budget(
    date: Date,
    versions: &[ProfileVersion],
    weight: Option<f64>,
    row: Option<&DayRow>,
) -> Option<budget::Budget> {
    let version = budget::version_on(date, versions)?;
    let activity = row.map_or_else(DayActivity::default, |r| DayActivity {
        steps: r.steps,
        gym_minutes: r.gym_minutes,
        trained: r.trained(),
    });
    Some(budget::compute(date, version, weight, &activity))
}

/// One entry per date in the range, for the Trends charts.
pub async fn trends(
    State(s): State<AppState>,
    user: User,
    Query(r): Query<Range>,
) -> Result<Json<Value>> {
    let (from, to) = (parse_date(&r.from)?, parse_date(&r.to)?);
    check_span(from, to)?;
    let (f, t) = (from.to_string(), to.to_string());
    let versions = crate::profile::versions(&s.db, user.id).await?;
    let rows = days_between(&s.db, user.id, &f, &t).await?;
    let by_date: HashMap<&str, &DayRow> = rows.iter().map(|r| (r.date.as_str(), r)).collect();
    let burns = burns_between(&s.db, user.id, &f, &t).await?;
    let meal_days = sqlx::query_as!(
        MealDay,
        r#"SELECT m.date AS "date!",
                  coalesce(sum(i.kcal), 0.0) AS "kcal!: f64",
                  coalesce(sum(i.protein_g), 0.0) AS "protein_g!: f64",
                  coalesce(sum(i.carbs_g), 0.0) AS "carbs_g!: f64",
                  coalesce(sum(i.fat_g), 0.0) AS "fat_g!: f64",
                  coalesce(sum(CASE WHEN m.meal_type = 'breakfast' THEN i.kcal END), 0.0)
                      AS "breakfast_kcal!: f64",
                  coalesce(sum(CASE WHEN m.meal_type = 'lunch' THEN i.kcal END), 0.0)
                      AS "lunch_kcal!: f64",
                  coalesce(sum(CASE WHEN m.meal_type = 'dinner' THEN i.kcal END), 0.0)
                      AS "dinner_kcal!: f64",
                  coalesce(sum(CASE WHEN m.meal_type = 'snack' THEN i.kcal END), 0.0)
                      AS "snack_kcal!: f64"
           FROM meals m LEFT JOIN meal_items i ON i.meal_id = m.id
           WHERE m.user_id = ? AND m.deleted_at IS NULL AND m.date BETWEEN ? AND ?
           GROUP BY m.date
           ORDER BY m.date"#,
        user.id,
        f,
        t
    )
    .fetch_all(&s.db)
    .await?;
    let by_meal_date: HashMap<&str, &MealDay> =
        meal_days.iter().map(|r| (r.date.as_str(), r)).collect();
    let n = meal_days.len() as f64;
    let averages = if meal_days.is_empty() {
        Value::Null
    } else {
        let (protein, carbs, fat) = meal_days.iter().fold((0.0, 0.0, 0.0), |a, m| {
            (a.0 + m.protein_g, a.1 + m.carbs_g, a.2 + m.fat_g)
        });
        json!({
            "protein_g": crate::nutrition::r1(protein / n),
            "carbs_g": crate::nutrition::r1(carbs / n),
            "fat_g": crate::nutrition::r1(fat / n),
        })
    };
    let meal_mix = if meal_days.is_empty() {
        Value::Null
    } else {
        let sum = |pick: fn(&MealDay) -> f64| meal_days.iter().map(pick).sum::<f64>() / n;
        let [breakfast, lunch, dinner, snack] = rounded_kcal([
            sum(|m| m.breakfast_kcal),
            sum(|m| m.lunch_kcal),
            sum(|m| m.dinner_kcal),
            sum(|m| m.snack_kcal),
        ]);
        json!({
            "breakfast": breakfast,
            "lunch": lunch,
            "dinner": dinner,
            "snack": snack,
        })
    };
    // Budgets carry the latest weigh-in forward (§7), starting from before the range.
    let history = crate::history::load_meals(&s.db, user.id, &f, &t).await?;
    let top = crate::history::top_meals(history, 5);
    let mut weight = sqlx::query_scalar!(
        "SELECT weight_kg AS \"w!: f64\" FROM days
         WHERE user_id = ? AND date < ? AND weight_kg IS NOT NULL ORDER BY date DESC LIMIT 1",
        user.id,
        f
    )
    .fetch_optional(&s.db)
    .await?;
    let days: Vec<Value> = from
        .series(1.day())
        .take_while(|d| *d <= to)
        .map(|date| {
            let key = date.to_string();
            let row = by_date.get(key.as_str()).copied();
            weight = row.and_then(|r| r.weight_kg).or(weight);
            let budget = day_budget(date, &versions, weight, row);
            json!({
                "date": key,
                "eaten_kcal": by_meal_date.get(key.as_str()).map(|m| m.kcal.round() as i64),
                "budget_kcal": budget.map(|b| b.budget.round() as i64),
                "weight_kg": row.and_then(|r| r.weight_kg),
                "steps": row.and_then(|r| r.steps),
                "gym_minutes": row.and_then(|r| r.gym_minutes),
                "burned_kcal": burns.get(&key).map(|b| b.kcal.round() as i64),
            })
        })
        .collect();
    Ok(Json(
        json!({ "days": days, "averages": averages, "meal_mix": meal_mix, "top_meals": top }),
    ))
}

/// Recomputed from current data every time (PLAN.md §7 "History").
pub async fn budget(
    State(s): State<AppState>,
    user: User,
    Path(date): Path<String>,
) -> Result<Json<budget::Budget>> {
    let date = parse_date(&date)?;
    let versions = crate::profile::versions(&s.db, user.id).await?;
    let d = date.to_string();
    let weight = sqlx::query_scalar!(
        "SELECT weight_kg AS \"w!: f64\" FROM days
         WHERE user_id = ? AND date <= ? AND weight_kg IS NOT NULL ORDER BY date DESC LIMIT 1",
        user.id,
        d
    )
    .fetch_optional(&s.db)
    .await?;
    let day = days_between(&s.db, user.id, &d, &d).await?.pop();
    day_budget(date, &versions, weight, day.as_ref())
        .map(Json)
        .ok_or_else(|| {
            Error::conflict(format!(
                "no profile in effect on {date}; save your profile first"
            ))
        })
}

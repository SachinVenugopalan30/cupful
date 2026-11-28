// SPDX-License-Identifier: AGPL-3.0-or-later
use super::*;

async fn burn(g: &MockServer, response: ResponseTemplate) {
    Mock::given(method("POST"))
        .and(path(format!("/v4{BURN}")))
        .respond_with(response)
        .mount(g)
        .await;
}

#[tokio::test]
async fn sync_stores_total_calories_for_day_and_trends_reads() {
    let (g, _, state, mut a) = setup().await;
    link(&state, user_id(&state, "admin").await, 3600).await;
    let (y, t) = (day(-1), day(0));
    Mock::given(method("POST"))
        .and(path(format!("/v4{ROLLUP}")))
        .respond_with(rollups(&[(y, "9000")]))
        .mount(&g)
        .await;
    exercise(&g, vec![]).await;
    burn(&g, burn_rollups(&[(y, 2310.6), (t, 1204.2)])).await;
    let body = synced(&mut a).await;
    assert_eq!(body["burned"], 2);
    assert!(body.get("burn_error").is_none(), "{body}");

    let (_, d) = a.get(&format!("/api/days/{y}")).await;
    assert_eq!(d["burned_kcal"], 2311);
    assert!(d["burned_synced_at"].is_string());
    let (_, d) = a.get(&format!("/api/days/{}", day(-2))).await;
    assert_eq!(
        (d["burned_kcal"].clone(), d["burned_synced_at"].clone()),
        (json!(null), json!(null))
    );

    let (_, r) = a.get(&format!("/api/days?from={y}&to={t}")).await;
    let range: Vec<(Value, Value)> = r["days"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| (d["burned_kcal"].clone(), d["steps"].clone()))
        .collect();
    assert_eq!(
        range,
        vec![(json!(2311), json!(9000)), (json!(1204), json!(null))],
        "a burn-only day is listed too"
    );

    let (_, tr) = a.get(&format!("/api/trends?from={}&to={t}", day(-2))).await;
    let burned: Vec<Value> = tr["days"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["burned_kcal"].clone())
        .collect();
    assert_eq!(burned, vec![json!(null), json!(2311), json!(1204)]);

    // 14 civil days ending today, at most 14 points a page (Google's limits for this type).
    let reqs = g.received_requests().await.unwrap();
    let req = reqs
        .iter()
        .find(|r| {
            r.url
                .path()
                .ends_with("total-calories/dataPoints:dailyRollUp")
        })
        .unwrap();
    let sent: Value = serde_json::from_slice(&req.body).unwrap();
    let (s, e) = (day(-13), day(1));
    assert_eq!(
        sent["range"]["start"]["date"],
        json!({"year": s.year(), "month": s.month(), "day": s.day()})
    );
    assert_eq!(
        sent["range"]["end"]["date"],
        json!({"year": e.year(), "month": e.month(), "day": e.day()})
    );
    assert_eq!(
        (sent["windowSizeDays"].clone(), sent["pageSize"].clone()),
        (json!(1), json!(14))
    );

    // A resync replaces the day's value.
    g.reset().await;
    steps_empty(&g).await;
    exercise(&g, vec![]).await;
    burn(&g, burn_rollups(&[(t, 1890.0)])).await;
    synced(&mut a).await;
    let (_, d) = a.get(&format!("/api/days/{t}")).await;
    assert_eq!(d["burned_kcal"], 1890);
}

#[tokio::test]
async fn burn_failure_keeps_steps_and_missing_scope_asks_to_reconnect() {
    let (g, _, state, mut a) = setup().await;
    link(&state, user_id(&state, "admin").await, 3600).await;
    Mock::given(method("POST"))
        .and(path(format!("/v4{ROLLUP}")))
        .respond_with(rollups(&[(day(-1), "700")]))
        .mount(&g)
        .await;
    exercise(&g, vec![]).await;
    Mock::given(method("POST"))
        .and(path(format!("/v4{BURN}")))
        .respond_with(ResponseTemplate::new(500))
        .up_to_n_times(1)
        .mount(&g)
        .await;
    let body = synced(&mut a).await;
    assert_eq!(body["changed"], 1);
    assert_eq!(body["burned"], 0);
    assert!(body["burn_error"].is_string());
    let (_, st) = a.get("/api/google").await;
    assert!(st["last_error"].is_string());

    burn(&g, ResponseTemplate::new(403)).await;
    let (status, body) = a.post("/api/google/sync", json!({})).await;
    assert_eq!(
        (status, &body["code"]),
        (StatusCode::CONFLICT, &json!("reconnect"))
    );
    let (_, d) = a.get(&format!("/api/days/{}", day(-1))).await;
    assert_eq!(d["steps"], 700, "steps are stored despite the burn error");
}

#[tokio::test]
async fn b_never_sees_a_burn() {
    let (g, app, state, mut a) = setup().await;
    link(&state, user_id(&state, "admin").await, 3600).await;
    steps_empty(&g).await;
    exercise(&g, vec![]).await;
    burn(&g, burn_rollups(&[(day(-1), 2000.0)])).await;
    synced(&mut a).await;
    let mut b = user(&app, &state, "bob").await;
    b.put("/api/profile", profile_body()).await;
    let (_, d) = b.get(&format!("/api/days/{}", day(-1))).await;
    assert_eq!(d["burned_kcal"], json!(null));
    let (_, tr) = b
        .get(&format!("/api/trends?from={}&to={}", day(-1), day(-1)))
        .await;
    assert_eq!(tr["days"][0]["burned_kcal"], json!(null));
}

#[tokio::test]
async fn a_reconnect_need_wins_over_a_steps_error() {
    let (g, _, state, mut a) = setup().await;
    link(&state, user_id(&state, "admin").await, 3600).await;
    Mock::given(method("POST"))
        .and(path(format!("/v4{ROLLUP}")))
        .respond_with(ResponseTemplate::new(500))
        .mount(&g)
        .await;
    exercise(&g, vec![]).await;
    burn(&g, ResponseTemplate::new(403)).await;
    let (status, body) = a.post("/api/google/sync", json!({})).await;
    assert_eq!(
        (status, &body["code"]),
        (StatusCode::CONFLICT, &json!("reconnect"))
    );
}

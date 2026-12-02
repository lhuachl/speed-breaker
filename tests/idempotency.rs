//! Contrato de `Idempotency-Key` (ADR 0009), probado contra PostgreSQL real con
//! un caso de uso de prueba que sigue el mismo patrón que usarán los módulos:
//! reclamar, trabajar y guardar la respuesta en una sola transacción.

mod common;

use axum::{Router, body::Body, http::Request, http::StatusCode, routing::post};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use speed_breaker::api::routes::apply_common_layers;
use speed_breaker::infrastructure::idempotency::{
    self, Claim, IdempotencyKey, Idempotent, StoredResponse,
};
use speed_breaker::shared::errors::AppError;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

async fn workspace(db: &PgPool, email: &str) -> Uuid {
    let session = common::register(db, email).await;
    common::personal_workspace_id(db, &session)
        .await
        .parse()
        .unwrap()
}

async fn demo_table(db: &PgPool) {
    sqlx::query("CREATE TABLE demo_ops (id uuid PRIMARY KEY, amount text NOT NULL)")
        .execute(db)
        .await
        .unwrap();
}

async fn demo_count(db: &PgPool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM demo_ops")
        .fetch_one(db)
        .await
        .unwrap()
}

/// Caso de uso de prueba. `pause_secs` mantiene la transacción abierta tras
/// reclamar la clave para forzar la concurrencia; `fail` simula un error de negocio.
async fn demo_operation(
    db: PgPool,
    workspace_id: Uuid,
    key: IdempotencyKey,
    body: Value,
    pause_secs: f64,
    fail: bool,
) -> Result<Idempotent<Value>, AppError> {
    let mut tx = db.begin().await?;
    let fingerprint = idempotency::fingerprint("POST /demo", &body)?;
    if let Claim::Replay(stored) =
        idempotency::claim(&mut tx, workspace_id, &key, &fingerprint).await?
    {
        return Ok(Idempotent::Replay(stored));
    }

    let id = Uuid::now_v7();
    sqlx::query("INSERT INTO demo_ops (id, amount) VALUES ($1, $2)")
        .bind(id)
        .bind(body["amount"].as_str().unwrap_or_default())
        .execute(&mut *tx)
        .await?;
    sqlx::query("SELECT pg_sleep($1)")
        .bind(pause_secs)
        .execute(&mut *tx)
        .await?;
    if fail {
        return Err(AppError::invalid_field(
            "amount",
            "rejected by the use case",
        ));
    }

    let response = json!({ "id": id, "amount": body["amount"] });
    idempotency::store(&mut tx, workspace_id, &key, StatusCode::CREATED, &response).await?;
    tx.commit().await?;
    Ok(Idempotent::Fresh(response))
}

fn key(raw: &str) -> IdempotencyKey {
    IdempotencyKey::parse(raw).unwrap()
}

fn body_of(result: Idempotent<Value>) -> (bool, Value) {
    match result {
        Idempotent::Fresh(value) => (false, value),
        Idempotent::Replay(StoredResponse { body, .. }) => (true, body),
    }
}

#[sqlx::test]
async fn repeating_a_key_replays_the_response_without_running_twice(db: PgPool) {
    demo_table(&db).await;
    let ws = workspace(&db, "idem-replay@example.com").await;
    let body = json!({ "amount": "12.50" });

    let first = demo_operation(db.clone(), ws, key("k-1"), body.clone(), 0.0, false)
        .await
        .unwrap();
    let second = demo_operation(db.clone(), ws, key("k-1"), body, 0.0, false)
        .await
        .unwrap();

    let (first_replayed, first_body) = body_of(first);
    let (second_replayed, second_body) = body_of(second);
    assert!(!first_replayed);
    assert!(second_replayed);
    assert_eq!(first_body, second_body);
    assert_eq!(demo_count(&db).await, 1);
}

#[sqlx::test]
async fn reusing_a_key_with_another_body_is_rejected(db: PgPool) {
    demo_table(&db).await;
    let ws = workspace(&db, "idem-reuse@example.com").await;

    demo_operation(
        db.clone(),
        ws,
        key("k-1"),
        json!({ "amount": "1" }),
        0.0,
        false,
    )
    .await
    .unwrap();
    let err = demo_operation(
        db.clone(),
        ws,
        key("k-1"),
        json!({ "amount": "2" }),
        0.0,
        false,
    )
    .await
    .unwrap_err();

    assert!(matches!(err, AppError::IdempotencyKeyReused), "{err:?}");
    assert_eq!(demo_count(&db).await, 1);
}

#[sqlx::test]
async fn keys_are_scoped_to_their_workspace(db: PgPool) {
    demo_table(&db).await;
    let ws_a = workspace(&db, "idem-a@example.com").await;
    let ws_b = workspace(&db, "idem-b@example.com").await;
    let body = json!({ "amount": "5" });

    demo_operation(db.clone(), ws_a, key("same"), body.clone(), 0.0, false)
        .await
        .unwrap();
    let in_b = demo_operation(db.clone(), ws_b, key("same"), body, 0.0, false)
        .await
        .unwrap();

    assert!(
        !body_of(in_b).0,
        "another workspace must not see the replay"
    );
    assert_eq!(demo_count(&db).await, 2);
}

#[sqlx::test]
async fn a_failed_operation_releases_the_key(db: PgPool) {
    demo_table(&db).await;
    let ws = workspace(&db, "idem-fail@example.com").await;
    let body = json!({ "amount": "9" });

    demo_operation(db.clone(), ws, key("retry"), body.clone(), 0.0, true)
        .await
        .unwrap_err();
    let retried = demo_operation(db.clone(), ws, key("retry"), body, 0.0, false)
        .await
        .unwrap();

    assert!(!body_of(retried).0, "the retry must run the operation");
    assert_eq!(demo_count(&db).await, 1);
}

#[sqlx::test]
async fn concurrent_requests_with_the_same_key_run_once(db: PgPool) {
    demo_table(&db).await;
    let ws = workspace(&db, "idem-race@example.com").await;
    let body = json!({ "amount": "100" });

    // La primera mantiene la transacción abierta; la segunda llega mientras tanto
    // y debe esperar en el índice único hasta el commit.
    let slow = tokio::spawn(demo_operation(
        db.clone(),
        ws,
        key("race"),
        body.clone(),
        0.5,
        false,
    ));
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    let fast = tokio::spawn(demo_operation(
        db.clone(),
        ws,
        key("race"),
        body,
        0.0,
        false,
    ));

    let (slow_replayed, slow_body) = body_of(slow.await.unwrap().unwrap());
    let (fast_replayed, fast_body) = body_of(fast.await.unwrap().unwrap());
    assert!(!slow_replayed);
    assert!(fast_replayed);
    assert_eq!(slow_body, fast_body);
    assert_eq!(demo_count(&db).await, 1);
}

#[sqlx::test]
async fn purge_removes_only_expired_keys(db: PgPool) {
    demo_table(&db).await;
    let ws = workspace(&db, "idem-purge@example.com").await;
    for raw in ["old", "new"] {
        demo_operation(
            db.clone(),
            ws,
            key(raw),
            json!({ "amount": raw }),
            0.0,
            false,
        )
        .await
        .unwrap();
    }
    sqlx::query(
        "UPDATE idempotency_keys SET created_at = now() - interval '25 hours' WHERE key = 'old'",
    )
    .execute(&db)
    .await
    .unwrap();

    let cutoff = chrono::Utc::now() - idempotency::RETENTION;
    assert_eq!(idempotency::purge_older_than(&db, cutoff).await.unwrap(), 1);
    let left: Vec<String> = sqlx::query_scalar("SELECT key FROM idempotency_keys")
        .fetch_all(&db)
        .await
        .unwrap();
    assert_eq!(left, vec!["new".to_owned()]);
}

// ------------------------------------------------------------- extractores

async fn optional_key(key: Option<IdempotencyKey>) -> String {
    key.map(|k| k.as_str().to_owned()).unwrap_or_default()
}

async fn required_key(key: IdempotencyKey) -> String {
    key.as_str().to_owned()
}

async fn call(app: Router, header: Option<&str>) -> (StatusCode, Vec<u8>) {
    let mut request = Request::builder().method("POST").uri("/t");
    if let Some(value) = header {
        request = request.header("Idempotency-Key", value);
    }
    let response = app
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, bytes.to_vec())
}

#[tokio::test]
async fn the_header_is_optional_or_required_depending_on_the_extractor() {
    let optional = apply_common_layers(Router::new().route("/t", post(optional_key)));
    let required = apply_common_layers(Router::new().route("/t", post(required_key)));

    assert_eq!(
        call(optional.clone(), Some("abc")).await,
        (StatusCode::OK, b"abc".to_vec())
    );
    assert_eq!(
        call(optional.clone(), None).await,
        (StatusCode::OK, Vec::new())
    );
    assert_eq!(
        call(required.clone(), Some("abc")).await,
        (StatusCode::OK, b"abc".to_vec())
    );

    for (app, header) in [(optional, Some("has space")), (required, None)] {
        let (status, bytes) = call(app, header).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        let error: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(error["error"]["code"], "VALIDATION_FAILED");
    }
}

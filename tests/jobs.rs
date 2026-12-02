//! Cola de trabajos en PostgreSQL (ADR 0004) y su primer consumidor, la purga
//! de datos de autenticación vencidos. El tiempo se controla pasando `now`.

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use chrono::{Duration, Utc};
use serde_json::json;
use speed_breaker::infrastructure::jobs::{
    self, DEFAULT_MAX_ATTEMPTS, JobFuture, JobHandler, NewJob, Outcome, Worker,
};
use speed_breaker::modules::identity::{application, jobs as identity_jobs};
use sqlx::PgPool;
use uuid::Uuid;

fn counting_handler(counter: Arc<AtomicUsize>) -> JobHandler {
    Arc::new(move |_db, _payload| {
        let counter = counter.clone();
        Box::pin(async move {
            counter.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }) as JobFuture
    })
}

fn failing_handler() -> JobHandler {
    Arc::new(|_db, _payload| Box::pin(async { Err("boom".to_owned()) }) as JobFuture)
}

fn panicking_handler() -> JobHandler {
    Arc::new(|_db, _payload| {
        Box::pin(async {
            if std::hint::black_box(true) {
                panic!("handler exploded");
            }
            Ok::<(), String>(())
        }) as JobFuture
    })
}

async fn enqueue_now(db: &PgPool, kind: &str) -> Uuid {
    jobs::enqueue(
        db,
        NewJob {
            kind,
            payload: json!({}),
            run_at: Utc::now(),
            dedupe_key: None,
        },
    )
    .await
    .unwrap()
    .expect("enqueued")
}

async fn status_of(db: &PgPool, id: Uuid) -> (String, i32, Option<String>) {
    sqlx::query_as("SELECT status, attempts, last_error FROM jobs WHERE id = $1")
        .bind(id)
        .fetch_one(db)
        .await
        .unwrap()
}

#[sqlx::test]
async fn a_job_runs_once_and_is_marked_succeeded(db: PgPool) {
    let counter = Arc::new(AtomicUsize::new(0));
    let worker = Worker::new(db.clone()).register("test.ok", counting_handler(counter.clone()));
    let id = enqueue_now(&db, "test.ok").await;

    assert_eq!(
        worker.run_once(Utc::now()).await.unwrap(),
        Outcome::Succeeded(id)
    );
    assert_eq!(worker.run_once(Utc::now()).await.unwrap(), Outcome::Idle);
    assert_eq!(counter.load(Ordering::SeqCst), 1);
    assert_eq!(status_of(&db, id).await.0, "succeeded");
}

#[sqlx::test]
async fn a_future_job_is_not_claimed_before_its_time(db: PgPool) {
    let counter = Arc::new(AtomicUsize::new(0));
    let worker = Worker::new(db.clone()).register("test.ok", counting_handler(counter.clone()));
    let now = Utc::now();
    jobs::enqueue(
        &db,
        NewJob {
            kind: "test.ok",
            payload: json!({}),
            run_at: now + Duration::hours(1),
            dedupe_key: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(worker.run_once(now).await.unwrap(), Outcome::Idle);
    assert!(matches!(
        worker.run_once(now + Duration::hours(2)).await.unwrap(),
        Outcome::Succeeded(_)
    ));
    assert_eq!(counter.load(Ordering::SeqCst), 1);
}

#[sqlx::test]
async fn concurrent_claims_never_take_the_same_job(db: PgPool) {
    enqueue_now(&db, "test.ok").await;

    let claims = (0..8).map(|_| {
        let db = db.clone();
        tokio::spawn(async move { jobs::claim_next(&db, Utc::now()).await.unwrap() })
    });
    let mut claimed = 0;
    for handle in claims {
        if handle.await.unwrap().is_some() {
            claimed += 1;
        }
    }
    assert_eq!(claimed, 1);
}

#[sqlx::test]
async fn a_failing_job_is_retried_with_backoff_and_then_marked_failed(db: PgPool) {
    let worker = Worker::new(db.clone()).register("test.fail", failing_handler());
    let id = enqueue_now(&db, "test.fail").await;
    let mut now = Utc::now();

    // Primer fallo: vuelve a pending con el error y un run_at 10 s después.
    assert_eq!(worker.run_once(now).await.unwrap(), Outcome::Failed(id));
    let (status, attempts, last_error) = status_of(&db, id).await;
    assert_eq!((status.as_str(), attempts), ("pending", 1));
    assert_eq!(last_error.as_deref(), Some("boom"));
    assert_eq!(
        worker.run_once(now + Duration::seconds(5)).await.unwrap(),
        Outcome::Idle
    );

    // Los siguientes intentos hasta agotar max_attempts.
    for _ in 1..DEFAULT_MAX_ATTEMPTS {
        now += Duration::hours(2);
        assert_eq!(worker.run_once(now).await.unwrap(), Outcome::Failed(id));
    }
    let (status, attempts, _) = status_of(&db, id).await;
    assert_eq!(
        (status.as_str(), attempts),
        ("failed", DEFAULT_MAX_ATTEMPTS)
    );
    assert_eq!(
        worker.run_once(now + Duration::days(1)).await.unwrap(),
        Outcome::Idle
    );
}

#[sqlx::test]
async fn a_panicking_handler_counts_as_a_failure_and_keeps_the_worker_alive(db: PgPool) {
    let worker = Worker::new(db.clone()).register("test.panic", panicking_handler());
    let id = enqueue_now(&db, "test.panic").await;

    assert_eq!(
        worker.run_once(Utc::now()).await.unwrap(),
        Outcome::Failed(id)
    );
    let (status, _, last_error) = status_of(&db, id).await;
    assert_eq!(status, "pending");
    assert!(last_error.unwrap().contains("panicked"));
}

#[sqlx::test]
async fn a_job_without_handler_fails_permanently(db: PgPool) {
    let worker = Worker::new(db.clone());
    let id = enqueue_now(&db, "test.unknown").await;

    assert_eq!(
        worker.run_once(Utc::now()).await.unwrap(),
        Outcome::Failed(id)
    );
    assert_eq!(status_of(&db, id).await.0, "failed");
}

#[sqlx::test]
async fn only_one_pending_job_per_dedupe_key(db: PgPool) {
    let now = Utc::now();
    assert!(
        jobs::schedule_once(&db, "test.periodic", now)
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        jobs::schedule_once(&db, "test.periodic", now)
            .await
            .unwrap()
            .is_none()
    );

    let pending: i64 = sqlx::query_scalar("SELECT count(*) FROM jobs WHERE kind = 'test.periodic'")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(pending, 1);
}

#[sqlx::test]
async fn an_abandoned_running_job_is_recovered(db: PgPool) {
    // El job ya era ejecutable cuando un worker lo tomó y el proceso cayó.
    let crashed_at = Utc::now() - Duration::hours(1);
    let id = jobs::enqueue(
        &db,
        NewJob {
            kind: "test.ok",
            payload: json!({}),
            run_at: crashed_at - Duration::minutes(1),
            dedupe_key: None,
        },
    )
    .await
    .unwrap()
    .expect("enqueued");
    jobs::claim_next(&db, crashed_at)
        .await
        .unwrap()
        .expect("claimed");
    assert_eq!(status_of(&db, id).await.0, "running");

    Worker::new(db.clone())
        .maintenance(Utc::now())
        .await
        .unwrap();
    assert_eq!(status_of(&db, id).await.0, "pending");
}

#[sqlx::test]
async fn purge_removes_only_expired_auth_data(db: PgPool) {
    let now = Utc::now();
    let alice = common::register(&db, "purge@example.com").await;
    let user_id = Uuid::parse_str(&alice.user_id).unwrap();

    for (state, expires_at) in [
        ("old-state", now - Duration::minutes(1)),
        ("live-state", now + Duration::minutes(5)),
    ] {
        sqlx::query("INSERT INTO oauth_states (state, nonce, pkce_verifier, expires_at) VALUES ($1, 'n', 'v', $2)")
            .bind(state)
            .bind(expires_at)
            .execute(&db)
            .await
            .unwrap();
    }
    // Una sesión vencida hace más que la retención; la del registro sigue viva.
    sqlx::query(
        "INSERT INTO sessions (id, user_id, family_id, refresh_token_hash, expires_at)
         VALUES ($1, $2, $3, 'old-hash', $4)",
    )
    .bind(Uuid::now_v7())
    .bind(user_id)
    .bind(Uuid::now_v7())
    .bind(now - Duration::days(application::EXPIRED_SESSION_RETENTION_DAYS + 1))
    .execute(&db)
    .await
    .unwrap();

    let report = application::purge_expired(&db, now).await.unwrap();
    assert_eq!((report.oauth_states, report.sessions), (1, 1));

    let states: Vec<String> = sqlx::query_scalar("SELECT state FROM oauth_states")
        .fetch_all(&db)
        .await
        .unwrap();
    assert_eq!(states, vec!["live-state".to_owned()]);
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions WHERE user_id = $1")
        .bind(user_id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(
        sessions, 1,
        "the live session from registration must survive"
    );
}

#[sqlx::test]
async fn the_purge_job_runs_and_schedules_its_next_pass(db: PgPool) {
    let worker = Worker::new(db.clone()).register(
        identity_jobs::PURGE_EXPIRED,
        identity_jobs::purge_expired_handler(),
    );
    jobs::schedule_once(&db, identity_jobs::PURGE_EXPIRED, Utc::now())
        .await
        .unwrap();

    assert!(matches!(
        worker.run_once(Utc::now()).await.unwrap(),
        Outcome::Succeeded(_)
    ));

    let next_run: chrono::DateTime<Utc> =
        sqlx::query_scalar("SELECT run_at FROM jobs WHERE kind = $1 AND status = 'pending'")
            .bind(identity_jobs::PURGE_EXPIRED)
            .fetch_one(&db)
            .await
            .unwrap();
    let delay = next_run - Utc::now();
    assert!(
        delay > Duration::minutes(55) && delay <= Duration::hours(1),
        "next run in {delay}"
    );
}

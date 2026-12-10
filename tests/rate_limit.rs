//! Rate limiting de las rutas de autenticación contra el router real.
//!
//! Cada prueba usa un único router (y por tanto un único juego de contadores),
//! porque `Client::new` crea un estado nuevo por cliente.
//!
//! Garantías probadas:
//! - el límite por email frena el credential stuffing aunque se rote la IP;
//! - el límite por IP es común a registro, login y refresh;
//! - sin proxy de confianza, falsificar `X-Forwarded-For` no salta el límite;
//! - la respuesta es 429 con `Retry-After` y el esquema de error común.

mod common;

use axum::http::{Method, StatusCode, header::RETRY_AFTER};
use common::*;
use serde_json::json;
use speed_breaker::config::RateLimitConfig;
use sqlx::PgPool;

fn limits(
    auth_per_minute: u32,
    login_attempts_per_email: u32,
    trust_forwarded_for: bool,
) -> RateLimitConfig {
    RateLimitConfig {
        auth_per_minute,
        login_attempts_per_email,
        trust_forwarded_for,
    }
}

async fn login_from(
    client: &Client,
    ip: &str,
    email: &str,
) -> (StatusCode, axum::http::HeaderMap, serde_json::Value) {
    client
        .send_full(
            Method::POST,
            "/api/v1/auth/login",
            Some(json!({ "email": email, "password": "wrong-password-123" })),
            &[("x-forwarded-for", ip)],
        )
        .await
}

#[sqlx::test]
async fn login_is_limited_per_email_even_when_the_ip_rotates(db: PgPool) {
    register(&db, "victim@example.com").await;
    let client = Client::from_app(app_with_limits(db, limits(100, 2, true)), None);

    assert_eq!(
        login_from(&client, "198.51.100.1", "victim@example.com")
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        login_from(&client, "198.51.100.2", "victim@example.com")
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );

    let (status, headers, body) = login_from(&client, "198.51.100.3", "VICTIM@example.com").await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");
    assert_eq!(body["error"]["code"], "RATE_LIMITED");
    assert!(
        body["error"]["request_id"]
            .as_str()
            .unwrap()
            .starts_with("req_")
    );

    let retry_after: u64 = headers
        .get(RETRY_AFTER)
        .expect("Retry-After header")
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!((1..=15 * 60).contains(&retry_after));
    assert_eq!(body["error"]["details"]["retry_after_seconds"], retry_after);
}

#[sqlx::test]
async fn the_ip_limit_is_shared_by_all_auth_routes(db: PgPool) {
    let client = Client::from_app(app_with_limits(db, limits(3, 100, true)), None);
    let ip = [("x-forwarded-for", "203.0.113.10")];

    // Tres peticiones a rutas distintas consumen el mismo cupo por IP.
    let attempts = [
        (
            "/api/v1/auth/login",
            json!({ "email": "a@example.com", "password": "wrong-password-1" }),
        ),
        (
            "/api/v1/auth/refresh",
            json!({ "refresh_token": "sbr_invalid" }),
        ),
        (
            "/api/v1/auth/login",
            json!({ "email": "b@example.com", "password": "wrong-password-1" }),
        ),
    ];
    for (uri, body) in attempts {
        let (status, _, _) = client.send_full(Method::POST, uri, Some(body), &ip).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{uri}");
    }

    let (status, _, body) = client
        .send_full(
            Method::POST,
            "/api/v1/auth/register",
            Some(json!({ "email": "c@example.com", "password": PASSWORD, "display_name": "C" })),
            &ip,
        )
        .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");

    // Otra IP tiene su propio cupo.
    let (status, _, _) = login_from(&client, "203.0.113.11", "d@example.com").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn a_spoofed_forwarded_for_does_not_bypass_the_limit_without_a_trusted_proxy(db: PgPool) {
    let client = Client::from_app(app_with_limits(db, limits(2, 100, false)), None);

    let mut statuses = Vec::new();
    for i in 0..3 {
        let ip = format!("192.0.2.{i}");
        let email = format!("spoof{i}@example.com");
        statuses.push(login_from(&client, &ip, &email).await.0);
    }

    assert_eq!(
        statuses,
        vec![
            StatusCode::UNAUTHORIZED,
            StatusCode::UNAUTHORIZED,
            StatusCode::TOO_MANY_REQUESTS
        ]
    );
}

#[sqlx::test]
async fn a_rate_limited_request_never_reaches_the_handler(db: PgPool) {
    // Con cupo 1, el segundo registro se rechaza antes de crear la cuenta.
    let client = Client::from_app(app_with_limits(db.clone(), limits(1, 100, false)), None);
    let body = |email: &str| json!({ "email": email, "password": PASSWORD, "display_name": "X" });

    assert_eq!(
        client
            .post("/api/v1/auth/register", body("first@example.com"))
            .await
            .0,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        client
            .post("/api/v1/auth/register", body("second@example.com"))
            .await
            .0,
        StatusCode::TOO_MANY_REQUESTS
    );

    let created: i64 =
        sqlx::query_scalar("SELECT count(*) FROM users WHERE email = 'second@example.com'")
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(created, 0);
}

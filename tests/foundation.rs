//! Contrato transversal de la Fase 1: errores con esquema común, request_id,
//! salud, OpenAPI y captura de pánicos. No requiere PostgreSQL real: la base
//! apunta a un puerto cerrado para comprobar el camino de error.

use std::time::Duration;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header::CONTENT_TYPE},
    response::Response,
    routing::get,
};
use http_body_util::BodyExt;
use serde_json::Value;
use speed_breaker::api::{routes::apply_common_layers, routes::build_router, state::AppState};
use speed_breaker::config::{AuthConfig, RateLimitConfig};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;

fn unreachable_state() -> AppState {
    let db = PgPoolOptions::new()
        .acquire_timeout(Duration::from_millis(300))
        .connect_lazy("postgres://speed:speed@127.0.0.1:1/none")
        .expect("lazy pool");
    AppState::new(db, test_auth(), &RateLimitConfig::default())
}

fn test_auth() -> AuthConfig {
    AuthConfig {
        jwt_secret: "0123456789abcdef0123456789abcdef".to_owned(),
        access_ttl_seconds: 900,
        refresh_ttl_seconds: 1_209_600,
        google: None,
    }
}

async fn send(app: Router, uri: &str) -> Response {
    let request = Request::builder()
        .uri(uri)
        .body(Body::empty())
        .expect("request");
    app.oneshot(request).await.expect("infallible service")
}

async fn json_body(response: Response) -> Value {
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    serde_json::from_slice(&bytes).expect("json body")
}

fn request_id_header(response: &Response) -> String {
    response
        .headers()
        .get("x-request-id")
        .expect("x-request-id header")
        .to_str()
        .expect("ascii header")
        .to_owned()
}

#[tokio::test]
async fn health_is_ok_and_carries_request_id() {
    let response = send(build_router(unreachable_state()), "/health").await;

    assert_eq!(response.status(), StatusCode::OK);
    let id = request_id_header(&response);
    assert!(id.starts_with("req_"), "unexpected id: {id}");
    assert_eq!(
        json_body(response).await,
        serde_json::json!({ "status": "ok" })
    );
}

#[tokio::test]
async fn request_ids_are_unique_per_request() {
    let app = build_router(unreachable_state());
    let first = request_id_header(&send(app.clone(), "/health").await);
    let second = request_id_header(&send(app, "/health").await);
    assert_ne!(first, second);
}

#[tokio::test]
async fn unknown_route_uses_the_common_error_envelope() {
    let response = send(build_router(unreachable_state()), "/no/such/route").await;
    let header_id = request_id_header(&response);

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        response.headers().get(CONTENT_TYPE).unwrap(),
        "application/json"
    );

    let body = json_body(response).await;
    assert_eq!(body["error"]["code"], "RESOURCE_NOT_FOUND");
    assert_eq!(body["error"]["request_id"], header_id);
    assert!(body["error"]["message"].is_string());
    assert!(body["error"]["details"].is_object());
}

#[tokio::test]
async fn readiness_fails_with_503_when_database_is_down() {
    let response = send(build_router(unreachable_state()), "/ready").await;
    let header_id = request_id_header(&response);

    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    let body = json_body(response).await;
    assert_eq!(body["error"]["code"], "SERVICE_UNAVAILABLE");
    assert_eq!(body["error"]["details"]["dependency"], "database");
    assert_eq!(body["error"]["request_id"], header_id);
}

#[tokio::test]
async fn panicking_handler_becomes_a_500_with_envelope() {
    async fn boom() -> &'static str {
        panic!("intentional test panic");
    }

    let app = apply_common_layers(Router::new().route("/boom", get(boom)));
    let response = send(app, "/boom").await;
    let header_id = request_id_header(&response);

    assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    let body = json_body(response).await;
    assert_eq!(body["error"]["code"], "INTERNAL_ERROR");
    assert_eq!(body["error"]["message"], "An unexpected error occurred.");
    assert_eq!(body["error"]["request_id"], header_id);
}

#[tokio::test]
async fn openapi_contract_is_served_as_json() {
    let response = send(build_router(unreachable_state()), "/api/v1/openapi.json").await;

    assert_eq!(response.status(), StatusCode::OK);
    let body = json_body(response).await;
    assert!(body["openapi"].is_string());
    assert_eq!(body["info"]["title"], "Speed-Breaker API");
}

/// El cliente web se genera desde `web/src/lib/api/openapi.json`. Si el
/// contrato cambia y nadie ejecuta `make openapi`, esta prueba lo detecta.
#[test]
fn openapi_contract_committed_for_the_web_client_is_up_to_date() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/web/src/lib/api/openapi.json");
    let committed = std::fs::read_to_string(path).expect("web/src/lib/api/openapi.json exists");
    let current = speed_breaker::api::openapi::pretty_json();
    assert!(
        committed.trim_end() == current.trim_end(),
        "web/src/lib/api/openapi.json está desfasado: ejecuta `make openapi`"
    );
}

#[tokio::test]
async fn scalar_docs_page_is_served() {
    let response = send(build_router(unreachable_state()), "/docs").await;
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn wrong_method_uses_the_common_error_envelope() {
    let request = Request::builder()
        .method("POST")
        .uri("/health")
        .body(Body::empty())
        .expect("request");
    let response = build_router(unreachable_state())
        .oneshot(request)
        .await
        .expect("infallible service");
    let header_id = request_id_header(&response);

    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    let body = json_body(response).await;
    assert_eq!(body["error"]["code"], "METHOD_NOT_ALLOWED");
    assert_eq!(body["error"]["request_id"], header_id);
}

#[tokio::test]
async fn the_docker_health_probe_reports_a_running_server_as_healthy() {
    use speed_breaker::bootstrap::probe_health;

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    tokio::spawn(axum::serve(listener, build_router(unreachable_state())).into_future());

    let probe_addr = addr.clone();
    let healthy =
        tokio::task::spawn_blocking(move || probe_health(&probe_addr, Duration::from_secs(2)))
            .await
            .unwrap();
    assert!(healthy, "a running server must be healthy");
}

#[tokio::test]
async fn the_docker_health_probe_fails_when_nothing_listens() {
    use speed_breaker::bootstrap::probe_health;

    // Reserva un puerto y lo libera: nadie escucha ahí.
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let healthy = tokio::task::spawn_blocking(move || {
        probe_health(&format!("127.0.0.1:{port}"), Duration::from_millis(300))
    })
    .await
    .unwrap();
    assert!(!healthy);
}

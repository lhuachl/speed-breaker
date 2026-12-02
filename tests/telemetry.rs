//! Integración con Sentry (ADR 0008) usando el transporte de prueba del SDK:
//! no sale nada a la red y se inspeccionan los eventos que se habrían enviado.
//!
//! Garantías probadas:
//! - un error interno (500) produce un evento con el mismo `request_id` que la
//!   cabecera `x-request-id` de la respuesta;
//! - los errores de cliente (4xx) no se envían;
//! - un pánico en un handler se reporta;
//! - el evento no lleva datos de la petición (sin PII).

use std::sync::{Arc, Mutex};

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode},
    routing::get,
};
use sentry::protocol::Event;
use speed_breaker::{
    api::routes::apply_common_layers, infrastructure::telemetry::sentry_layers,
    shared::errors::AppError,
};
use tower::ServiceExt;
use tracing_subscriber::layer::SubscriberExt;

async fn internal_failure() -> Result<&'static str, AppError> {
    Err(AppError::internal(std::io::Error::other(
        "database exploded",
    )))
}

async fn not_found() -> Result<&'static str, AppError> {
    Err(AppError::NotFound)
}

async fn panics() -> &'static str {
    panic!("handler exploded on purpose");
}

/// Hace una petición al router real (con sus capas comunes) dentro de un cliente
/// de Sentry de prueba y devuelve el estado, el `x-request-id` y los eventos.
fn request_capturing_events(path: &'static str) -> (StatusCode, String, Vec<Event<'static>>) {
    let outcome = Arc::new(Mutex::new(None));
    let slot = outcome.clone();

    let events = sentry::test::with_captured_events(move || {
        let subscriber = tracing_subscriber::registry().with(sentry_layers());
        tracing::subscriber::with_default(subscriber, || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            runtime.block_on(async {
                let app = apply_common_layers(
                    Router::new()
                        .route("/fail", get(internal_failure))
                        .route("/missing", get(not_found))
                        .route("/panic", get(panics)),
                );
                let response = app
                    .oneshot(Request::get(path).body(Body::empty()).unwrap())
                    .await
                    .unwrap();
                let request_id = response.headers()["x-request-id"]
                    .to_str()
                    .unwrap()
                    .to_owned();
                *slot.lock().unwrap() = Some((response.status(), request_id));
            });
        });
    });

    let (status, request_id) = outcome.lock().unwrap().take().expect("request ran");
    (status, request_id, events)
}

#[test]
fn an_internal_error_reaches_sentry_tagged_with_its_request_id() {
    let (status, request_id, events) = request_capturing_events("/fail");

    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(events.len(), 1, "exactly one error event");
    let event = &events[0];
    assert_eq!(event.level, sentry::Level::Error);
    assert_eq!(event.tags.get("request_id"), Some(&request_id));
}

#[test]
fn client_errors_are_not_sent_to_sentry() {
    let (status, _, events) = request_capturing_events("/missing");

    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(events.is_empty(), "4xx must not create Sentry events");
}

#[test]
fn a_handler_panic_is_reported() {
    let (status, request_id, events) = request_capturing_events("/panic");

    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert!(
        events
            .iter()
            .any(|event| event.tags.get("request_id") == Some(&request_id)),
        "the panic must be reported with its request_id"
    );
}

#[test]
fn events_carry_no_request_data() {
    let (_, _, events) = request_capturing_events("/fail");

    let event = &events[0];
    assert!(event.request.is_none(), "no request body, headers or URL");
    assert!(event.user.is_none(), "no user or IP address");
}

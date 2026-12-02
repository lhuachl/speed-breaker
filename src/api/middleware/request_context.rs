//! Contexto por petición: asigna `request_id`, aplica el timeout global,
//! abre un span de tracing con el id y expone el id a `AppError` mediante un
//! task-local, para que cada error lleve el mismo `request_id` que el log.

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    extract::Request,
    http::HeaderValue,
    middleware::Next,
    response::{IntoResponse, Response},
};
use sentry::{Hub, SentryFutureExt};
use tracing::Instrument;
use uuid::Uuid;

use crate::shared::errors::AppError;

/// Cabecera de respuesta con el identificador de la petición.
pub const REQUEST_ID_HEADER: &str = "x-request-id";
/// Tiempo máximo de una petición; al superarlo se responde 408.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

tokio::task_local! {
    static REQUEST_ID: String;
}

/// Id de la petición en curso. Fuera de una petición devuelve `req_unknown`.
pub fn current_request_id() -> String {
    REQUEST_ID
        .try_with(Clone::clone)
        .unwrap_or_else(|_| "req_unknown".to_owned())
}

fn new_request_id() -> String {
    format!("req_{}", Uuid::now_v7().simple())
}

/// Middleware que envuelve cada petición: `request_id`, timeout, span de tracing y hub de Sentry.
pub async fn request_context(req: Request, next: Next) -> Response {
    let request_id = new_request_id();
    let span = tracing::info_span!(
        "request",
        request_id = %request_id,
        method = %req.method(),
        path = %req.uri().path(),
    );

    let handle = async move {
        let started = Instant::now();
        let response = match tokio::time::timeout(REQUEST_TIMEOUT, next.run(req)).await {
            Ok(response) => response,
            Err(_) => {
                tracing::warn!("request timed out");
                AppError::Timeout.into_response()
            }
        };
        tracing::info!(
            status = response.status().as_u16(),
            latency_ms = started.elapsed().as_millis() as u64,
            "request completed"
        );
        response
    };

    // Hub propio por petición: los eventos de Sentry llevan el mismo request_id
    // que los logs. Sin Sentry configurado es un no-op.
    let hub = Arc::new(Hub::new_from_top(Hub::current()));
    hub.configure_scope(|scope| scope.set_tag("request_id", &request_id));

    let mut response = REQUEST_ID
        .scope(request_id.clone(), handle.instrument(span).bind_hub(hub))
        .await;

    if let Ok(value) = HeaderValue::from_str(&request_id) {
        response.headers_mut().insert(REQUEST_ID_HEADER, value);
    }
    response
}

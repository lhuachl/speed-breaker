//! Composición del router HTTP y capas transversales.

use std::any::Any;

use axum::{
    Router,
    middleware::from_fn,
    response::{IntoResponse, Response},
    routing::get,
};
use tower_http::catch_panic::CatchPanicLayer;
use utoipa::OpenApi;
use utoipa_scalar::{Scalar, Servable};

use crate::api::health;
use crate::api::middleware::request_context::request_context;
use crate::api::openapi::{ApiDoc, openapi_json};
use crate::api::state::AppState;
use crate::modules::analytics::http as analytics_http;
use crate::modules::finance::http as finance_http;
use crate::modules::identity::http as identity_http;
use crate::modules::pages::http as pages_http;
use crate::modules::projects::http as projects_http;
use crate::modules::time_tracking::http as time_http;
use crate::shared::errors::AppError;

/// Router completo de la aplicación.
pub fn build_router(state: AppState) -> Router {
    let api = Router::new()
        .route("/health", get(health::health))
        .route("/ready", get(health::ready))
        .route("/api/v1/openapi.json", get(openapi_json))
        .merge(identity_http::routes())
        .merge(projects_http::routes())
        .merge(time_http::routes())
        .merge(pages_http::routes())
        .merge(finance_http::routes())
        .merge(analytics_http::routes())
        .with_state(state);

    let api = api.merge(Scalar::with_url("/docs", ApiDoc::openapi()));

    // El fallback va antes de las capas: así las rutas no encontradas también
    // reciben request_id y pasan por el mismo contexto que el resto.
    apply_common_layers(
        api.fallback(|| async { AppError::NotFound })
            .method_not_allowed_fallback(|| async { AppError::MethodNotAllowed }),
    )
}

/// Capas comunes a cualquier router de la aplicación. Se expone para que los
/// tests puedan verificar el comportamiento transversal sobre rutas de prueba.
pub fn apply_common_layers<S>(router: Router<S>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    router
        .layer(CatchPanicLayer::custom(panic_response))
        .layer(from_fn(request_context))
}

fn panic_response(_panic: Box<dyn Any + Send + 'static>) -> Response {
    tracing::error!("handler panicked");
    AppError::internal(std::io::Error::other("handler panicked")).into_response()
}

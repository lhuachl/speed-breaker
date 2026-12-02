//! Sondas de vida y disponibilidad. Fuera del prefijo `/api/v1`.

use axum::{Json, extract::State};
use serde::Serialize;

use crate::api::state::AppState;
use crate::shared::errors::AppError;

#[derive(Debug, Serialize)]
/// Respuesta de las sondas de salud.
pub struct Status {
    /// `ok` (proceso vivo) o `ready` (base de datos disponible).
    pub status: &'static str,
}

/// Liveness: el proceso responde. No toca dependencias.
pub async fn health() -> Json<Status> {
    Json(Status { status: "ok" })
}

/// Readiness: la base de datos responde. Si no, 503 con el esquema de error.
pub async fn ready(State(state): State<AppState>) -> Result<Json<Status>, AppError> {
    sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await
        .map_err(|err| {
            tracing::warn!(error = %err, "database readiness check failed");
            AppError::Unavailable {
                dependency: "database",
            }
        })?;
    Ok(Json(Status { status: "ready" }))
}

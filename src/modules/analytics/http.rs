//! Handlers HTTP de Analytics. Solo lectura: exigen `viewer`.

use axum::{Json, Router, extract::State, routing::get};
use chrono::NaiveDate;
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use crate::api::extractors::{ApiPath, ApiQuery, WorkspaceCtx};
use crate::api::state::AppState;
use crate::modules::analytics::application::{self as analytics, ProjectEconomicsView};
use crate::modules::identity::application::Role;
use crate::shared::errors::AppError;

/// Ruta de la economía de un proyecto.
#[derive(Debug, Deserialize)]
pub struct ProjectPath {
    project_id: Uuid,
}

/// Ventana del informe, en días locales de la zona horaria del workspace
/// (ADR 0011, ADR 0012).
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct EconomicsQuery {
    /// Primer día incluido (ISO 8601). Sin él, las transacciones no tienen
    /// límite inferior y las horas empiezan 365 días antes del final.
    pub from: Option<NaiveDate>,
    /// Último día incluido (ISO 8601). Sin él, las transacciones no tienen
    /// límite superior y las horas terminan hoy (en la zona del workspace).
    pub to: Option<NaiveDate>,
}

/// Economía de un proyecto: ingresos, gastos y neto por divisa de las
/// transacciones vinculadas vigentes (`occurred_at` en la ventana), horas de la
/// ventana de horas (como mucho 366 días), su valor a la tarifa del proyecto y
/// el neto por hora. Nunca suma divisas distintas. Los días se cortan en la zona
/// horaria del workspace, que se devuelve en `timezone`.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/analytics/projects/{project_id}/economics",
    tag = "analytics",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("project_id" = Uuid, Path, description = "Project identifier"),
        EconomicsQuery
    ),
    responses(
        (status = 200, body = ProjectEconomicsView), (status = 401), (status = 403), (status = 404),
        (status = 422, description = "to before from, or an hours window over 366 days")
    )
)]
pub async fn project_economics(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<ProjectPath>,
    ApiQuery(query): ApiQuery<EconomicsQuery>,
) -> Result<Json<ProjectEconomicsView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        analytics::project_economics(
            &state.db,
            ctx.workspace_id,
            path.project_id,
            query.from,
            query.to,
        )
        .await?,
    ))
}

/// Rutas del módulo, todas bajo `/api/v1/workspaces/{workspace_id}/analytics`.
pub fn routes() -> Router<AppState> {
    Router::new().route(
        "/api/v1/workspaces/{workspace_id}/analytics/projects/{project_id}/economics",
        get(project_economics),
    )
}

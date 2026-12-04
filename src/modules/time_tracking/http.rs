//! Handlers HTTP del registro de tiempo. Solo interpretan la petición, comprueban
//! el rol mínimo, invocan un caso de uso y devuelven la respuesta.
//!
//! Permisos: leer exige `viewer`; escribir, `editor`. El temporizador exige un
//! usuario con sesión (una API key recibe 403). Cada miembro ve y gestiona solo
//! sus entradas; admin y owner, las de todos.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use chrono::NaiveDate;
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use crate::api::extractors::{ApiJson, ApiPath, ApiQuery, WorkspaceCtx};
use crate::api::state::AppState;
use crate::modules::identity::application::Role;
use crate::modules::time_tracking::application::{
    self as time, Access, CreateEntry, EntryFilter, EntrySort, StartTimer, SummaryRequest,
    TimeEntryView, TimeSummary, TimerState, UpdateEntry,
};
use crate::shared::errors::AppError;
use crate::shared::pagination::{Page, PageQuery};

fn access(ctx: &WorkspaceCtx) -> Access {
    Access {
        is_admin: ctx.role.satisfies(Role::Admin),
        user_id: ctx.require_user().ok(),
    }
}

// ------------------------------------------------------------- peticiones

/// Ruta de una entrada: `{workspace_id}/time/entries/{id}`.
#[derive(Debug, Deserialize)]
pub struct IdPath {
    id: Uuid,
}

/// Filtros, orden y paginación del listado de entradas.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListEntriesQuery {
    /// Solo las de este usuario. Pedir las de otro exige admin.
    pub user_id: Option<Uuid>,
    /// Solo las de este proyecto.
    pub project_id: Option<Uuid>,
    /// Solo las de esta tarea.
    pub task_id: Option<Uuid>,
    /// Empezadas ese día (local del workspace) o después.
    pub from: Option<NaiveDate>,
    /// Empezadas ese día (local del workspace) o antes.
    pub to: Option<NaiveDate>,
    /// Solo facturables (`true`) o no facturables (`false`).
    pub billable: Option<bool>,
    /// `-started_at` (por defecto) o `started_at`.
    pub sort: Option<String>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor` por la página anterior.
    pub cursor: Option<String>,
}

/// Rango y filtros del resumen.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SummaryQuery {
    /// Primer día (ISO 8601), local en la zona horaria del workspace.
    pub from: NaiveDate,
    /// Último día (ISO 8601), local en la zona horaria del workspace; como mucho
    /// 366 días después de `from`.
    pub to: NaiveDate,
    /// Solo el tiempo de este usuario. Pedir el de otro exige admin.
    pub user_id: Option<Uuid>,
    /// Solo el tiempo de este proyecto.
    pub project_id: Option<Uuid>,
}

// ------------------------------------------------------------ temporizador

/// Temporizador en marcha del usuario en este workspace. Responde siempre 200:
/// `running` es `null` si no hay ninguno aquí.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/time/timer", tag = "time",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    responses(
        (status = 200, body = TimerState), (status = 401),
        (status = 403, description = "API keys have no timer"), (status = 404), (status = 422)
    )
)]
pub async fn get_timer(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
) -> Result<Json<TimerState>, AppError> {
    ctx.require(Role::Viewer)?;
    let user_id = ctx.require_user()?;
    Ok(Json(
        time::current_timer(&state.db, ctx.workspace_id, user_id).await?,
    ))
}

/// Arranca un temporizador. Un usuario solo tiene uno en marcha en todos sus
/// workspaces: si ya hay otro, 409 con `running_entry_id` y `workspace_id` en `details`.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/time/timer/start", tag = "time",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = StartTimer,
    responses(
        (status = 201, body = TimeEntryView), (status = 401),
        (status = 403, description = "Viewer or API key"), (status = 404),
        (status = 409, description = "A timer is already running for this user"),
        (status = 422, description = "Invalid input or unknown project/task")
    )
)]
pub async fn start_timer(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<StartTimer>,
) -> Result<(StatusCode, Json<TimeEntryView>), AppError> {
    ctx.require(Role::Editor)?;
    let user_id = ctx.require_user()?;
    let entry = time::start_timer(&state.db, ctx.workspace_id, user_id, body).await?;
    Ok((StatusCode::CREATED, Json(entry)))
}

/// Para el temporizador del usuario en este workspace; 404 si no hay ninguno aquí.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/time/timer/stop", tag = "time",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    responses(
        (status = 200, body = TimeEntryView), (status = 401),
        (status = 403, description = "Viewer or API key"),
        (status = 404, description = "No running timer in this workspace"), (status = 422)
    )
)]
pub async fn stop_timer(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
) -> Result<Json<TimeEntryView>, AppError> {
    ctx.require(Role::Editor)?;
    let user_id = ctx.require_user()?;
    Ok(Json(
        time::stop_timer(&state.db, ctx.workspace_id, user_id).await?,
    ))
}

// ---------------------------------------------------------------- entradas

/// Entradas de tiempo: las propias o, para admin, las de todos.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/time/entries", tag = "time",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), ListEntriesQuery),
    responses(
        (status = 200, body = Page<TimeEntryView>), (status = 401),
        (status = 403, description = "Another user's entries without admin"),
        (status = 404), (status = 422)
    )
)]
pub async fn list_entries(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<ListEntriesQuery>,
) -> Result<Json<Page<TimeEntryView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let sort = EntrySort::parse(query.sort.as_deref())?;
    let page = PageQuery {
        limit: query.limit,
        cursor: query.cursor,
    }
    .parse()?;
    let filter = EntryFilter {
        user_id: query.user_id,
        project_id: query.project_id,
        task_id: query.task_id,
        from: query.from,
        to: query.to,
        billable: query.billable,
    };
    Ok(Json(
        time::list_entries(
            &state.db,
            ctx.workspace_id,
            access(&ctx),
            &filter,
            sort,
            &page,
        )
        .await?,
    ))
}

/// Crea una entrada manual cerrada (`stopped_at > started_at`).
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/time/entries", tag = "time",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = CreateEntry,
    responses(
        (status = 201, body = TimeEntryView), (status = 401),
        (status = 403, description = "Viewer, or another user's time without admin"),
        (status = 404), (status = 422, description = "Invalid interval or unknown project/task")
    )
)]
pub async fn create_entry(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<CreateEntry>,
) -> Result<(StatusCode, Json<TimeEntryView>), AppError> {
    ctx.require(Role::Editor)?;
    let entry = time::create_entry(&state.db, ctx.workspace_id, access(&ctx), body).await?;
    Ok((StatusCode::CREATED, Json(entry)))
}

/// Una entrada propia (o de cualquiera, para admin).
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/time/entries/{id}", tag = "time",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Time entry identifier")
    ),
    responses((status = 200, body = TimeEntryView), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn get_entry(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<TimeEntryView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        time::get_entry(&state.db, ctx.workspace_id, access(&ctx), path.id).await?,
    ))
}

/// Modifica una entrada propia (o de cualquiera, para admin).
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/time/entries/{id}", tag = "time",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Time entry identifier")
    ),
    request_body = UpdateEntry,
    responses(
        (status = 200, body = TimeEntryView), (status = 401), (status = 403), (status = 404),
        (status = 422, description = "Invalid interval or unknown project/task")
    )
)]
pub async fn update_entry(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<UpdateEntry>,
) -> Result<Json<TimeEntryView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        time::update_entry(&state.db, ctx.workspace_id, access(&ctx), path.id, body).await?,
    ))
}

/// Borra una entrada propia (o de cualquiera, para admin).
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/time/entries/{id}", tag = "time",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Time entry identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn delete_entry(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Editor)?;
    time::delete_entry(&state.db, ctx.workspace_id, access(&ctx), path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Horas por proyecto y por día en un rango. Solo entradas cerradas. Los días
/// son locales en la zona horaria del workspace, que se devuelve en `timezone`.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/time/summary", tag = "time",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), SummaryQuery),
    responses(
        (status = 200, body = TimeSummary), (status = 401),
        (status = 403, description = "Another user's time without admin"),
        (status = 404), (status = 422)
    )
)]
pub async fn get_summary(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<SummaryQuery>,
) -> Result<Json<TimeSummary>, AppError> {
    ctx.require(Role::Viewer)?;
    let request = SummaryRequest {
        from: query.from,
        to: query.to,
        user_id: query.user_id,
        project_id: query.project_id,
    };
    Ok(Json(
        time::summary(&state.db, ctx.workspace_id, access(&ctx), &request).await?,
    ))
}

/// Rutas del módulo, todas bajo `/api/v1/workspaces/{workspace_id}/time`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/workspaces/{workspace_id}/time/timer",
            get(get_timer),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/time/timer/start",
            post(start_timer),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/time/timer/stop",
            post(stop_timer),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/time/entries",
            get(list_entries).post(create_entry),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/time/entries/{id}",
            get(get_entry).patch(update_entry).delete(delete_entry),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/time/summary",
            get(get_summary),
        )
}

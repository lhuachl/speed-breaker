//! Handlers HTTP de proyectos y tareas. Solo interpretan la petición, comprueban
//! el rol mínimo, invocan un caso de uso y devuelven la respuesta.
//!
//! Permisos: leer exige `viewer`; crear, modificar y borrar tareas, `editor`;
//! borrar un proyecto entero, `admin`, porque arrastra en cascada todas sus
//! tareas (también las de otros miembros). Un editor puede archivarlo.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{delete, get, post},
};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use crate::api::extractors::{Actor, ApiJson, ApiPath, ApiQuery, WorkspaceCtx};
use crate::api::state::AppState;
use crate::modules::identity::application::Role;
use crate::modules::projects::application::{
    self as projects, CreateProject, CreateTask, LinkTransaction, LinkedTransactionView,
    LookupProjectTransactions, ProjectFilter, ProjectView, TaskFilter, TaskPageRequest, TaskView,
    TransactionProject, UpdateProject, UpdateTask, WorkspaceTaskFilter,
};
use crate::modules::projects::domain::{
    DayBound, ProjectSort, ProjectStatus, TaskAgenda, TaskPriority, TaskSort, TaskStatus,
};
use crate::shared::errors::AppError;
use crate::shared::pagination::{Limit, Page, PageQuery};

// ------------------------------------------------------------- peticiones

/// Ruta de un recurso del workspace: `{workspace_id}/.../{id}`.
#[derive(Debug, Deserialize)]
pub struct IdPath {
    id: Uuid,
}

/// Filtros, orden y paginación del listado de proyectos.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListProjectsQuery {
    /// Solo proyectos en este estado.
    pub status: Option<ProjectStatus>,
    /// `-created_at` (por defecto, más recientes primero) o `created_at`.
    pub sort: Option<String>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor` por la página anterior.
    pub cursor: Option<String>,
}

/// Filtros, orden y paginación de los listados de tareas.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListTasksQuery {
    /// Solo tareas en este estado.
    pub status: Option<TaskStatus>,
    /// Solo tareas con esta prioridad.
    pub priority: Option<TaskPriority>,
    /// Solo tareas de este responsable.
    pub assignee_id: Option<Uuid>,
    /// Fecha límite igual o posterior (ISO 8601).
    pub due_from: Option<NaiveDate>,
    /// Fecha límite igual o anterior (ISO 8601).
    pub due_to: Option<NaiveDate>,
    /// `true` para listar solo tareas raíz (sin padre).
    pub root_only: Option<bool>,
    /// `position` (por defecto), `created_at` o `-created_at`.
    pub sort: Option<String>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor` por la página anterior.
    pub cursor: Option<String>,
}

impl ListTasksQuery {
    fn into_parts(self) -> Result<(TaskFilter, TaskPageRequest), AppError> {
        if let (Some(from), Some(to)) = (self.due_from, self.due_to)
            && to < from
        {
            return Err(AppError::invalid_field(
                "due_to",
                "must be on or after due_from",
            ));
        }
        let filter = TaskFilter {
            status: self.status,
            priority: self.priority,
            assignee_id: self.assignee_id,
            due_from: self.due_from,
            due_to: self.due_to,
            root_only: self.root_only.unwrap_or(false),
        };
        let page = TaskPageRequest {
            limit: Limit::parse(self.limit)?,
            sort: TaskSort::parse(self.sort.as_deref())?,
            cursor: self.cursor,
        };
        Ok((filter, page))
    }
}

/// Filtros y paginación del listado de tareas de todo el workspace.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListWorkspaceTasksQuery {
    /// `today`: solo la agenda del día local del workspace (en curso, por hacer
    /// vencidas hasta hoy y hechas que vencían o se cerraron hoy).
    #[param(inline)]
    pub scope: Option<TaskAgenda>,
    /// Solo tareas en este estado.
    pub status: Option<TaskStatus>,
    /// Solo tareas de proyectos en este estado.
    pub project_status: Option<ProjectStatus>,
    /// Solo tareas de este proyecto.
    pub project_id: Option<Uuid>,
    /// Solo tareas de este responsable.
    pub assignee_id: Option<Uuid>,
    /// Fecha límite en este día o posterior: `YYYY-MM-DD` o `today`.
    #[param(value_type = Option<String>, example = "2026-12-01")]
    pub due_after: Option<DayBound>,
    /// Fecha límite en este día o anterior: `YYYY-MM-DD` o `today`.
    #[param(value_type = Option<String>, example = "today")]
    pub due_before: Option<DayBound>,
    /// `-created_at` (por defecto, más recientes primero) o `created_at`.
    pub sort: Option<String>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor` por la página anterior.
    pub cursor: Option<String>,
}

// --------------------------------------------------------------- proyectos

/// Proyectos del workspace, con filtro por estado y paginación por cursor.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/projects", tag = "projects",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), ListProjectsQuery),
    responses((status = 200, body = Page<ProjectView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_projects(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<ListProjectsQuery>,
) -> Result<Json<Page<ProjectView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let sort = ProjectSort::parse(query.sort.as_deref())?;
    let page = PageQuery {
        limit: query.limit,
        cursor: query.cursor,
    }
    .parse()?;
    let filter = ProjectFilter {
        status: query.status,
    };
    Ok(Json(
        projects::list_projects(&state.db, ctx.workspace_id, &filter, sort, &page).await?,
    ))
}

/// Crea un proyecto. Editor o superior.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/projects", tag = "projects",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = CreateProject,
    responses(
        (status = 201, body = ProjectView), (status = 401), (status = 403), (status = 404),
        (status = 422, description = "Invalid input")
    )
)]
pub async fn create_project(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<CreateProject>,
) -> Result<(StatusCode, Json<ProjectView>), AppError> {
    ctx.require(Role::Editor)?;
    let project = projects::create_project(&state.db, ctx.workspace_id, body).await?;
    Ok((StatusCode::CREATED, Json(project)))
}

/// Un proyecto del workspace.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/projects/{id}", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier")
    ),
    responses((status = 200, body = ProjectView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_project(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<ProjectView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        projects::get_project(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Modifica un proyecto. Un campo ausente no cambia; `null` lo borra. Editor o superior.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/projects/{id}", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier")
    ),
    request_body = UpdateProject,
    responses(
        (status = 200, body = ProjectView), (status = 401), (status = 403), (status = 404),
        (status = 422, description = "Invalid input")
    )
)]
pub async fn update_project(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<UpdateProject>,
) -> Result<Json<ProjectView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        projects::update_project(&state.db, ctx.workspace_id, path.id, body).await?,
    ))
}

/// Borra un proyecto con todas sus tareas. Admin o superior: es destructivo y
/// afecta al trabajo de otros miembros; un editor puede archivarlo.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/projects/{id}", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn delete_project(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Admin)?;
    projects::delete_project(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ------------------------------------------------------------------ tareas

/// Tareas de un proyecto (todas las de cualquier nivel salvo `root_only=true`).
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/projects/{id}/tasks", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier"),
        ListTasksQuery
    ),
    responses((status = 200, body = Page<TaskView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_tasks(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiQuery(query): ApiQuery<ListTasksQuery>,
) -> Result<Json<Page<TaskView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let (filter, page) = query.into_parts()?;
    Ok(Json(
        projects::list_tasks(&state.db, ctx.workspace_id, path.id, &filter, &page).await?,
    ))
}

/// Crea una tarea o, con `parent_task_id`, una subtarea. Editor o superior.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/projects/{id}/tasks", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier")
    ),
    request_body = CreateTask,
    responses(
        (status = 201, body = TaskView), (status = 401), (status = 403), (status = 404),
        (status = 422, description = "Invalid input, foreign parent or assignee who is not a member")
    )
)]
pub async fn create_task(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<CreateTask>,
) -> Result<(StatusCode, Json<TaskView>), AppError> {
    ctx.require(Role::Editor)?;
    let task = projects::create_task(&state.db, ctx.workspace_id, path.id, body).await?;
    Ok((StatusCode::CREATED, Json(task)))
}

/// Tareas de todos los proyectos del workspace, por fecha de creación. Los
/// filtros se combinan; `today` es el día local del workspace (ADR 0012).
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/tasks", tag = "projects",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), ListWorkspaceTasksQuery),
    responses((status = 200, body = Page<TaskView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_workspace_tasks(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<ListWorkspaceTasksQuery>,
) -> Result<Json<Page<TaskView>>, AppError> {
    ctx.require(Role::Viewer)?;
    // Mismos nombres de orden que los proyectos: solo por fecha de creación.
    let newest_first = ProjectSort::parse(query.sort.as_deref())? == ProjectSort::NewestFirst;
    let page = PageQuery {
        limit: query.limit,
        cursor: query.cursor,
    }
    .parse()?;
    let filter = WorkspaceTaskFilter {
        status: query.status,
        project_status: query.project_status,
        project_id: query.project_id,
        assignee_id: query.assignee_id,
        due_after: query.due_after,
        due_before: query.due_before,
        today_agenda: query.scope == Some(TaskAgenda::Today),
    };
    Ok(Json(
        projects::list_workspace_tasks(
            &state.db,
            ctx.workspace_id,
            &filter,
            newest_first,
            &page,
            Utc::now(),
        )
        .await?,
    ))
}

/// Una tarea del workspace.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/tasks/{id}", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Task identifier")
    ),
    responses((status = 200, body = TaskView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_task(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<TaskView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        projects::get_task(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Modifica una tarea. `completed_at` sigue al estado; un nuevo padre debe ser
/// del mismo proyecto y no puede ser la propia tarea ni una de sus subtareas.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/tasks/{id}", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Task identifier")
    ),
    request_body = UpdateTask,
    responses(
        (status = 200, body = TaskView), (status = 401), (status = 403), (status = 404),
        (status = 422, description = "Invalid input, cycle, foreign parent or assignee who is not a member")
    )
)]
pub async fn update_task(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<UpdateTask>,
) -> Result<Json<TaskView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        projects::update_task(&state.db, ctx.workspace_id, path.id, body).await?,
    ))
}

/// Borra una tarea y sus subtareas. Editor o superior.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/tasks/{id}", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Task identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn delete_task(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Editor)?;
    projects::delete_task(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Subtareas directas de una tarea, ordenadas por `position`.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/tasks/{id}/subtasks", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Parent task identifier"),
        ListTasksQuery
    ),
    responses((status = 200, body = Page<TaskView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_subtasks(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiQuery(query): ApiQuery<ListTasksQuery>,
) -> Result<Json<Page<TaskView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let (filter, page) = query.into_parts()?;
    Ok(Json(
        projects::list_subtasks(&state.db, ctx.workspace_id, path.id, &filter, &page).await?,
    ))
}

// ------------------------------------- transacciones vinculadas (Fase 4b)

/// Ruta de un vínculo: `projects/{id}/transactions/{transaction_id}`.
#[derive(Debug, Deserialize)]
pub struct LinkPath {
    id: Uuid,
    transaction_id: Uuid,
}

/// Transacciones de Finance vinculadas al proyecto, por orden de vínculo. Los
/// datos (importes, estado) se leen de Finance en cada consulta.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/projects/{id}/transactions", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier"),
        PageQuery
    ),
    responses(
        (status = 200, body = Page<LinkedTransactionView>), (status = 401), (status = 404),
        (status = 422)
    )
)]
pub async fn list_project_transactions(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<LinkedTransactionView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = query.parse()?;
    Ok(Json(
        projects::list_project_transactions(&state.db, ctx.workspace_id, path.id, &page).await?,
    ))
}

/// Vincula una transacción de Finance al proyecto (solo la referencia). Una
/// transacción pertenece como mucho a un proyecto. Editor o superior.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/projects/{id}/transactions", tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier")
    ),
    request_body = LinkTransaction,
    responses(
        (status = 201, body = LinkedTransactionView), (status = 401), (status = 403),
        (status = 404, description = "The project does not exist in this workspace"),
        (status = 409, description = "The transaction is already linked to a project"),
        (status = 422, description = "Unknown transaction in this workspace, or a reversal")
    )
)]
pub async fn link_transaction(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<LinkTransaction>,
) -> Result<(StatusCode, Json<LinkedTransactionView>), AppError> {
    ctx.require(Role::Editor)?;
    let linked_by = match ctx.actor {
        Actor::User { user_id, .. } => Some(user_id),
        Actor::ApiKey { .. } => None,
    };
    let link =
        projects::link_transaction(&state.db, ctx.workspace_id, path.id, linked_by, body).await?;
    Ok((StatusCode::CREATED, Json(link)))
}

/// Quita el vínculo entre el proyecto y la transacción; la transacción no cambia.
/// Editor o superior.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/projects/{id}/transactions/{transaction_id}",
    tag = "projects",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Project identifier"),
        ("transaction_id" = Uuid, Path, description = "Linked transaction identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn unlink_transaction(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<LinkPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Editor)?;
    projects::unlink_transaction(&state.db, ctx.workspace_id, path.id, path.transaction_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A qué proyecto pertenece cada una de las transacciones dadas (hasta 200). Es
/// un `POST` para que la lista vaya en el cuerpo, pero solo lee: basta `viewer`.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/project-transactions/lookup", tag = "projects",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = LookupProjectTransactions,
    responses(
        (status = 200, body = Vec<TransactionProject>, description = "Only the linked transactions"),
        (status = 401), (status = 404), (status = 422)
    )
)]
pub async fn lookup_project_transactions(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<LookupProjectTransactions>,
) -> Result<Json<Vec<TransactionProject>>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        projects::lookup_project_transactions(&state.db, ctx.workspace_id, body).await?,
    ))
}

/// Rutas del módulo, todas bajo `/api/v1/workspaces/{workspace_id}`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/workspaces/{workspace_id}/projects",
            get(list_projects).post(create_project),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/projects/{id}",
            get(get_project)
                .patch(update_project)
                .delete(delete_project),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/projects/{id}/tasks",
            get(list_tasks).post(create_task),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/projects/{id}/transactions",
            get(list_project_transactions).post(link_transaction),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/projects/{id}/transactions/{transaction_id}",
            delete(unlink_transaction),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/project-transactions/lookup",
            post(lookup_project_transactions),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/tasks",
            get(list_workspace_tasks),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/tasks/{id}",
            get(get_task).patch(update_task).delete(delete_task),
        )
        .route(
            "/api/v1/workspaces/{workspace_id}/tasks/{id}/subtasks",
            get(list_subtasks),
        )
}

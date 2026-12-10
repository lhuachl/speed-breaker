//! Casos de uso de proyectos y tareas, y fachada pública del módulo.
//!
//! Otros módulos solo usan las funciones de la sección «Fachada»: comprobar que
//! un proyecto o una tarea existe en un workspace, su nombre o título y la
//! tarifa por hora del proyecto (Time Tracking y, en la Fase 4b, la valoración
//! de horas).

use std::collections::HashMap;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer, Serialize};
use sqlx::{PgExecutor, PgPool};
use utoipa::ToSchema;
use uuid::Uuid;

/// Estado de un proyecto, reexportado para quien use la fachada.
pub use crate::modules::projects::domain::ProjectStatus;

use crate::modules::finance::application::{self as finance, TransactionKind, TransactionSummary};
use crate::modules::identity::application as identity;
use crate::modules::projects::domain::{
    DayBound, PositionCursor, ProjectSort, TaskPriority, TaskSort, TaskStatus, completed_at_after,
    corrupt, creates_cycle, next_position, validate_color, validate_dates, validate_description,
    validate_hourly_rate, validate_icon, validate_project_name, validate_task_title,
};
use crate::modules::projects::repository::{
    self as repo, ProjectData, ProjectRow, ProjectTransactionRow, TaskData, TaskFilterRow,
    TaskKeyset, TaskRow, TaskScope, WorkspaceTaskFilterRow,
};
use crate::shared::errors::AppError;
use crate::shared::ids::new_id;
use crate::shared::money::{CurrencyCode, Money};
use crate::shared::pagination::{Cursor, Limit, Page, PageRequest, split_page};
use crate::shared::time::{local_date, local_days_to_utc};

/// Distingue en un PATCH un campo ausente (`None`) de uno enviado como `null`
/// (`Some(None)`), que lo borra.
fn nullable<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

// ------------------------------------------------------------------ vistas

/// Tarifa por hora de un proyecto. El importe viaja como cadena decimal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HourlyRate {
    /// Importe por hora, no negativo, como cadena decimal (`"45.50"`).
    #[schema(value_type = String, example = "45.50")]
    pub amount: Decimal,
    /// Código de divisa: ISO 4217 o una divisa propia del workspace.
    #[schema(value_type = String, example = "USD")]
    pub currency: CurrencyCode,
}

/// Proyecto de un workspace.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProjectView {
    /// Identificador del proyecto.
    pub id: Uuid,
    /// Nombre.
    pub name: String,
    /// Descripción en markdown.
    pub description: Option<String>,
    /// Estado.
    pub status: ProjectStatus,
    /// Fecha de inicio (ISO 8601).
    pub start_date: Option<NaiveDate>,
    /// Fecha límite (ISO 8601).
    pub due_date: Option<NaiveDate>,
    /// Tarifa por hora para valorar el tiempo registrado.
    pub hourly_rate: Option<HourlyRate>,
    /// Color `#rrggbb`.
    pub color: Option<String>,
    /// Icono (emoji o nombre corto).
    pub icon: Option<String>,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
    /// Última modificación.
    pub updated_at: DateTime<Utc>,
}

/// Tarea de un proyecto.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TaskView {
    /// Identificador de la tarea.
    pub id: Uuid,
    /// Proyecto al que pertenece. No cambia nunca.
    pub project_id: Uuid,
    /// Tarea padre si es una subtarea; siempre del mismo proyecto.
    pub parent_task_id: Option<Uuid>,
    /// Título.
    pub title: String,
    /// Descripción en markdown.
    pub description: Option<String>,
    /// Estado.
    pub status: TaskStatus,
    /// Prioridad.
    pub priority: TaskPriority,
    /// Fecha de inicio (ISO 8601).
    pub start_date: Option<NaiveDate>,
    /// Fecha límite (ISO 8601).
    pub due_date: Option<NaiveDate>,
    /// Miembro del workspace responsable de la tarea.
    pub assignee_id: Option<Uuid>,
    /// Momento en que pasó a `done`; `null` en cualquier otro estado.
    pub completed_at: Option<DateTime<Utc>>,
    /// Orden entre hermanas (mismo proyecto y mismo padre), ascendente.
    pub position: i64,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
    /// Última modificación.
    pub updated_at: DateTime<Utc>,
}

fn rate_from_row(row: &ProjectRow) -> Result<Option<HourlyRate>, AppError> {
    match (row.hourly_rate_amount, row.hourly_rate_currency.as_deref()) {
        (Some(amount), Some(currency)) => Ok(Some(HourlyRate {
            amount: amount.normalize(),
            currency: CurrencyCode::new(currency).map_err(AppError::internal)?,
        })),
        _ => Ok(None),
    }
}

fn project_view(row: ProjectRow) -> Result<ProjectView, AppError> {
    Ok(ProjectView {
        hourly_rate: rate_from_row(&row)?,
        status: ProjectStatus::parse(&row.status).ok_or_else(|| corrupt("project status"))?,
        id: row.id,
        name: row.name,
        description: row.description,
        start_date: row.start_date,
        due_date: row.due_date,
        color: row.color,
        icon: row.icon,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

fn task_status(row: &TaskRow) -> Result<TaskStatus, AppError> {
    TaskStatus::parse(&row.status).ok_or_else(|| corrupt("task status"))
}

fn task_priority(row: &TaskRow) -> Result<TaskPriority, AppError> {
    TaskPriority::parse(&row.priority).ok_or_else(|| corrupt("task priority"))
}

fn task_view(row: TaskRow) -> Result<TaskView, AppError> {
    Ok(TaskView {
        status: task_status(&row)?,
        priority: task_priority(&row)?,
        id: row.id,
        project_id: row.project_id,
        parent_task_id: row.parent_task_id,
        title: row.title,
        description: row.description,
        start_date: row.start_date,
        due_date: row.due_date,
        assignee_id: row.assignee_id,
        completed_at: row.completed_at,
        position: row.position,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

// ----------------------------------------------------------------- entradas

/// Datos para crear un proyecto.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateProject {
    /// De 1 a 200 caracteres.
    pub name: String,
    /// Descripción en markdown (hasta 100 000 caracteres).
    pub description: Option<String>,
    /// `active` por defecto.
    pub status: Option<ProjectStatus>,
    /// Fecha de inicio (ISO 8601).
    pub start_date: Option<NaiveDate>,
    /// Fecha límite; no anterior a `start_date`.
    pub due_date: Option<NaiveDate>,
    /// Tarifa por hora.
    pub hourly_rate: Option<HourlyRate>,
    /// Color `#rrggbb`.
    pub color: Option<String>,
    /// Icono (emoji o nombre corto, hasta 64 caracteres).
    pub icon: Option<String>,
}

/// Cambios parciales de un proyecto. Un campo ausente no cambia; `null` lo borra.
#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateProject {
    /// Nuevo nombre.
    pub name: Option<String>,
    /// Nueva descripción; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub description: Option<Option<String>>,
    /// Nuevo estado.
    pub status: Option<ProjectStatus>,
    /// Nueva fecha de inicio; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<NaiveDate>)]
    pub start_date: Option<Option<NaiveDate>>,
    /// Nueva fecha límite; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<NaiveDate>)]
    pub due_date: Option<Option<NaiveDate>>,
    /// Nueva tarifa por hora; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<HourlyRate>)]
    pub hourly_rate: Option<Option<HourlyRate>>,
    /// Nuevo color; `null` lo borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub color: Option<Option<String>>,
    /// Nuevo icono; `null` lo borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub icon: Option<Option<String>>,
}

/// Datos para crear una tarea en un proyecto.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateTask {
    /// De 1 a 500 caracteres.
    pub title: String,
    /// Descripción en markdown (hasta 100 000 caracteres).
    pub description: Option<String>,
    /// `todo` por defecto. `done` fija `completed_at`.
    pub status: Option<TaskStatus>,
    /// `medium` por defecto.
    pub priority: Option<TaskPriority>,
    /// Fecha de inicio (ISO 8601).
    pub start_date: Option<NaiveDate>,
    /// Fecha límite; no anterior a `start_date`.
    pub due_date: Option<NaiveDate>,
    /// Miembro del workspace responsable.
    pub assignee_id: Option<Uuid>,
    /// Tarea padre, del mismo proyecto, para crear una subtarea.
    pub parent_task_id: Option<Uuid>,
    /// Orden entre hermanas; por defecto, al final.
    pub position: Option<i64>,
}

/// Cambios parciales de una tarea. Un campo ausente no cambia; `null` lo borra.
/// El proyecto de una tarea no se puede cambiar.
#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateTask {
    /// Nuevo título.
    pub title: Option<String>,
    /// Nueva descripción; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub description: Option<Option<String>>,
    /// Nuevo estado; `completed_at` se ajusta solo.
    pub status: Option<TaskStatus>,
    /// Nueva prioridad.
    pub priority: Option<TaskPriority>,
    /// Nueva fecha de inicio; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<NaiveDate>)]
    pub start_date: Option<Option<NaiveDate>>,
    /// Nueva fecha límite; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<NaiveDate>)]
    pub due_date: Option<Option<NaiveDate>>,
    /// Nuevo responsable; `null` deja la tarea sin asignar.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<Uuid>)]
    pub assignee_id: Option<Option<Uuid>>,
    /// Nuevo padre del mismo proyecto; `null` la convierte en tarea raíz.
    /// Si no se indica `position`, la tarea pasa al final de sus nuevas hermanas.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<Uuid>)]
    pub parent_task_id: Option<Option<Uuid>>,
    /// Nuevo orden entre hermanas.
    pub position: Option<i64>,
}

/// Filtros del listado de proyectos.
#[derive(Debug, Clone, Default)]
pub struct ProjectFilter {
    /// Solo proyectos en este estado.
    pub status: Option<ProjectStatus>,
}

/// Filtros del listado de tareas.
#[derive(Debug, Clone, Default)]
pub struct TaskFilter {
    /// Solo tareas en este estado.
    pub status: Option<TaskStatus>,
    /// Solo tareas con esta prioridad.
    pub priority: Option<TaskPriority>,
    /// Solo tareas de este responsable.
    pub assignee_id: Option<Uuid>,
    /// Fecha límite igual o posterior.
    pub due_from: Option<NaiveDate>,
    /// Fecha límite igual o anterior.
    pub due_to: Option<NaiveDate>,
    /// Solo tareas raíz (sin padre).
    pub root_only: bool,
}

/// Página pedida para un listado de tareas: tamaño, orden y cursor opaco.
#[derive(Debug, Clone)]
pub struct TaskPageRequest {
    /// Tamaño de página validado.
    pub limit: Limit,
    /// Orden del listado.
    pub sort: TaskSort,
    /// Cursor devuelto por la página anterior; su formato depende del orden.
    pub cursor: Option<String>,
}

// --------------------------------------------------------------- proyectos

/// Valores completos de un proyecto antes de validar.
struct ProjectFields {
    name: String,
    description: Option<String>,
    status: ProjectStatus,
    start_date: Option<NaiveDate>,
    due_date: Option<NaiveDate>,
    hourly_rate: Option<HourlyRate>,
    color: Option<String>,
    icon: Option<String>,
}

impl ProjectFields {
    fn validate(self) -> Result<ProjectData, AppError> {
        validate_dates(self.start_date, self.due_date)?;
        let rate = self
            .hourly_rate
            .map(|rate| validate_hourly_rate(rate.amount, &rate.currency))
            .transpose()?;
        Ok(ProjectData {
            name: validate_project_name(&self.name)?,
            description: validate_description(self.description)?,
            status: self.status.as_str(),
            start_date: self.start_date,
            due_date: self.due_date,
            hourly_rate_amount: rate.as_ref().map(|(amount, _)| *amount),
            hourly_rate_currency: rate.map(|(_, currency)| String::from(currency)),
            color: self.color.as_deref().map(validate_color).transpose()?,
            icon: self.icon.as_deref().map(validate_icon).transpose()?,
        })
    }
}

/// La divisa de la tarifa debe existir para el workspace (catálogo global o
/// propia), o la valoración de horas usaría una divisa que Finance no conoce.
async fn ensure_rate_currency_visible(
    db: &PgPool,
    workspace_id: Uuid,
    data: &ProjectData,
) -> Result<(), AppError> {
    let Some(code) = &data.hourly_rate_currency else {
        return Ok(());
    };
    let visible = finance::currency_scales(db, workspace_id, std::slice::from_ref(code)).await?;
    if visible.contains_key(code) {
        Ok(())
    } else {
        Err(AppError::invalid_field(
            "hourly_rate.currency",
            "unknown currency in this workspace",
        ))
    }
}

/// Crea un proyecto en el workspace.
pub async fn create_project(
    db: &PgPool,
    workspace_id: Uuid,
    input: CreateProject,
) -> Result<ProjectView, AppError> {
    let data = ProjectFields {
        name: input.name,
        description: input.description,
        status: input.status.unwrap_or(ProjectStatus::Active),
        start_date: input.start_date,
        due_date: input.due_date,
        hourly_rate: input.hourly_rate,
        color: input.color,
        icon: input.icon,
    }
    .validate()?;
    ensure_rate_currency_visible(db, workspace_id, &data).await?;
    let row = repo::insert_project(db, workspace_id, new_id(), &data).await?;
    project_view(row)
}

/// Proyecto del workspace; `NotFound` si no existe o es de otro workspace.
pub async fn get_project(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<ProjectView, AppError> {
    let row = repo::find_project(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    project_view(row)
}

/// Página de proyectos del workspace.
pub async fn list_projects(
    db: &PgPool,
    workspace_id: Uuid,
    filter: &ProjectFilter,
    sort: ProjectSort,
    page: &PageRequest,
) -> Result<Page<ProjectView>, AppError> {
    let rows = repo::list_projects(
        db,
        workspace_id,
        filter.status.map(ProjectStatus::as_str),
        sort == ProjectSort::NewestFirst,
        page.after,
        page.fetch_limit(),
    )
    .await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows
        .into_iter()
        .map(project_view)
        .collect::<Result<_, _>>()?;
    Ok(Page { data, next_cursor })
}

/// Aplica cambios parciales a un proyecto. Bloquea la fila para no perder
/// cambios concurrentes.
pub async fn update_project(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
    changes: UpdateProject,
) -> Result<ProjectView, AppError> {
    let mut tx = db.begin().await?;
    let current = repo::lock_project(&mut *tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let current_rate = rate_from_row(&current)?;
    let current_status =
        ProjectStatus::parse(&current.status).ok_or_else(|| corrupt("project status"))?;

    let data = ProjectFields {
        name: changes.name.unwrap_or(current.name),
        description: changes.description.unwrap_or(current.description),
        status: changes.status.unwrap_or(current_status),
        start_date: changes.start_date.unwrap_or(current.start_date),
        due_date: changes.due_date.unwrap_or(current.due_date),
        hourly_rate: changes.hourly_rate.unwrap_or(current_rate),
        color: changes.color.unwrap_or(current.color),
        icon: changes.icon.unwrap_or(current.icon),
    }
    .validate()?;
    ensure_rate_currency_visible(db, workspace_id, &data).await?;
    let row = repo::update_project(&mut *tx, workspace_id, id, &data).await?;
    tx.commit().await?;
    project_view(row)
}

/// Borra un proyecto y, en cascada, todas sus tareas. Las entradas de tiempo
/// que lo referenciaban se conservan sin proyecto.
pub async fn delete_project(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    match repo::delete_project(db, workspace_id, id).await? {
        0 => Err(AppError::NotFound),
        _ => Ok(()),
    }
}

// ------------------------------------------------------------------ tareas

async fn ensure_assignee(
    db: &PgPool,
    workspace_id: Uuid,
    assignee: Option<Uuid>,
) -> Result<(), AppError> {
    match assignee {
        Some(user_id) if !identity::is_member(db, workspace_id, user_id).await? => Err(
            AppError::invalid_field("assignee_id", "must be a member of the workspace"),
        ),
        _ => Ok(()),
    }
}

fn foreign_parent() -> AppError {
    AppError::invalid_field(
        "parent_task_id",
        "must be an existing task of the same project",
    )
}

/// Crea una tarea (o subtarea, con `parent_task_id`) en un proyecto.
pub async fn create_task(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
    input: CreateTask,
) -> Result<TaskView, AppError> {
    repo::find_project(db, workspace_id, project_id)
        .await?
        .ok_or(AppError::NotFound)?;
    validate_dates(input.start_date, input.due_date)?;
    let title = validate_task_title(&input.title)?;
    let description = validate_description(input.description)?;
    ensure_assignee(db, workspace_id, input.assignee_id).await?;

    if let Some(parent_id) = input.parent_task_id {
        let parent = repo::find_task(db, workspace_id, parent_id).await?;
        if parent.is_none_or(|parent| parent.project_id != project_id) {
            return Err(foreign_parent());
        }
    }

    let status = input.status.unwrap_or(TaskStatus::Todo);
    let position = match input.position {
        Some(position) => position,
        None => next_position(
            repo::max_sibling_position(db, workspace_id, project_id, input.parent_task_id).await?,
        ),
    };
    let data = TaskData {
        parent_task_id: input.parent_task_id,
        title,
        description,
        status: status.as_str(),
        priority: input.priority.unwrap_or(TaskPriority::Medium).as_str(),
        start_date: input.start_date,
        due_date: input.due_date,
        assignee_id: input.assignee_id,
        completed_at: completed_at_after(status, None, Utc::now()),
        position,
    };
    let row = repo::insert_task(db, workspace_id, project_id, new_id(), &data)
        .await
        .map_err(map_task_fk)?;
    task_view(row)
}

/// Una FK rota en una tarea significa que el padre o el responsable desapareció
/// entre la validación y la escritura: se informa como validación, no como 500.
fn map_task_fk(err: sqlx::Error) -> AppError {
    let constraint = err
        .as_database_error()
        .filter(|db| db.code().as_deref() == Some("23503"))
        .and_then(|db| db.constraint().map(str::to_owned));
    match constraint {
        Some(name) if name.contains("assignee") => {
            AppError::invalid_field("assignee_id", "must be a member of the workspace")
        }
        Some(_) => foreign_parent(),
        None => AppError::from(err),
    }
}

/// Tarea del workspace; `NotFound` si no existe o es de otro workspace.
pub async fn get_task(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<TaskView, AppError> {
    let row = repo::find_task(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    task_view(row)
}

fn task_keyset(page: &TaskPageRequest) -> Result<TaskKeyset, AppError> {
    let cursor = page.cursor.as_deref();
    Ok(match page.sort {
        TaskSort::Position => TaskKeyset::Position(cursor.map(PositionCursor::decode).transpose()?),
        TaskSort::OldestFirst | TaskSort::NewestFirst => TaskKeyset::Created {
            newest_first: page.sort == TaskSort::NewestFirst,
            after: cursor.map(Cursor::decode).transpose()?,
        },
    })
}

async fn task_page(
    db: &PgPool,
    workspace_id: Uuid,
    scope: TaskScope,
    filter: &TaskFilter,
    page: &TaskPageRequest,
) -> Result<Page<TaskView>, AppError> {
    let keyset = task_keyset(page)?;
    let filter_row = TaskFilterRow {
        status: filter.status.map(TaskStatus::as_str),
        priority: filter.priority.map(TaskPriority::as_str),
        assignee_id: filter.assignee_id,
        due_from: filter.due_from,
        due_to: filter.due_to,
        root_only: filter.root_only,
    };
    let fetch_limit = i64::from(page.limit.get()) + 1;
    let mut rows =
        repo::list_tasks(db, workspace_id, scope, &filter_row, keyset, fetch_limit).await?;

    let limit = page.limit.get() as usize;
    let next_cursor = if rows.len() > limit {
        rows.truncate(limit);
        rows.last().map(|row| match keyset {
            TaskKeyset::Position(_) => PositionCursor {
                position: row.position,
                id: row.id,
            }
            .encode(),
            TaskKeyset::Created { .. } => Cursor {
                created_at: row.created_at,
                id: row.id,
            }
            .encode(),
        })
    } else {
        None
    };
    let data = rows.into_iter().map(task_view).collect::<Result<_, _>>()?;
    Ok(Page { data, next_cursor })
}

/// Página de tareas de un proyecto; `NotFound` si el proyecto no es del workspace.
pub async fn list_tasks(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
    filter: &TaskFilter,
    page: &TaskPageRequest,
) -> Result<Page<TaskView>, AppError> {
    repo::find_project(db, workspace_id, project_id)
        .await?
        .ok_or(AppError::NotFound)?;
    task_page(
        db,
        workspace_id,
        TaskScope::Project(project_id),
        filter,
        page,
    )
    .await
}

/// Página de subtareas directas de una tarea; `NotFound` si la tarea no es del workspace.
pub async fn list_subtasks(
    db: &PgPool,
    workspace_id: Uuid,
    task_id: Uuid,
    filter: &TaskFilter,
    page: &TaskPageRequest,
) -> Result<Page<TaskView>, AppError> {
    repo::find_task(db, workspace_id, task_id)
        .await?
        .ok_or(AppError::NotFound)?;
    task_page(db, workspace_id, TaskScope::Children(task_id), filter, page).await
}

/// Filtros del listado de tareas de todo el workspace. Todos se combinan con «y».
#[derive(Debug, Clone, Default)]
pub struct WorkspaceTaskFilter {
    /// Solo tareas en este estado.
    pub status: Option<TaskStatus>,
    /// Solo tareas de proyectos en este estado.
    pub project_status: Option<ProjectStatus>,
    /// Solo tareas de este proyecto.
    pub project_id: Option<Uuid>,
    /// Solo tareas de este responsable.
    pub assignee_id: Option<Uuid>,
    /// Fecha límite en este día o posterior.
    pub due_after: Option<DayBound>,
    /// Fecha límite en este día o anterior.
    pub due_before: Option<DayBound>,
    /// Solo la agenda del día local: en curso, por hacer vencidas hasta hoy y
    /// hechas que vencían o se cerraron hoy.
    pub today_agenda: bool,
}

/// Tareas de todos los proyectos del workspace en `now`, por fecha de creación.
/// `today` (en los límites de fecha y en la agenda) es el día local del
/// workspace en ese instante. Los filtros con ids ajenos dan una página vacía.
pub async fn list_workspace_tasks(
    db: &PgPool,
    workspace_id: Uuid,
    filter: &WorkspaceTaskFilter,
    newest_first: bool,
    page: &PageRequest,
    now: DateTime<Utc>,
) -> Result<Page<TaskView>, AppError> {
    let tz = identity::workspace_timezone(db, workspace_id).await?;
    let today = local_date(now, tz);
    let due_after = filter.due_after.map(|bound| bound.resolve(today));
    let due_before = filter.due_before.map(|bound| bound.resolve(today));
    if let (Some(after), Some(before)) = (due_after, due_before)
        && before < after
    {
        return Err(AppError::invalid_field(
            "due_before",
            "must be on or after due_after",
        ));
    }
    let (start, end) = local_days_to_utc(today, today, tz);
    let filter_row = WorkspaceTaskFilterRow {
        status: filter.status.map(TaskStatus::as_str),
        project_status: filter.project_status.map(ProjectStatus::as_str),
        project_id: filter.project_id,
        assignee_id: filter.assignee_id,
        due_after,
        due_before,
        agenda: filter.today_agenda.then_some((today, start, end)),
    };
    let rows = repo::list_workspace_tasks(
        db,
        workspace_id,
        &filter_row,
        newest_first,
        page.after,
        page.fetch_limit(),
    )
    .await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows.into_iter().map(task_view).collect::<Result<_, _>>()?;
    Ok(Page { data, next_cursor })
}

/// Aplica cambios parciales a una tarea.
///
/// Un cambio de padre bloquea antes la fila del proyecto, así dos cambios de
/// jerarquía concurrentes en el mismo proyecto no pueden cerrar un ciclo entre
/// los dos. El orden de bloqueo (proyecto, luego tarea) es el mismo que el de un
/// borrado del proyecto en cascada.
pub async fn update_task(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
    changes: UpdateTask,
) -> Result<TaskView, AppError> {
    let project_id = repo::find_task(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?
        .project_id;
    if let Some(Some(assignee)) = changes.assignee_id {
        ensure_assignee(db, workspace_id, Some(assignee)).await?;
    }

    let mut tx = db.begin().await?;
    if changes.parent_task_id.is_some() {
        repo::lock_project(&mut *tx, workspace_id, project_id)
            .await?
            .ok_or(AppError::NotFound)?;
    }
    let current = repo::lock_task(&mut *tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let current_status = task_status(&current)?;

    let parent_task_id = changes.parent_task_id.unwrap_or(current.parent_task_id);
    let parent_changed = parent_task_id != current.parent_task_id;
    if parent_changed && let Some(parent_id) = parent_task_id {
        let parent = repo::find_task(&mut *tx, workspace_id, parent_id).await?;
        if parent.is_none_or(|parent| parent.project_id != current.project_id) {
            return Err(foreign_parent());
        }
        let chain = repo::ancestor_chain(&mut *tx, workspace_id, parent_id).await?;
        if creates_cycle(id, &chain) {
            return Err(AppError::invalid_field(
                "parent_task_id",
                "would create a cycle: the new parent is the task itself or one of its subtasks",
            ));
        }
    }

    let start_date = changes.start_date.unwrap_or(current.start_date);
    let due_date = changes.due_date.unwrap_or(current.due_date);
    validate_dates(start_date, due_date)?;
    let status = changes.status.unwrap_or(current_status);
    let position = match changes.position {
        Some(position) => position,
        None if parent_changed => next_position(
            repo::max_sibling_position(&mut *tx, workspace_id, current.project_id, parent_task_id)
                .await?,
        ),
        None => current.position,
    };
    let data = TaskData {
        parent_task_id,
        title: match changes.title.as_deref() {
            Some(title) => validate_task_title(title)?,
            None => current.title.clone(),
        },
        description: validate_description(
            changes.description.unwrap_or(current.description.clone()),
        )?,
        status: status.as_str(),
        priority: changes
            .priority
            .unwrap_or(task_priority(&current)?)
            .as_str(),
        start_date,
        due_date,
        assignee_id: changes.assignee_id.unwrap_or(current.assignee_id),
        completed_at: completed_at_after(
            status,
            Some((current_status, current.completed_at)),
            Utc::now(),
        ),
        position,
    };
    let row = repo::update_task(&mut *tx, workspace_id, id, &data)
        .await
        .map_err(map_task_fk)?;
    tx.commit().await?;
    task_view(row)
}

/// Borra una tarea y, en cascada, sus subtareas. Las entradas de tiempo que la
/// referenciaban se conservan sin tarea.
pub async fn delete_task(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    match repo::delete_task(db, workspace_id, id).await? {
        0 => Err(AppError::NotFound),
        _ => Ok(()),
    }
}

// ----------------------------------------------------------------- fachada

/// Referencia mínima a un proyecto para otros módulos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectRef {
    /// Identificador del proyecto.
    pub id: Uuid,
    /// Nombre del proyecto.
    pub name: String,
    /// Estado actual.
    pub status: ProjectStatus,
    /// Tarifa por hora, si tiene; sirve para valorar horas (ADR 0005).
    pub hourly_rate: Option<Money>,
}

/// Referencia mínima a una tarea para otros módulos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskRef {
    /// Identificador de la tarea.
    pub id: Uuid,
    /// Proyecto al que pertenece.
    pub project_id: Uuid,
    /// Título de la tarea.
    pub title: String,
}

fn project_ref(row: ProjectRow) -> Result<ProjectRef, AppError> {
    let rate = rate_from_row(&row)?;
    Ok(ProjectRef {
        status: ProjectStatus::parse(&row.status).ok_or_else(|| corrupt("project status"))?,
        hourly_rate: rate.map(|rate| Money::new(rate.amount, rate.currency)),
        id: row.id,
        name: row.name,
    })
}

fn task_ref(row: TaskRow) -> TaskRef {
    TaskRef {
        id: row.id,
        project_id: row.project_id,
        title: row.title,
    }
}

/// Fachada: el proyecto si existe en este workspace; `None` si no existe o es de otro.
/// Acepta un pool, una conexión o una transacción SQL.
pub async fn find_project_ref(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_id: Uuid,
) -> Result<Option<ProjectRef>, AppError> {
    repo::find_project(exec, workspace_id, project_id)
        .await?
        .map(project_ref)
        .transpose()
}

/// Fachada: varios proyectos del workspace en una sola consulta (por ejemplo,
/// para valorar las horas de un periodo o resolver enlaces de páginas). Acepta
/// un pool, una conexión o una transacción SQL. Los ids ajenos o inexistentes
/// se omiten.
pub async fn find_project_refs(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_ids: &[Uuid],
) -> Result<Vec<ProjectRef>, AppError> {
    if project_ids.is_empty() {
        return Ok(Vec::new());
    }
    repo::find_projects(exec, workspace_id, project_ids)
        .await?
        .into_iter()
        .map(project_ref)
        .collect()
}

/// Fachada: tarifa por hora del proyecto. `Ok(None)` si no tiene tarifa;
/// `NotFound` si el proyecto no existe en el workspace.
pub async fn project_hourly_rate(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
) -> Result<Option<Money>, AppError> {
    find_project_ref(db, workspace_id, project_id)
        .await?
        .ok_or(AppError::NotFound)
        .map(|project| project.hourly_rate)
}

/// Fachada: la tarea si existe en este workspace; `None` si no existe o es de otro.
/// Acepta un pool, una conexión o una transacción SQL.
pub async fn find_task_ref(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    task_id: Uuid,
) -> Result<Option<TaskRef>, AppError> {
    Ok(repo::find_task(exec, workspace_id, task_id)
        .await?
        .map(task_ref))
}

/// Fachada: varias tareas del workspace en una sola consulta. Acepta un pool,
/// una conexión o una transacción SQL. Los ids ajenos o inexistentes se omiten.
pub async fn find_task_refs(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    task_ids: &[Uuid],
) -> Result<Vec<TaskRef>, AppError> {
    if task_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(repo::find_tasks(exec, workspace_id, task_ids)
        .await?
        .into_iter()
        .map(task_ref)
        .collect())
}

/// Fachada para Analytics: ids de las transacciones de Finance vinculadas al
/// proyecto. `NotFound` si el proyecto no existe en el workspace.
pub async fn linked_transaction_ids(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
) -> Result<Vec<Uuid>, AppError> {
    repo::find_project(db, workspace_id, project_id)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(repo::project_transaction_ids(db, workspace_id, project_id).await?)
}

// ------------------------------------- vínculos con transacciones (Fase 4b)

/// Datos para vincular una transacción de Finance a un proyecto.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LinkTransaction {
    /// Transacción del mismo workspace. No puede ser una reversión.
    pub transaction_id: Uuid,
}

/// Transacciones que admite como máximo una consulta de vínculos.
pub const LINK_LOOKUP_MAX: usize = 200;

/// Transacciones cuyo proyecto se quiere saber.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LookupProjectTransactions {
    /// Hasta 200 identificadores de transacción.
    #[schema(max_items = 200)]
    pub transaction_ids: Vec<Uuid>,
}

/// Proyecto al que está vinculada una transacción.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
pub struct TransactionProject {
    /// Transacción vinculada.
    pub transaction_id: Uuid,
    /// Su proyecto.
    pub project_id: Uuid,
}

/// Proyecto de cada transacción vinculada de la lista. Las que no están
/// vinculadas, no existen o son de otro workspace se omiten sin distinguirse.
/// Lee solo los vínculos, nunca las tablas de Finance.
pub async fn lookup_project_transactions(
    db: &PgPool,
    workspace_id: Uuid,
    input: LookupProjectTransactions,
) -> Result<Vec<TransactionProject>, AppError> {
    if input.transaction_ids.len() > LINK_LOOKUP_MAX {
        return Err(AppError::invalid_field(
            "transaction_ids",
            &format!("at most {LINK_LOOKUP_MAX} transactions"),
        ));
    }
    let links = repo::links_for_transactions(db, workspace_id, &input.transaction_ids).await?;
    Ok(links
        .into_iter()
        .map(|(transaction_id, project_id)| TransactionProject {
            transaction_id,
            project_id,
        })
        .collect())
}

/// Transacción vinculada a un proyecto. Los datos de la transacción se leen de
/// Finance en cada consulta: el vínculo no copia importes ni estado.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LinkedTransactionView {
    /// Proyecto.
    pub project_id: Uuid,
    /// Resumen actual de la transacción (incluye su estado: `reversed` si se revirtió).
    pub transaction: TransactionSummary,
    /// Cuándo se vinculó.
    pub linked_at: DateTime<Utc>,
    /// Usuario que la vinculó; `null` si fue una API key.
    pub linked_by: Option<Uuid>,
}

fn linked_view(
    row: ProjectTransactionRow,
    transaction: TransactionSummary,
) -> LinkedTransactionView {
    LinkedTransactionView {
        project_id: row.project_id,
        transaction,
        linked_at: row.linked_at,
        linked_by: row.linked_by,
    }
}

/// Transacciones vinculadas a un proyecto, por orden de vínculo y con
/// paginación por cursor. `NotFound` si el proyecto no es del workspace.
pub async fn list_project_transactions(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
    page: &PageRequest,
) -> Result<Page<LinkedTransactionView>, AppError> {
    let mut conn = db.acquire().await?;
    repo::find_project(&mut *conn, workspace_id, project_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let rows = repo::list_project_transactions(&mut *conn, workspace_id, project_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.linked_at,
        id: row.transaction_id,
    });
    let ids: Vec<Uuid> = rows.iter().map(|row| row.transaction_id).collect();
    let mut summaries: HashMap<Uuid, TransactionSummary> =
        finance::transaction_summaries(&mut conn, workspace_id, &ids)
            .await?
            .into_iter()
            .map(|summary| (summary.id, summary))
            .collect();
    // Las transacciones no se borran (ADR 0003); si faltara una, se omite.
    let data = rows
        .into_iter()
        .filter_map(|row| {
            let summary = summaries.remove(&row.transaction_id)?;
            Some(linked_view(row, summary))
        })
        .collect();
    Ok(Page { data, next_cursor })
}

/// Vincula una transacción de Finance a un proyecto.
///
/// - Proyecto que no es del workspace: 404.
/// - Transacción inexistente o de otro workspace: 422 en `transaction_id`
///   (misma convención que las demás referencias del cuerpo, como `assignee_id`).
/// - Una reversión no se vincula (422): la transacción original ya cuenta, y al
///   revertirse deja de contar sola.
/// - Una transacción ya vinculada, a este proyecto o a otro: 409, con el
///   `project_id` actual en `details`.
pub async fn link_transaction(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
    linked_by: Option<Uuid>,
    input: LinkTransaction,
) -> Result<LinkedTransactionView, AppError> {
    let mut conn = db.acquire().await?;
    repo::find_project(&mut *conn, workspace_id, project_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let transaction = finance::transaction_refs(&mut *conn, workspace_id, &[input.transaction_id])
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| {
            AppError::invalid_field("transaction_id", "does not exist in this workspace")
        })?;
    if transaction.kind == TransactionKind::Reversal {
        return Err(AppError::invalid_field(
            "transaction_id",
            "a reversal cannot be linked; link the original transaction instead",
        ));
    }
    let row = match repo::insert_project_transaction(
        &mut *conn,
        workspace_id,
        project_id,
        transaction.id,
        linked_by,
    )
    .await
    {
        Ok(row) => row,
        Err(err) if is_unique_violation(&err) => {
            let current = repo::find_transaction_link(&mut *conn, workspace_id, transaction.id)
                .await?
                .map(|link| link.project_id);
            let message = if current == Some(project_id) {
                "this transaction is already linked to this project"
            } else {
                "this transaction is already linked to another project"
            };
            return Err(AppError::ConflictWith {
                message: message.to_owned(),
                details: serde_json::json!({ "project_id": current }),
            });
        }
        // El proyecto se borró entre la comprobación y la escritura.
        Err(err) if is_foreign_key_violation(&err) => return Err(AppError::NotFound),
        Err(err) => return Err(err.into()),
    };
    let summary = finance::transaction_summaries(&mut conn, workspace_id, &[transaction.id])
        .await?
        .into_iter()
        .next()
        .ok_or(AppError::NotFound)?;
    Ok(linked_view(row, summary))
}

/// Quita el vínculo entre el proyecto y la transacción. La transacción no se
/// toca. `NotFound` si el proyecto no es del workspace o no tiene ese vínculo.
pub async fn unlink_transaction(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Uuid,
    transaction_id: Uuid,
) -> Result<(), AppError> {
    match repo::delete_project_transaction(db, workspace_id, project_id, transaction_id).await? {
        0 => Err(AppError::NotFound),
        _ => Ok(()),
    }
}

fn is_unique_violation(err: &sqlx::Error) -> bool {
    err.as_database_error()
        .and_then(|db| db.code())
        .is_some_and(|code| code == "23505")
}

fn is_foreign_key_violation(err: &sqlx::Error) -> bool {
    err.as_database_error()
        .and_then(|db| db.code())
        .is_some_and(|code| code == "23503")
}

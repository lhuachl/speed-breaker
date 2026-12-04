//! Casos de uso del registro de tiempo y fachada pública del módulo.
//!
//! Reglas principales:
//! - Un único temporizador en marcha por usuario en todos sus workspaces (ADR
//!   0005, «Implementación (Fase 4)»). Lo garantiza un índice único parcial.
//! - Proyecto y tarea se validan a través de la fachada de Projects: deben
//!   existir en el mismo workspace y la tarea debe ser del proyecto.
//! - Cada miembro ve y gestiona solo sus entradas; admin y owner, las de todos.
//! - Los días de los filtros y del resumen son días locales en la zona horaria
//!   del workspace (ADR 0012).
//!
//! Fachada para otros módulos (Fase 4b): [`hours_by_project`].

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::json;
use sqlx::PgPool;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::modules::identity::application::{self as identity, Role};
use crate::modules::projects::application as projects;
use crate::modules::time_tracking::domain::{
    DateRange, DaySlice, SUMMARY_MAX_DAYS, Visibility, duration_seconds, hours, started_bounds,
    totals_by_project, validate_interval, validate_note,
};
use crate::modules::time_tracking::repository::{
    self as repo, DayBoundsRow, EntryData, EntryFilterRow, EntryRow, NewTimer,
};
use crate::shared::errors::AppError;
use crate::shared::ids::new_id;
use crate::shared::pagination::{Cursor, Page, PageRequest, split_page};
use crate::shared::time::Tz;

/// Distingue en un PATCH un campo ausente (`None`) de uno enviado como `null`
/// (`Some(None)`), que lo borra.
fn nullable<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

// ------------------------------------------------------------------ actor

/// Quién actúa sobre las entradas de un workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Access {
    /// `true` si el rol es admin u owner: ve y gestiona las entradas de todos.
    pub is_admin: bool,
    /// Usuario que actúa; `None` para una API key.
    pub user_id: Option<Uuid>,
}

impl Access {
    fn visibility(self) -> Result<Visibility, AppError> {
        Visibility::for_actor(self.is_admin, self.user_id)
    }
}

// ------------------------------------------------------------------ vistas

/// Entrada de tiempo.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TimeEntryView {
    /// Identificador de la entrada.
    pub id: Uuid,
    /// Usuario que registró el tiempo.
    pub user_id: Uuid,
    /// Proyecto, si lo tiene.
    pub project_id: Option<Uuid>,
    /// Tarea, si la tiene; siempre del proyecto indicado.
    pub task_id: Option<Uuid>,
    /// Inicio.
    pub started_at: DateTime<Utc>,
    /// Fin; `null` mientras el temporizador está en marcha.
    pub stopped_at: Option<DateTime<Utc>>,
    /// `true` si el temporizador está en marcha.
    pub running: bool,
    /// Duración en segundos; si está en marcha, hasta el momento de la respuesta.
    pub duration_seconds: i64,
    /// Nota libre.
    pub note: Option<String>,
    /// Tiempo facturable.
    pub billable: bool,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
    /// Última modificación.
    pub updated_at: DateTime<Utc>,
}

/// Estado del temporizador del usuario en este workspace.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TimerState {
    /// Entrada en marcha en este workspace, o `null` si no hay ninguna aquí.
    pub running: Option<TimeEntryView>,
}

/// Total de un proyecto en un resumen. Las horas se redondean a dos decimales;
/// los segundos son exactos.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ProjectTotalView {
    /// Proyecto; `null` para el tiempo sin proyecto.
    pub project_id: Option<Uuid>,
    /// Segundos registrados.
    pub seconds: i64,
    /// De ellos, segundos facturables.
    pub billable_seconds: i64,
    /// Horas, como cadena decimal con dos decimales.
    #[schema(value_type = String, example = "1.50")]
    pub hours: Decimal,
}

/// Total de un proyecto en un día local del workspace.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct DayTotalView {
    /// Día (ISO 8601) en la zona horaria del workspace.
    pub date: NaiveDate,
    /// Proyecto; `null` para el tiempo sin proyecto.
    pub project_id: Option<Uuid>,
    /// Segundos registrados ese día.
    pub seconds: i64,
    /// De ellos, segundos facturables.
    pub billable_seconds: i64,
    /// Horas, como cadena decimal con dos decimales.
    #[schema(value_type = String, example = "1.50")]
    pub hours: Decimal,
}

/// Horas por proyecto y día en un rango. Solo cuenta entradas cerradas; una
/// entrada que cruza la medianoche local se reparte entre los días.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TimeSummary {
    /// Primer día incluido.
    pub from: NaiveDate,
    /// Último día incluido.
    pub to: NaiveDate,
    /// Zona horaria IANA del workspace con la que se cortaron los días.
    #[schema(example = "America/La_Paz")]
    pub timezone: String,
    /// Segundos totales.
    pub total_seconds: i64,
    /// Segundos facturables totales.
    pub billable_seconds: i64,
    /// Horas totales, con dos decimales.
    #[schema(value_type = String, example = "12.25")]
    pub total_hours: Decimal,
    /// Totales por proyecto (primero el tiempo sin proyecto).
    pub projects: Vec<ProjectTotalView>,
    /// Totales por día y proyecto, en orden cronológico.
    pub days: Vec<DayTotalView>,
}

fn entry_view(row: EntryRow, now: DateTime<Utc>) -> TimeEntryView {
    TimeEntryView {
        running: row.stopped_at.is_none(),
        duration_seconds: duration_seconds(row.started_at, row.stopped_at, now),
        id: row.id,
        user_id: row.user_id,
        project_id: row.project_id,
        task_id: row.task_id,
        started_at: row.started_at,
        stopped_at: row.stopped_at,
        note: row.note,
        billable: row.billable,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

// ----------------------------------------------------------------- entradas

/// Arranque de un temporizador. Todos los campos son opcionales (`{}` vale).
#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct StartTimer {
    /// Proyecto del workspace.
    pub project_id: Option<Uuid>,
    /// Tarea del workspace; si no se indica el proyecto, se toma el de la tarea.
    pub task_id: Option<Uuid>,
    /// Nota libre (hasta 2000 caracteres).
    pub note: Option<String>,
    /// Tiempo facturable; `false` por defecto.
    pub billable: Option<bool>,
}

/// Entrada manual, ya terminada. Para tiempo en curso se usa el temporizador.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateEntry {
    /// Usuario al que se imputa el tiempo; por defecto, quien hace la petición.
    /// Imputárselo a otro miembro exige admin.
    pub user_id: Option<Uuid>,
    /// Proyecto del workspace.
    pub project_id: Option<Uuid>,
    /// Tarea del workspace; si no se indica el proyecto, se toma el de la tarea.
    pub task_id: Option<Uuid>,
    /// Inicio.
    pub started_at: DateTime<Utc>,
    /// Fin; debe ser posterior a `started_at`.
    pub stopped_at: DateTime<Utc>,
    /// Nota libre (hasta 2000 caracteres).
    pub note: Option<String>,
    /// Tiempo facturable; `false` por defecto.
    pub billable: Option<bool>,
}

/// Cambios parciales de una entrada. Un campo ausente no cambia; `null` lo borra.
/// Indicar `stopped_at` en una entrada en marcha la detiene.
#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateEntry {
    /// Nuevo proyecto; `null` lo quita (exige quitar también la tarea).
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<Uuid>)]
    pub project_id: Option<Option<Uuid>>,
    /// Nueva tarea; `null` la quita. Sin `project_id`, el proyecto pasa a ser el de la tarea.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<Uuid>)]
    pub task_id: Option<Option<Uuid>>,
    /// Nuevo inicio.
    pub started_at: Option<DateTime<Utc>>,
    /// Nuevo fin; no se puede volver a poner en marcha una entrada cerrada.
    pub stopped_at: Option<DateTime<Utc>>,
    /// Nueva nota; `null` la borra.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub note: Option<Option<String>>,
    /// Facturable o no.
    pub billable: Option<bool>,
}

/// Filtros del listado de entradas. Las fechas son días locales del workspace
/// sobre `started_at`.
#[derive(Debug, Clone, Default)]
pub struct EntryFilter {
    /// Solo las de este usuario (otro que no sea uno mismo exige admin).
    pub user_id: Option<Uuid>,
    /// Solo las de este proyecto.
    pub project_id: Option<Uuid>,
    /// Solo las de esta tarea.
    pub task_id: Option<Uuid>,
    /// Empezadas ese día o después.
    pub from: Option<NaiveDate>,
    /// Empezadas ese día o antes.
    pub to: Option<NaiveDate>,
    /// Solo facturables (`true`) o no facturables (`false`).
    pub billable: Option<bool>,
}

/// Orden del listado de entradas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntrySort {
    /// `-started_at`: más recientes primero (por defecto).
    NewestFirst,
    /// `started_at`: más antiguas primero.
    OldestFirst,
}

impl EntrySort {
    /// `None` aplica el orden por defecto.
    pub fn parse(raw: Option<&str>) -> Result<Self, AppError> {
        match raw {
            None | Some("-started_at") => Ok(Self::NewestFirst),
            Some("started_at") => Ok(Self::OldestFirst),
            Some(_) => Err(AppError::invalid_field(
                "sort",
                "must be started_at or -started_at",
            )),
        }
    }
}

/// Parámetros de un resumen.
#[derive(Debug, Clone)]
pub struct SummaryRequest {
    /// Primer día (local del workspace).
    pub from: NaiveDate,
    /// Último día (local del workspace); como mucho 366 días después de `from`.
    pub to: NaiveDate,
    /// Solo el tiempo de este usuario (otro que no sea uno mismo exige admin).
    pub user_id: Option<Uuid>,
    /// Solo el tiempo de este proyecto.
    pub project_id: Option<Uuid>,
}

// ---------------------------------------------------------- proyecto/tarea

/// Valida proyecto y tarea contra la fachada de Projects y devuelve el par que
/// se guarda. Un id de otro workspace se trata igual que uno inexistente.
async fn resolve_links(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Option<Uuid>,
    task_id: Option<Uuid>,
) -> Result<(Option<Uuid>, Option<Uuid>), AppError> {
    if let Some(task_id) = task_id {
        let task = projects::find_task_ref(db, workspace_id, task_id)
            .await?
            .ok_or_else(|| {
                AppError::invalid_field("task_id", "does not exist in this workspace")
            })?;
        if project_id.is_some_and(|project| project != task.project_id) {
            return Err(AppError::invalid_field(
                "task_id",
                "must belong to the given project_id",
            ));
        }
        return Ok((Some(task.project_id), Some(task_id)));
    }
    if let Some(project_id) = project_id {
        projects::find_project_ref(db, workspace_id, project_id)
            .await?
            .ok_or_else(|| {
                AppError::invalid_field("project_id", "does not exist in this workspace")
            })?;
    }
    Ok((project_id, None))
}

/// El proyecto o la tarea desaparecieron entre la validación y la escritura.
fn map_link_fk(err: sqlx::Error) -> AppError {
    let is_fk = err
        .as_database_error()
        .is_some_and(|db| db.code().as_deref() == Some("23503"));
    if is_fk {
        AppError::invalid_field("project_id", "the project or task no longer exists")
    } else {
        AppError::from(err)
    }
}

// --------------------------------------------------------------- timer

/// Arranca un temporizador para `user_id`. Si ya tiene uno en marcha, en este o
/// en otro workspace, responde 409 con su id y su workspace en `details`.
///
/// Excepción: si el temporizador en marcha está en un workspace donde el usuario
/// ya no puede pararlo (lo expulsaron o lo bajaron a viewer), se cierra ahora y
/// se arranca el nuevo. Si no, el usuario quedaría bloqueado en todos sus
/// workspaces por un temporizador al que ya no tiene acceso.
pub async fn start_timer(
    db: &PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
    input: StartTimer,
) -> Result<TimeEntryView, AppError> {
    let (project_id, task_id) =
        resolve_links(db, workspace_id, input.project_id, input.task_id).await?;
    let timer = NewTimer {
        project_id,
        task_id,
        note: validate_note(input.note)?,
        billable: input.billable.unwrap_or(false),
    };
    let mut released_stranded = false;
    loop {
        if let Some(row) = repo::insert_running(db, new_id(), workspace_id, user_id, &timer)
            .await
            .map_err(map_link_fk)?
        {
            return Ok(entry_view(row, Utc::now()));
        }
        // El otro temporizador ya está confirmado (el índice esperó a su
        // transacción); si lo pararon justo ahora, no hay id que dar.
        let Some(running) = repo::find_running_anywhere(db, user_id).await? else {
            return Err(AppError::conflict_with(
                "A timer is already running for this user; stop it first.",
                json!({}),
            ));
        };
        let can_stop_it = identity::member_role(db, running.workspace_id, user_id)
            .await?
            .is_some_and(|role| role.satisfies(Role::Editor));
        if !can_stop_it && !released_stranded {
            repo::stop_running(db, running.workspace_id, user_id).await?;
            released_stranded = true;
            continue;
        }
        return Err(AppError::conflict_with(
            "A timer is already running for this user; stop it first.",
            json!({
                "running_entry_id": running.id,
                "workspace_id": running.workspace_id,
            }),
        ));
    }
}

/// Para el temporizador de `user_id` en este workspace; `NotFound` si no hay ninguno aquí.
pub async fn stop_timer(
    db: &PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
) -> Result<TimeEntryView, AppError> {
    let row = repo::stop_running(db, workspace_id, user_id)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(entry_view(row, Utc::now()))
}

/// Temporizador en marcha de `user_id` en este workspace. Uno que corre en otro
/// workspace no aparece aquí (aislamiento), pero sí en el 409 de `start_timer`.
pub async fn current_timer(
    db: &PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
) -> Result<TimerState, AppError> {
    let now = Utc::now();
    Ok(TimerState {
        running: repo::find_running(db, workspace_id, user_id)
            .await?
            .map(|row| entry_view(row, now)),
    })
}

// ------------------------------------------------------------- entradas

/// Página de entradas visibles para el actor.
pub async fn list_entries(
    db: &PgPool,
    workspace_id: Uuid,
    access: Access,
    filter: &EntryFilter,
    sort: EntrySort,
    page: &PageRequest,
) -> Result<Page<TimeEntryView>, AppError> {
    let user_id = access.visibility()?.user_filter(filter.user_id)?;
    let tz = if filter.from.is_some() || filter.to.is_some() {
        identity::workspace_timezone(db, workspace_id).await?
    } else {
        Tz::UTC
    };
    let (started_from, started_before) = started_bounds(filter.from, filter.to, tz)?;
    let filter_row = EntryFilterRow {
        user_id,
        project_id: filter.project_id,
        task_id: filter.task_id,
        started_from,
        started_before,
        billable: filter.billable,
    };
    let rows = repo::list_entries(
        db,
        workspace_id,
        &filter_row,
        sort == EntrySort::NewestFirst,
        page.after,
        page.fetch_limit(),
    )
    .await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.started_at,
        id: row.id,
    });
    let now = Utc::now();
    Ok(Page {
        data: rows.into_iter().map(|row| entry_view(row, now)).collect(),
        next_cursor,
    })
}

/// Crea una entrada manual cerrada.
pub async fn create_entry(
    db: &PgPool,
    workspace_id: Uuid,
    access: Access,
    input: CreateEntry,
) -> Result<TimeEntryView, AppError> {
    let owner = match input.user_id {
        Some(target) if Some(target) == access.user_id => target,
        Some(target) => {
            if !access.is_admin {
                return Err(AppError::Forbidden);
            }
            if !identity::is_member(db, workspace_id, target).await? {
                return Err(AppError::invalid_field(
                    "user_id",
                    "must be a member of the workspace",
                ));
            }
            target
        }
        None => access.user_id.ok_or_else(|| {
            AppError::invalid_field("user_id", "is required when acting with an API key")
        })?,
    };
    validate_interval(input.started_at, Some(input.stopped_at), Utc::now())?;
    let (project_id, task_id) =
        resolve_links(db, workspace_id, input.project_id, input.task_id).await?;
    let data = EntryData {
        project_id,
        task_id,
        started_at: input.started_at,
        stopped_at: Some(input.stopped_at),
        note: validate_note(input.note)?,
        billable: input.billable.unwrap_or(false),
    };
    let row = repo::insert_entry(db, new_id(), workspace_id, owner, &data)
        .await
        .map_err(map_link_fk)?;
    Ok(entry_view(row, Utc::now()))
}

/// Entrada visible para el actor; `NotFound` si no existe, es de otro workspace
/// o es de otro miembro y el actor no es admin.
pub async fn get_entry(
    db: &PgPool,
    workspace_id: Uuid,
    access: Access,
    id: Uuid,
) -> Result<TimeEntryView, AppError> {
    let visibility = access.visibility()?;
    let row = repo::find_entry(db, workspace_id, id)
        .await?
        .filter(|row| visibility.can_see(row.user_id))
        .ok_or(AppError::NotFound)?;
    Ok(entry_view(row, Utc::now()))
}

/// Aplica cambios parciales a una entrada visible para el actor.
pub async fn update_entry(
    db: &PgPool,
    workspace_id: Uuid,
    access: Access,
    id: Uuid,
    changes: UpdateEntry,
) -> Result<TimeEntryView, AppError> {
    let visibility = access.visibility()?;
    let mut tx = db.begin().await?;
    let current = repo::lock_entry(&mut *tx, workspace_id, id)
        .await?
        .filter(|row| visibility.can_see(row.user_id))
        .ok_or(AppError::NotFound)?;

    let task_id = changes.task_id.unwrap_or(current.task_id);
    if changes.project_id == Some(None) && task_id.is_some() {
        return Err(AppError::invalid_field(
            "project_id",
            "cannot be removed while the entry has a task; clear task_id too",
        ));
    }
    let (project_id, task_id) = if changes.project_id.is_some() || changes.task_id.is_some() {
        // Una tarea nueva sin proyecto explícito arrastra su propio proyecto.
        let project_id = match (changes.project_id, changes.task_id) {
            (None, Some(Some(_))) => None,
            (project, _) => project.unwrap_or(current.project_id),
        };
        resolve_links(db, workspace_id, project_id, task_id).await?
    } else {
        (current.project_id, current.task_id)
    };

    let started_at = changes.started_at.unwrap_or(current.started_at);
    let stopped_at = changes.stopped_at.or(current.stopped_at);
    validate_interval(started_at, stopped_at, Utc::now())?;
    let data = EntryData {
        project_id,
        task_id,
        started_at,
        stopped_at,
        note: validate_note(changes.note.unwrap_or(current.note))?,
        billable: changes.billable.unwrap_or(current.billable),
    };
    let row = repo::update_entry(&mut *tx, workspace_id, id, &data)
        .await
        .map_err(map_link_fk)?;
    tx.commit().await?;
    Ok(entry_view(row, Utc::now()))
}

/// Borra una entrada visible para el actor.
pub async fn delete_entry(
    db: &PgPool,
    workspace_id: Uuid,
    access: Access,
    id: Uuid,
) -> Result<(), AppError> {
    let visibility = access.visibility()?;
    let row = repo::find_entry(db, workspace_id, id)
        .await?
        .filter(|row| visibility.can_see(row.user_id))
        .ok_or(AppError::NotFound)?;
    match repo::delete_entry(db, workspace_id, row.id).await? {
        0 => Err(AppError::NotFound),
        _ => Ok(()),
    }
}

// ---------------------------------------------------------------- resumen

async fn slices(
    db: &PgPool,
    workspace_id: Uuid,
    range: DateRange,
    tz: Tz,
    user_id: Option<Uuid>,
    project_id: Option<Uuid>,
) -> Result<Vec<DaySlice>, AppError> {
    let mut days = DayBoundsRow::default();
    for day in range.local_days(tz) {
        days.dates.push(day.date);
        days.starts.push(day.start);
        days.ends.push(day.end);
    }
    Ok(
        repo::day_slices(db, workspace_id, &days, user_id, project_id)
            .await?
            .into_iter()
            .map(|row| DaySlice {
                date: row.date,
                project_id: row.project_id,
                seconds: row.seconds,
                billable_seconds: row.billable_seconds,
            })
            .collect(),
    )
}

/// Horas por proyecto y día local del workspace en un rango de como mucho 366
/// días, con la misma visibilidad que el listado de entradas.
pub async fn summary(
    db: &PgPool,
    workspace_id: Uuid,
    access: Access,
    request: &SummaryRequest,
) -> Result<TimeSummary, AppError> {
    let user_id = access.visibility()?.user_filter(request.user_id)?;
    let range = DateRange::new(request.from, request.to, Some(SUMMARY_MAX_DAYS))?;
    let tz = identity::workspace_timezone(db, workspace_id).await?;
    let slices = slices(db, workspace_id, range, tz, user_id, request.project_id).await?;

    let projects = totals_by_project(&slices)
        .into_iter()
        .map(|total| ProjectTotalView {
            project_id: total.project_id,
            seconds: total.seconds,
            billable_seconds: total.billable_seconds,
            hours: hours(total.seconds),
        })
        .collect::<Vec<_>>();
    let total_seconds = projects.iter().map(|p| p.seconds).sum();
    let billable_seconds = projects.iter().map(|p| p.billable_seconds).sum();
    let days = slices
        .into_iter()
        .map(|slice| DayTotalView {
            date: slice.date,
            project_id: slice.project_id,
            seconds: slice.seconds,
            billable_seconds: slice.billable_seconds,
            hours: hours(slice.seconds),
        })
        .collect();
    Ok(TimeSummary {
        from: range.from,
        to: range.to,
        timezone: tz.name().to_owned(),
        total_seconds,
        billable_seconds,
        total_hours: hours(total_seconds),
        projects,
        days,
    })
}

// ----------------------------------------------------------------- fachada

/// Horas registradas en un proyecto (o sin proyecto) en un rango de días.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProjectHours {
    /// Proyecto; `None` para el tiempo sin proyecto.
    pub project_id: Option<Uuid>,
    /// Segundos exactos; úsalos para valorar (horas × tarifa) sin perder precisión.
    pub seconds: i64,
    /// De ellos, segundos facturables.
    pub billable_seconds: i64,
}

/// Fachada: horas por proyecto de todos los miembros del workspace en
/// `[from, to]` (días locales en la zona del workspace, como mucho 366). Solo
/// cuenta entradas cerradas. Con `project_id`, lee solo las de ese proyecto.
/// Pensada para valorar el tiempo con la tarifa de cada proyecto (Fase 4b,
/// ADR 0005); no aplica la visibilidad por usuario, que es cosa de la API.
pub async fn hours_by_project(
    db: &PgPool,
    workspace_id: Uuid,
    project_id: Option<Uuid>,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<Vec<ProjectHours>, AppError> {
    let range = DateRange::new(from, to, Some(SUMMARY_MAX_DAYS))?;
    let tz = identity::workspace_timezone(db, workspace_id).await?;
    let slices = slices(db, workspace_id, range, tz, None, project_id).await?;
    Ok(totals_by_project(&slices)
        .into_iter()
        .map(|total| ProjectHours {
            project_id: total.project_id,
            seconds: total.seconds,
            billable_seconds: total.billable_seconds,
        })
        .collect())
}

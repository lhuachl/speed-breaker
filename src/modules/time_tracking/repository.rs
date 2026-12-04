//! Acceso a datos del registro de tiempo. Consultas SQL explícitas; todas filtran
//! por `workspace_id` salvo la que busca el temporizador global de un usuario.

use chrono::{DateTime, NaiveDate, Utc};
use sqlx::{AssertSqlSafe, FromRow, PgExecutor};
use uuid::Uuid;

use crate::shared::pagination::Cursor;

// Columnas como macro: las consultas fijas siguen siendo literales con `concat!`.
macro_rules! entry_columns {
    () => {
        "id, workspace_id, user_id, project_id, task_id, started_at, stopped_at, note, \
         billable, created_at, updated_at"
    };
}

#[derive(Debug, Clone, FromRow)]
pub struct EntryRow {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub user_id: Uuid,
    pub project_id: Option<Uuid>,
    pub task_id: Option<Uuid>,
    pub started_at: DateTime<Utc>,
    pub stopped_at: Option<DateTime<Utc>>,
    pub note: Option<String>,
    pub billable: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Valores escribibles de una entrada, ya validados. El usuario no cambia nunca.
#[derive(Debug, Clone)]
pub struct EntryData {
    pub project_id: Option<Uuid>,
    pub task_id: Option<Uuid>,
    pub started_at: DateTime<Utc>,
    pub stopped_at: Option<DateTime<Utc>>,
    pub note: Option<String>,
    pub billable: bool,
}

/// Datos de un temporizador nuevo; empieza con la hora de la base.
#[derive(Debug, Clone)]
pub struct NewTimer {
    pub project_id: Option<Uuid>,
    pub task_id: Option<Uuid>,
    pub note: Option<String>,
    pub billable: bool,
}

/// Filtros de un listado de entradas.
#[derive(Debug, Clone, Default)]
pub struct EntryFilterRow {
    pub user_id: Option<Uuid>,
    pub project_id: Option<Uuid>,
    pub task_id: Option<Uuid>,
    pub started_from: Option<DateTime<Utc>>,
    pub started_before: Option<DateTime<Utc>>,
    pub billable: Option<bool>,
}

#[derive(Debug, Clone, FromRow)]
pub struct DaySliceRow {
    pub date: NaiveDate,
    pub project_id: Option<Uuid>,
    pub seconds: i64,
    pub billable_seconds: i64,
}

/// Arranca un temporizador si el usuario no tiene otro en marcha en ningún
/// workspace. `None` si ya lo tiene: el índice único parcial decide, también
/// entre peticiones simultáneas.
pub async fn insert_running(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    user_id: Uuid,
    timer: &NewTimer,
) -> sqlx::Result<Option<EntryRow>> {
    const SQL: &str = concat!(
        "INSERT INTO time_entries (id, workspace_id, user_id, project_id, task_id, started_at,
             note, billable)
         VALUES ($1, $2, $3, $4, $5, now(), $6, $7)
         ON CONFLICT (user_id) WHERE stopped_at IS NULL DO NOTHING
         RETURNING ",
        entry_columns!()
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(id)
        .bind(workspace_id)
        .bind(user_id)
        .bind(timer.project_id)
        .bind(timer.task_id)
        .bind(&timer.note)
        .bind(timer.billable)
        .fetch_optional(exec)
        .await
}

/// Temporizador en marcha del usuario en cualquiera de sus workspaces.
pub async fn find_running_anywhere(
    exec: impl PgExecutor<'_>,
    user_id: Uuid,
) -> sqlx::Result<Option<EntryRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        entry_columns!(),
        " FROM time_entries WHERE user_id = $1 AND stopped_at IS NULL"
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(user_id)
        .fetch_optional(exec)
        .await
}

/// Temporizador en marcha del usuario en este workspace.
pub async fn find_running(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
) -> sqlx::Result<Option<EntryRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        entry_columns!(),
        " FROM time_entries
         WHERE workspace_id = $1 AND user_id = $2 AND stopped_at IS NULL"
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(workspace_id)
        .bind(user_id)
        .fetch_optional(exec)
        .await
}

/// Para el temporizador del usuario en este workspace. La hora de parada es la
/// de la base, nunca anterior al arranque (el CHECK exige duración positiva).
pub async fn stop_running(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    user_id: Uuid,
) -> sqlx::Result<Option<EntryRow>> {
    const SQL: &str = concat!(
        "UPDATE time_entries
         SET stopped_at = GREATEST(now(), started_at + interval '1 microsecond'),
             updated_at = now()
         WHERE workspace_id = $1 AND user_id = $2 AND stopped_at IS NULL
         RETURNING ",
        entry_columns!()
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(workspace_id)
        .bind(user_id)
        .fetch_optional(exec)
        .await
}

pub async fn insert_entry(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    user_id: Uuid,
    data: &EntryData,
) -> sqlx::Result<EntryRow> {
    const SQL: &str = concat!(
        "INSERT INTO time_entries (id, workspace_id, user_id, project_id, task_id, started_at,
             stopped_at, note, billable)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING ",
        entry_columns!()
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(id)
        .bind(workspace_id)
        .bind(user_id)
        .bind(data.project_id)
        .bind(data.task_id)
        .bind(data.started_at)
        .bind(data.stopped_at)
        .bind(&data.note)
        .bind(data.billable)
        .fetch_one(exec)
        .await
}

pub async fn find_entry(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<EntryRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        entry_columns!(),
        " FROM time_entries WHERE workspace_id = $1 AND id = $2"
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(exec)
        .await
}

pub async fn lock_entry(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<EntryRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        entry_columns!(),
        " FROM time_entries WHERE workspace_id = $1 AND id = $2 FOR UPDATE"
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(exec)
        .await
}

pub async fn update_entry(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    data: &EntryData,
) -> sqlx::Result<EntryRow> {
    const SQL: &str = concat!(
        "UPDATE time_entries SET project_id = $3, task_id = $4, started_at = $5,
             stopped_at = $6, note = $7, billable = $8, updated_at = now()
         WHERE workspace_id = $1 AND id = $2
         RETURNING ",
        entry_columns!()
    );
    sqlx::query_as::<_, EntryRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .bind(data.project_id)
        .bind(data.task_id)
        .bind(data.started_at)
        .bind(data.stopped_at)
        .bind(&data.note)
        .bind(data.billable)
        .fetch_one(exec)
        .await
}

pub async fn delete_entry(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM time_entries WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|done| done.rows_affected())
}

/// Entradas paginadas por `(started_at, id)`. El cursor común lleva `started_at`
/// en su campo `created_at`.
pub async fn list_entries(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    filter: &EntryFilterRow,
    newest_first: bool,
    after: Option<Cursor>,
    fetch_limit: i64,
) -> sqlx::Result<Vec<EntryRow>> {
    let (cmp, dir) = if newest_first {
        ("<", "DESC")
    } else {
        (">", "ASC")
    };
    let sql = format!(
        "SELECT {columns} FROM time_entries
         WHERE workspace_id = $1
           AND ($2::uuid IS NULL OR user_id = $2)
           AND ($3::uuid IS NULL OR project_id = $3)
           AND ($4::uuid IS NULL OR task_id = $4)
           AND ($5::timestamptz IS NULL OR started_at >= $5)
           AND ($6::timestamptz IS NULL OR started_at < $6)
           AND ($7::boolean IS NULL OR billable = $7)
           AND ($8::timestamptz IS NULL OR (started_at, id) {cmp} ($8, $9::uuid))
         ORDER BY started_at {dir}, id {dir}
         LIMIT $10",
        columns = entry_columns!(),
    );
    // Auditado: solo se interpolan fragmentos constantes elegidos arriba.
    sqlx::query_as::<_, EntryRow>(AssertSqlSafe(sql))
        .bind(workspace_id)
        .bind(filter.user_id)
        .bind(filter.project_id)
        .bind(filter.task_id)
        .bind(filter.started_from)
        .bind(filter.started_before)
        .bind(filter.billable)
        .bind(after.map(|c| c.created_at))
        .bind(after.map(|c| c.id))
        .bind(fetch_limit)
        .fetch_all(exec)
        .await
}

/// Límites de los días de un resumen, ya calculados en la zona del workspace:
/// el día `dates[i]` ocupa `[starts[i], ends[i])` en UTC.
#[derive(Debug, Clone, Default)]
pub struct DayBoundsRow {
    pub dates: Vec<NaiveDate>,
    pub starts: Vec<DateTime<Utc>>,
    pub ends: Vec<DateTime<Utc>>,
}

/// Segundos por día local y proyecto de las entradas cerradas que se solapan con
/// los días de `days`. Una entrada que cruza la medianoche local se reparte
/// entre los días.
///
/// Los días son contiguos y están ordenados, así que `width_bucket` encuentra
/// por búsqueda binaria el primer y el último día de cada entrada: el coste es
/// proporcional a las entradas y a sus trozos, no a entradas × días.
pub async fn day_slices(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    days: &DayBoundsRow,
    user_id: Option<Uuid>,
    project_id: Option<Uuid>,
) -> sqlx::Result<Vec<DaySliceRow>> {
    let (Some(range_start), Some(range_end)) = (days.starts.first(), days.ends.last()) else {
        return Ok(Vec::new());
    };
    sqlx::query_as::<_, DaySliceRow>(
        "WITH entries AS MATERIALIZED (
             SELECT e.project_id, e.billable, e.started_at, e.stopped_at
             FROM time_entries e
             WHERE e.workspace_id = $1
               AND e.stopped_at IS NOT NULL
               AND e.started_at < $6
               AND e.stopped_at > $5
               AND ($7::uuid IS NULL OR e.user_id = $7)
               AND ($8::uuid IS NULL OR e.project_id = $8)
         ),
         slices AS (
             SELECT ($2::date[])[i] AS day, e.project_id, e.billable,
                    extract(epoch FROM least(e.stopped_at, ($4::timestamptz[])[i])
                                     - greatest(e.started_at, ($3::timestamptz[])[i])) AS secs
             FROM entries e
             CROSS JOIN LATERAL generate_series(
                 greatest(width_bucket(e.started_at, $3::timestamptz[]), 1),
                 least(width_bucket(e.stopped_at, $3::timestamptz[]), cardinality($3::timestamptz[]))
             ) AS i
         )
         SELECT day AS date, project_id,
                round(sum(secs))::bigint AS seconds,
                round(sum(CASE WHEN billable THEN secs ELSE 0 END))::bigint AS billable_seconds
         FROM slices
         WHERE secs > 0
         GROUP BY day, project_id
         ORDER BY day, project_id NULLS FIRST",
    )
    .bind(workspace_id)
    .bind(&days.dates)
    .bind(&days.starts)
    .bind(&days.ends)
    .bind(range_start)
    .bind(range_end)
    .bind(user_id)
    .bind(project_id)
    .fetch_all(exec)
    .await
}

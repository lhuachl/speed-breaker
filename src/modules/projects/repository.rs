//! Acceso a datos de proyectos y tareas. Consultas SQL explícitas; todas filtran
//! por `workspace_id` en el propio SQL.

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use sqlx::{AssertSqlSafe, FromRow, PgExecutor};
use uuid::Uuid;

use crate::modules::projects::domain::PositionCursor;
use crate::shared::pagination::{Cursor, PageRequest};

#[derive(Debug, Clone, FromRow)]
pub struct ProjectRow {
    pub id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub status: String,
    pub start_date: Option<NaiveDate>,
    pub due_date: Option<NaiveDate>,
    pub hourly_rate_amount: Option<Decimal>,
    pub hourly_rate_currency: Option<String>,
    pub color: Option<String>,
    pub icon: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Valores escribibles de un proyecto, ya validados.
#[derive(Debug, Clone)]
pub struct ProjectData {
    pub name: String,
    pub description: Option<String>,
    pub status: &'static str,
    pub start_date: Option<NaiveDate>,
    pub due_date: Option<NaiveDate>,
    pub hourly_rate_amount: Option<Decimal>,
    pub hourly_rate_currency: Option<String>,
    pub color: Option<String>,
    pub icon: Option<String>,
}

#[derive(Debug, Clone, FromRow)]
pub struct TaskRow {
    pub id: Uuid,
    pub project_id: Uuid,
    pub parent_task_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub status: String,
    pub priority: String,
    pub start_date: Option<NaiveDate>,
    pub due_date: Option<NaiveDate>,
    pub assignee_id: Option<Uuid>,
    pub completed_at: Option<DateTime<Utc>>,
    pub position: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Valores escribibles de una tarea, ya validados. `project_id` no cambia nunca.
#[derive(Debug, Clone)]
pub struct TaskData {
    pub parent_task_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub status: &'static str,
    pub priority: &'static str,
    pub start_date: Option<NaiveDate>,
    pub due_date: Option<NaiveDate>,
    pub assignee_id: Option<Uuid>,
    pub completed_at: Option<DateTime<Utc>>,
    pub position: i64,
}

/// Filtros de un listado de tareas.
#[derive(Debug, Clone, Default)]
pub struct TaskFilterRow {
    pub status: Option<&'static str>,
    pub priority: Option<&'static str>,
    pub assignee_id: Option<Uuid>,
    pub due_from: Option<NaiveDate>,
    pub due_to: Option<NaiveDate>,
    pub root_only: bool,
}

/// Qué tareas lista la consulta: las de un proyecto o las hijas de una tarea.
#[derive(Debug, Clone, Copy)]
pub enum TaskScope {
    Project(Uuid),
    Children(Uuid),
}

/// Orden y posición keyset de un listado de tareas.
#[derive(Debug, Clone, Copy)]
pub enum TaskKeyset {
    Position(Option<PositionCursor>),
    Created {
        newest_first: bool,
        after: Option<Cursor>,
    },
}

// Columnas como macros: así las consultas fijas se arman con `concat!` y siguen
// siendo literales (sqlx exige auditar el SQL construido en tiempo de ejecución).
macro_rules! project_columns {
    () => {
        "id, name, description, status, start_date, due_date, hourly_rate_amount, \
         hourly_rate_currency, color, icon, created_at, updated_at"
    };
}

macro_rules! task_columns {
    () => {
        "id, project_id, parent_task_id, title, description, status, priority, start_date, \
         due_date, assignee_id, completed_at, position, created_at, updated_at"
    };
}

// --------------------------------------------------------------- proyectos

pub async fn insert_project(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    data: &ProjectData,
) -> sqlx::Result<ProjectRow> {
    const SQL: &str = concat!(
        "INSERT INTO projects (id, workspace_id, name, description, status, start_date,
             due_date, hourly_rate_amount, hourly_rate_currency, color, icon)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING ",
        project_columns!()
    );
    sqlx::query_as::<_, ProjectRow>(SQL)
        .bind(id)
        .bind(workspace_id)
        .bind(&data.name)
        .bind(&data.description)
        .bind(data.status)
        .bind(data.start_date)
        .bind(data.due_date)
        .bind(data.hourly_rate_amount)
        .bind(&data.hourly_rate_currency)
        .bind(&data.color)
        .bind(&data.icon)
        .fetch_one(exec)
        .await
}

pub async fn find_project(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<ProjectRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        project_columns!(),
        " FROM projects WHERE workspace_id = $1 AND id = $2"
    );
    sqlx::query_as::<_, ProjectRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(exec)
        .await
}

/// Varios proyectos del workspace a la vez; los ids ajenos o inexistentes se ignoran.
pub async fn find_projects(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<ProjectRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        project_columns!(),
        " FROM projects WHERE workspace_id = $1 AND id = ANY($2)
         ORDER BY id"
    );
    sqlx::query_as::<_, ProjectRow>(SQL)
        .bind(workspace_id)
        .bind(ids)
        .fetch_all(exec)
        .await
}

/// Bloquea la fila del proyecto. Serializa los cambios de jerarquía de sus tareas.
pub async fn lock_project(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<ProjectRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        project_columns!(),
        " FROM projects WHERE workspace_id = $1 AND id = $2
         FOR NO KEY UPDATE"
    );
    sqlx::query_as::<_, ProjectRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(exec)
        .await
}

pub async fn list_projects(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    status: Option<&'static str>,
    newest_first: bool,
    after: Option<Cursor>,
    fetch_limit: i64,
) -> sqlx::Result<Vec<ProjectRow>> {
    let (cmp, dir) = if newest_first {
        ("<", "DESC")
    } else {
        (">", "ASC")
    };
    let sql = format!(
        "SELECT {columns} FROM projects
         WHERE workspace_id = $1
           AND ($2::text IS NULL OR status = $2)
           AND ($3::timestamptz IS NULL OR (created_at, id) {cmp} ($3, $4::uuid))
         ORDER BY created_at {dir}, id {dir}
         LIMIT $5",
        columns = project_columns!(),
    );
    // Auditado: solo se interpolan fragmentos constantes elegidos arriba.
    sqlx::query_as::<_, ProjectRow>(AssertSqlSafe(sql))
        .bind(workspace_id)
        .bind(status)
        .bind(after.map(|c| c.created_at))
        .bind(after.map(|c| c.id))
        .bind(fetch_limit)
        .fetch_all(exec)
        .await
}

pub async fn update_project(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    data: &ProjectData,
) -> sqlx::Result<ProjectRow> {
    const SQL: &str = concat!(
        "UPDATE projects SET name = $3, description = $4, status = $5, start_date = $6,
             due_date = $7, hourly_rate_amount = $8, hourly_rate_currency = $9, color = $10,
             icon = $11, updated_at = now()
         WHERE workspace_id = $1 AND id = $2
         RETURNING ",
        project_columns!()
    );
    sqlx::query_as::<_, ProjectRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .bind(&data.name)
        .bind(&data.description)
        .bind(data.status)
        .bind(data.start_date)
        .bind(data.due_date)
        .bind(data.hourly_rate_amount)
        .bind(&data.hourly_rate_currency)
        .bind(&data.color)
        .bind(&data.icon)
        .fetch_one(exec)
        .await
}

/// Borra el proyecto; sus tareas caen en cascada.
pub async fn delete_project(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM projects WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|done| done.rows_affected())
}

// ------------------------------------------------------------------ tareas

pub async fn insert_task(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_id: Uuid,
    id: Uuid,
    data: &TaskData,
) -> sqlx::Result<TaskRow> {
    const SQL: &str = concat!(
        "INSERT INTO tasks (id, workspace_id, project_id, parent_task_id, title, description,
             status, priority, start_date, due_date, assignee_id, completed_at, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING ",
        task_columns!()
    );
    sqlx::query_as::<_, TaskRow>(SQL)
        .bind(id)
        .bind(workspace_id)
        .bind(project_id)
        .bind(data.parent_task_id)
        .bind(&data.title)
        .bind(&data.description)
        .bind(data.status)
        .bind(data.priority)
        .bind(data.start_date)
        .bind(data.due_date)
        .bind(data.assignee_id)
        .bind(data.completed_at)
        .bind(data.position)
        .fetch_one(exec)
        .await
}

pub async fn find_task(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<TaskRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        task_columns!(),
        " FROM tasks WHERE workspace_id = $1 AND id = $2"
    );
    sqlx::query_as::<_, TaskRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(exec)
        .await
}

pub async fn lock_task(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<TaskRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        task_columns!(),
        " FROM tasks WHERE workspace_id = $1 AND id = $2 FOR UPDATE"
    );
    sqlx::query_as::<_, TaskRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(exec)
        .await
}

/// Cadena de ancestros de una tarea, empezando por ella misma.
pub async fn ancestor_chain(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    task_id: Uuid,
) -> sqlx::Result<Vec<Uuid>> {
    // La cota de profundidad protege la consulta aunque los datos tuvieran un ciclo.
    sqlx::query_scalar::<_, Uuid>(
        "WITH RECURSIVE chain AS (
             SELECT id, parent_task_id, 1 AS depth
             FROM tasks WHERE workspace_id = $1 AND id = $2
             UNION ALL
             SELECT t.id, t.parent_task_id, c.depth + 1
             FROM tasks t
             JOIN chain c ON t.id = c.parent_task_id
             WHERE t.workspace_id = $1 AND c.depth < 10000
         )
         SELECT id FROM chain ORDER BY depth",
    )
    .bind(workspace_id)
    .bind(task_id)
    .fetch_all(exec)
    .await
}

/// Mayor posición entre las hermanas (mismo proyecto y mismo padre).
pub async fn max_sibling_position(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_id: Uuid,
    parent_task_id: Option<Uuid>,
) -> sqlx::Result<Option<i64>> {
    sqlx::query_scalar::<_, Option<i64>>(
        "SELECT max(position) FROM tasks
         WHERE workspace_id = $1 AND project_id = $2
           AND parent_task_id IS NOT DISTINCT FROM $3",
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(parent_task_id)
    .fetch_one(exec)
    .await
}

pub async fn list_tasks(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    scope: TaskScope,
    filter: &TaskFilterRow,
    keyset: TaskKeyset,
    fetch_limit: i64,
) -> sqlx::Result<Vec<TaskRow>> {
    let (scope_column, scope_id) = match scope {
        TaskScope::Project(id) => ("project_id", id),
        TaskScope::Children(id) => ("parent_task_id", id),
    };
    let (keyset_sql, order_sql) = match keyset {
        TaskKeyset::Position(_) => (
            "($9::bigint IS NULL OR (position, id) > ($9, $10::uuid))",
            "position, id",
        ),
        TaskKeyset::Created {
            newest_first: false,
            ..
        } => (
            "($9::timestamptz IS NULL OR (created_at, id) > ($9, $10::uuid))",
            "created_at, id",
        ),
        TaskKeyset::Created {
            newest_first: true, ..
        } => (
            "($9::timestamptz IS NULL OR (created_at, id) < ($9, $10::uuid))",
            "created_at DESC, id DESC",
        ),
    };
    let sql = format!(
        "SELECT {columns} FROM tasks
         WHERE workspace_id = $1 AND {scope_column} = $2
           AND ($3::text IS NULL OR status = $3)
           AND ($4::text IS NULL OR priority = $4)
           AND ($5::uuid IS NULL OR assignee_id = $5)
           AND ($6::date IS NULL OR due_date >= $6)
           AND ($7::date IS NULL OR due_date <= $7)
           AND (NOT $8 OR parent_task_id IS NULL)
           AND {keyset_sql}
         ORDER BY {order_sql}
         LIMIT $11",
        columns = task_columns!(),
    );
    // Auditado: solo se interpolan fragmentos constantes elegidos arriba.
    let query = sqlx::query_as::<_, TaskRow>(AssertSqlSafe(sql))
        .bind(workspace_id)
        .bind(scope_id)
        .bind(filter.status)
        .bind(filter.priority)
        .bind(filter.assignee_id)
        .bind(filter.due_from)
        .bind(filter.due_to)
        .bind(filter.root_only);
    let query = match keyset {
        TaskKeyset::Position(after) => query
            .bind(after.map(|c| c.position))
            .bind(after.map(|c| c.id)),
        TaskKeyset::Created { after, .. } => query
            .bind(after.map(|c| c.created_at))
            .bind(after.map(|c| c.id)),
    };
    query.bind(fetch_limit).fetch_all(exec).await
}

pub async fn update_task(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    data: &TaskData,
) -> sqlx::Result<TaskRow> {
    const SQL: &str = concat!(
        "UPDATE tasks SET parent_task_id = $3, title = $4, description = $5, status = $6,
             priority = $7, start_date = $8, due_date = $9, assignee_id = $10,
             completed_at = $11, position = $12, updated_at = now()
         WHERE workspace_id = $1 AND id = $2
         RETURNING ",
        task_columns!()
    );
    sqlx::query_as::<_, TaskRow>(SQL)
        .bind(workspace_id)
        .bind(id)
        .bind(data.parent_task_id)
        .bind(&data.title)
        .bind(&data.description)
        .bind(data.status)
        .bind(data.priority)
        .bind(data.start_date)
        .bind(data.due_date)
        .bind(data.assignee_id)
        .bind(data.completed_at)
        .bind(data.position)
        .fetch_one(exec)
        .await
}

/// Filtros del listado de tareas de todo el workspace.
#[derive(Debug, Clone, Default)]
pub struct WorkspaceTaskFilterRow {
    pub status: Option<&'static str>,
    pub project_status: Option<&'static str>,
    pub project_id: Option<Uuid>,
    pub assignee_id: Option<Uuid>,
    pub due_after: Option<NaiveDate>,
    pub due_before: Option<NaiveDate>,
    /// Agenda del día: el día local y su intervalo `[inicio, fin)` en UTC.
    pub agenda: Option<(NaiveDate, DateTime<Utc>, DateTime<Utc>)>,
}

/// Tareas de todos los proyectos del workspace, paginadas por `(created_at, id)`.
pub async fn list_workspace_tasks(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    filter: &WorkspaceTaskFilterRow,
    newest_first: bool,
    after: Option<Cursor>,
    fetch_limit: i64,
) -> sqlx::Result<Vec<TaskRow>> {
    let (cmp, dir) = if newest_first {
        ("<", "DESC")
    } else {
        (">", "ASC")
    };
    let sql = format!(
        "SELECT {columns} FROM tasks t
         WHERE t.workspace_id = $1
           AND ($2::text IS NULL OR t.status = $2)
           AND ($3::uuid IS NULL OR t.project_id = $3)
           AND ($4::uuid IS NULL OR t.assignee_id = $4)
           AND ($5::date IS NULL OR t.due_date >= $5)
           AND ($6::date IS NULL OR t.due_date <= $6)
           AND ($7::text IS NULL OR EXISTS (
                 SELECT 1 FROM projects p
                  WHERE p.workspace_id = t.workspace_id AND p.id = t.project_id
                    AND p.status = $7))
           AND ($8::date IS NULL
                OR t.status = 'in_progress'
                OR (t.status = 'todo' AND t.due_date <= $8)
                OR (t.status = 'done'
                    AND (t.due_date = $8 OR (t.completed_at >= $9 AND t.completed_at < $10))))
           AND ($11::timestamptz IS NULL OR (t.created_at, t.id) {cmp} ($11, $12::uuid))
         ORDER BY t.created_at {dir}, t.id {dir}
         LIMIT $13",
        columns = task_columns!(),
    );
    // Auditado: solo se interpolan fragmentos constantes elegidos arriba.
    sqlx::query_as::<_, TaskRow>(AssertSqlSafe(sql))
        .bind(workspace_id)
        .bind(filter.status)
        .bind(filter.project_id)
        .bind(filter.assignee_id)
        .bind(filter.due_after)
        .bind(filter.due_before)
        .bind(filter.project_status)
        .bind(filter.agenda.map(|(day, _, _)| day))
        .bind(filter.agenda.map(|(_, start, _)| start))
        .bind(filter.agenda.map(|(_, _, end)| end))
        .bind(after.map(|c| c.created_at))
        .bind(after.map(|c| c.id))
        .bind(fetch_limit)
        .fetch_all(exec)
        .await
}

/// Borra la tarea; sus subtareas caen en cascada.
pub async fn delete_task(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM tasks WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|done| done.rows_affected())
}

/// Varias tareas del workspace a la vez; los ids ajenos o inexistentes se ignoran.
pub async fn find_tasks(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<TaskRow>> {
    const SQL: &str = concat!(
        "SELECT ",
        task_columns!(),
        " FROM tasks WHERE workspace_id = $1 AND id = ANY($2)
         ORDER BY id"
    );
    sqlx::query_as::<_, TaskRow>(SQL)
        .bind(workspace_id)
        .bind(ids)
        .fetch_all(exec)
        .await
}

// ------------------------------------------- vínculos con transacciones (4b)

/// Vínculo de un proyecto con una transacción de Finance (solo la referencia).
#[derive(Debug, Clone, FromRow)]
pub struct ProjectTransactionRow {
    pub project_id: Uuid,
    pub transaction_id: Uuid,
    pub linked_at: DateTime<Utc>,
    pub linked_by: Option<Uuid>,
}

/// Vincula la transacción al proyecto. Falla con violación de unicidad si la
/// transacción ya está vinculada a cualquier proyecto del workspace.
pub async fn insert_project_transaction(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_id: Uuid,
    transaction_id: Uuid,
    linked_by: Option<Uuid>,
) -> sqlx::Result<ProjectTransactionRow> {
    sqlx::query_as::<_, ProjectTransactionRow>(
        "INSERT INTO project_transactions (workspace_id, project_id, transaction_id, linked_by)
         VALUES ($1, $2, $3, $4)
         RETURNING project_id, transaction_id, linked_at, linked_by",
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(transaction_id)
    .bind(linked_by)
    .fetch_one(exec)
    .await
}

/// Vínculo actual de una transacción, sea cual sea su proyecto.
pub async fn find_transaction_link(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    transaction_id: Uuid,
) -> sqlx::Result<Option<ProjectTransactionRow>> {
    sqlx::query_as::<_, ProjectTransactionRow>(
        "SELECT project_id, transaction_id, linked_at, linked_by
           FROM project_transactions
          WHERE workspace_id = $1 AND transaction_id = $2",
    )
    .bind(workspace_id)
    .bind(transaction_id)
    .fetch_optional(exec)
    .await
}

/// Proyecto de cada una de las transacciones dadas que tenga vínculo.
pub async fn links_for_transactions(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    transaction_ids: &[Uuid],
) -> sqlx::Result<Vec<(Uuid, Uuid)>> {
    sqlx::query_as::<_, (Uuid, Uuid)>(
        "SELECT transaction_id, project_id FROM project_transactions
          WHERE workspace_id = $1 AND transaction_id = ANY($2)
          ORDER BY transaction_id",
    )
    .bind(workspace_id)
    .bind(transaction_ids)
    .fetch_all(exec)
    .await
}

/// Página de vínculos de un proyecto por `(linked_at, transaction_id)`.
pub async fn list_project_transactions(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_id: Uuid,
    page: &PageRequest,
) -> sqlx::Result<Vec<ProjectTransactionRow>> {
    sqlx::query_as::<_, ProjectTransactionRow>(
        "SELECT project_id, transaction_id, linked_at, linked_by
           FROM project_transactions
          WHERE workspace_id = $1 AND project_id = $2
            AND ($3::timestamptz IS NULL OR (linked_at, transaction_id) > ($3, $4::uuid))
          ORDER BY linked_at, transaction_id
          LIMIT $5",
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Todas las transacciones vinculadas a un proyecto.
pub async fn project_transaction_ids(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_id: Uuid,
) -> sqlx::Result<Vec<Uuid>> {
    sqlx::query_scalar(
        "SELECT transaction_id FROM project_transactions
          WHERE workspace_id = $1 AND project_id = $2
          ORDER BY linked_at, transaction_id",
    )
    .bind(workspace_id)
    .bind(project_id)
    .fetch_all(exec)
    .await
}

/// Quita el vínculo de la transacción con ese proyecto; devuelve las filas borradas.
pub async fn delete_project_transaction(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    project_id: Uuid,
    transaction_id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query(
        "DELETE FROM project_transactions
          WHERE workspace_id = $1 AND project_id = $2 AND transaction_id = $3",
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(transaction_id)
    .execute(exec)
    .await
    .map(|done| done.rows_affected())
}

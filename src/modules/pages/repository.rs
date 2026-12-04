//! Acceso a datos del módulo pages. Consultas SQL explícitas; todas filtran por
//! `workspace_id` en el propio SQL, salvo las del job de limpieza, que recorre
//! todos los workspaces y conserva el `workspace_id` de cada fila.

use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{FromRow, PgExecutor};
use uuid::Uuid;

use crate::modules::pages::domain::blocks::{BlockState, BlockType};
use crate::shared::pagination::PageRequest;

/// Profundidad máxima que recorren las consultas recursivas del árbol. Evita un
/// bucle infinito si alguna vez se colara un ciclo.
const MAX_TREE_DEPTH: i32 = 10_000;

#[derive(Debug, Clone, FromRow)]
pub struct PageRow {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub title: String,
    pub icon: Option<String>,
    pub attached_to_type: Option<String>,
    pub attached_to_id: Option<Uuid>,
    pub archived_at: Option<DateTime<Utc>>,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Datos editables de una página, ya validados.
#[derive(Debug, Clone)]
pub struct PageFields<'a> {
    pub parent_id: Option<Uuid>,
    pub title: &'a str,
    pub icon: Option<&'a str>,
    pub attached_to_type: Option<&'a str>,
    pub attached_to_id: Option<Uuid>,
}

#[derive(Debug, Clone, FromRow)]
pub struct BlockRow {
    pub id: Uuid,
    pub parent_block_id: Option<Uuid>,
    pub position: String,
    #[sqlx(rename = "type")]
    pub block_type: String,
    pub content: Value,
    pub version: i32,
}

#[derive(Debug, Clone, FromRow)]
pub struct LinkRow {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub source_type: String,
    pub source_id: Uuid,
    pub target_type: String,
    pub target_id: Uuid,
    pub origin: String,
    pub created_at: DateTime<Utc>,
}

/// Datos de un enlace nuevo.
#[derive(Debug, Clone)]
pub struct NewLink<'a> {
    pub id: Uuid,
    pub source_type: &'a str,
    pub source_id: Uuid,
    pub target_type: &'a str,
    pub target_id: Uuid,
    pub origin: &'a str,
    pub created_by: Option<Uuid>,
}

#[derive(Debug, Clone, FromRow)]
pub struct ResolvedPageRow {
    pub id: Uuid,
    pub title: String,
    pub archived: bool,
}

#[derive(Debug, Clone, FromRow)]
pub struct SearchRow {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub title: String,
    pub icon: Option<String>,
    pub rank: f64,
    pub snippet: Option<String>,
}

#[derive(Debug, Clone, FromRow)]
pub struct AttachmentRow {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub attached_to_type: String,
    pub attached_to_id: Uuid,
}

/// `true` si el error es una violación de unicidad de PostgreSQL (SQLSTATE 23505).
pub fn is_unique_violation(err: &sqlx::Error) -> bool {
    err.as_database_error()
        .and_then(|db| db.code())
        .is_some_and(|code| code == "23505")
}

/// Columnas de `PageRow`. Macro para componer SQL estático con `concat!`.
macro_rules! page_columns {
    () => {
        "id, parent_id, title, icon, attached_to_type, attached_to_id, \
         archived_at, created_by, created_at, updated_at"
    };
}

// ------------------------------------------------------------------ páginas

/// Serializa los cambios de forma del árbol (mover, archivar, restaurar, borrar)
/// dentro de un workspace hasta el final de la transacción. Así dos movimientos
/// concurrentes no pueden crear un ciclo entre los dos.
pub async fn lock_tree(exec: impl PgExecutor<'_>, workspace_id: Uuid) -> sqlx::Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('pages.tree:' || $1::text, 0))")
        .bind(workspace_id)
        .execute(exec)
        .await
        .map(|_| ())
}

pub async fn insert_page(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    fields: &PageFields<'_>,
    created_by: Option<Uuid>,
) -> sqlx::Result<PageRow> {
    sqlx::query_as::<_, PageRow>(concat!(
        "INSERT INTO pages (id, workspace_id, parent_id, title, icon, attached_to_type,
                            attached_to_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ",
        page_columns!()
    ))
    .bind(id)
    .bind(workspace_id)
    .bind(fields.parent_id)
    .bind(fields.title)
    .bind(fields.icon)
    .bind(fields.attached_to_type)
    .bind(fields.attached_to_id)
    .bind(created_by)
    .fetch_one(exec)
    .await
}

pub async fn find_page(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<PageRow>> {
    sqlx::query_as::<_, PageRow>(concat!(
        "SELECT ",
        page_columns!(),
        " FROM pages WHERE workspace_id = $1 AND id = $2"
    ))
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(exec)
    .await
}

/// Igual que [`find_page`], pero bloquea la fila hasta el final de la transacción.
/// Serializa las ediciones de bloques de una misma página.
pub async fn lock_page(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<PageRow>> {
    sqlx::query_as::<_, PageRow>(concat!(
        "SELECT ",
        page_columns!(),
        " FROM pages WHERE workspace_id = $1 AND id = $2 FOR UPDATE"
    ))
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(exec)
    .await
}

/// Filtro de nivel para listar páginas.
#[derive(Debug, Clone, Copy)]
pub enum Level {
    /// Páginas de primer nivel. Con `archived`, las raíces de cada subárbol archivado.
    Roots,
    /// Hijas directas de una página.
    ChildrenOf(Uuid),
    /// Cualquier nivel (por ejemplo, al filtrar por entidad adjunta).
    Any,
}

pub async fn list_pages(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    level: Level,
    archived: bool,
    attached: Option<(&str, Uuid)>,
    page: &PageRequest,
) -> sqlx::Result<Vec<PageRow>> {
    let (parent, any_level) = match level {
        Level::Roots => (None, false),
        Level::ChildrenOf(id) => (Some(id), false),
        Level::Any => (None, true),
    };
    sqlx::query_as::<_, PageRow>(concat!(
        "SELECT ",
        page_columns!(),
        " FROM pages p
         WHERE p.workspace_id = $1
           AND (CASE WHEN $4 THEN p.archived_at IS NOT NULL ELSE p.archived_at IS NULL END)
           AND ($3
                OR ($2::uuid IS NOT NULL AND p.parent_id = $2)
                OR ($2::uuid IS NULL AND (
                        p.parent_id IS NULL
                        OR ($4 AND EXISTS (
                            SELECT 1 FROM pages anc
                            WHERE anc.workspace_id = p.workspace_id
                              AND anc.id = p.parent_id
                              AND anc.archived_at IS NULL)))))
           AND ($5::text IS NULL OR (p.attached_to_type = $5 AND p.attached_to_id = $6))
           AND ($7::timestamptz IS NULL OR (p.created_at, p.id) > ($7, $8::uuid))
         ORDER BY p.created_at, p.id
         LIMIT $9"
    ))
    .bind(workspace_id)
    .bind(parent)
    .bind(any_level)
    .bind(archived)
    .bind(attached.map(|(kind, _)| kind))
    .bind(attached.map(|(_, id)| id))
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Ancestros de una página, de su padre hacia la raíz.
pub async fn parent_chain(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Vec<Uuid>> {
    sqlx::query_scalar::<_, Uuid>(
        "WITH RECURSIVE chain (id, depth) AS (
             SELECT parent_id, 1 FROM pages WHERE workspace_id = $1 AND id = $2
             UNION ALL
             SELECT p.parent_id, chain.depth + 1
             FROM pages p
             JOIN chain ON p.workspace_id = $1 AND p.id = chain.id
             WHERE chain.depth < $3
         )
         SELECT id FROM chain WHERE id IS NOT NULL ORDER BY depth",
    )
    .bind(workspace_id)
    .bind(id)
    .bind(MAX_TREE_DEPTH)
    .fetch_all(exec)
    .await
}

/// La página y todos sus descendientes.
pub async fn subtree_ids(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    root: Uuid,
) -> sqlx::Result<Vec<Uuid>> {
    sqlx::query_scalar::<_, Uuid>(
        "WITH RECURSIVE tree (id, depth) AS (
             SELECT id, 0 FROM pages WHERE workspace_id = $1 AND id = $2
             UNION ALL
             SELECT p.id, tree.depth + 1
             FROM pages p
             JOIN tree ON p.workspace_id = $1 AND p.parent_id = tree.id
             WHERE tree.depth < $3
         )
         SELECT id FROM tree",
    )
    .bind(workspace_id)
    .bind(root)
    .bind(MAX_TREE_DEPTH)
    .fetch_all(exec)
    .await
}

pub async fn update_page(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    fields: &PageFields<'_>,
) -> sqlx::Result<Option<PageRow>> {
    sqlx::query_as::<_, PageRow>(concat!(
        "UPDATE pages
         SET parent_id = $3, title = $4, icon = $5, attached_to_type = $6,
             attached_to_id = $7, updated_at = now()
         WHERE workspace_id = $1 AND id = $2
         RETURNING ",
        page_columns!()
    ))
    .bind(workspace_id)
    .bind(id)
    .bind(fields.parent_id)
    .bind(fields.title)
    .bind(fields.icon)
    .bind(fields.attached_to_type)
    .bind(fields.attached_to_id)
    .fetch_optional(exec)
    .await
}

/// Archiva la página y los descendientes que no estaban archivados, todos con
/// la misma marca de tiempo (la de la transacción).
pub async fn archive_subtree(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE pages SET archived_at = now(), updated_at = now()
         WHERE workspace_id = $1 AND id = ANY($2) AND archived_at IS NULL",
    )
    .bind(workspace_id)
    .bind(ids)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

/// Restaura las páginas de `ids` archivadas con la marca `archived_at`. Las que
/// se archivaron antes por separado siguen archivadas.
pub async fn restore_subtree(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
    archived_at: DateTime<Utc>,
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE pages SET archived_at = NULL, updated_at = now()
         WHERE workspace_id = $1 AND id = ANY($2) AND archived_at = $3",
    )
    .bind(workspace_id)
    .bind(ids)
    .bind(archived_at)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

/// Marca la página como modificada (por ejemplo, tras editar sus bloques).
pub async fn touch_page(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE pages SET updated_at = now() WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|_| ())
}

/// Borra la página; la FK en cascada borra subpáginas y bloques.
pub async fn delete_page(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<bool> {
    sqlx::query("DELETE FROM pages WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|result| result.rows_affected() > 0)
}

/// Quita la entidad adjunta a las páginas que apuntan a entidades borradas.
pub async fn clear_attachments_to(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    entity_type: &str,
    ids: &[Uuid],
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE pages SET attached_to_type = NULL, attached_to_id = NULL, updated_at = now()
         WHERE workspace_id = $1 AND attached_to_type = $2 AND attached_to_id = ANY($3)",
    )
    .bind(workspace_id)
    .bind(entity_type)
    .bind(ids)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

/// Título y estado de las páginas de `ids` que existen en el workspace.
pub async fn resolve_pages(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<ResolvedPageRow>> {
    sqlx::query_as::<_, ResolvedPageRow>(
        "SELECT id, title, archived_at IS NOT NULL AS archived
         FROM pages WHERE workspace_id = $1 AND id = ANY($2)",
    )
    .bind(workspace_id)
    .bind(ids)
    .fetch_all(exec)
    .await
}

/// Páginas con entidad adjunta, de todos los workspaces, en lotes por id.
pub async fn attached_pages_after(
    exec: impl PgExecutor<'_>,
    after: Option<Uuid>,
    limit: i64,
) -> sqlx::Result<Vec<AttachmentRow>> {
    sqlx::query_as::<_, AttachmentRow>(
        "SELECT id, workspace_id, attached_to_type, attached_to_id
         FROM pages
         WHERE attached_to_id IS NOT NULL AND ($1::uuid IS NULL OR id > $1)
         ORDER BY id
         LIMIT $2",
    )
    .bind(after)
    .bind(limit)
    .fetch_all(exec)
    .await
}

/// Quita la entidad adjunta de las páginas indicadas.
pub async fn clear_attachments(exec: impl PgExecutor<'_>, ids: &[Uuid]) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE pages SET attached_to_type = NULL, attached_to_id = NULL, updated_at = now()
         WHERE id = ANY($1)",
    )
    .bind(ids)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

// ------------------------------------------------------------------ bloques

pub async fn list_blocks(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page_id: Uuid,
) -> sqlx::Result<Vec<BlockRow>> {
    sqlx::query_as::<_, BlockRow>(
        "SELECT id, parent_block_id, position, type, content, version
         FROM blocks WHERE workspace_id = $1 AND page_id = $2
         ORDER BY position, id",
    )
    .bind(workspace_id)
    .bind(page_id)
    .fetch_all(exec)
    .await
}

pub async fn insert_block(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page_id: Uuid,
    block: &BlockState,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO blocks (id, workspace_id, page_id, parent_block_id, position, type,
                             content, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(block.id)
    .bind(workspace_id)
    .bind(page_id)
    .bind(block.parent_block_id)
    .bind(&block.position)
    .bind(block.block_type.as_str())
    .bind(&block.content)
    .bind(block.version)
    .execute(exec)
    .await
    .map(|_| ())
}

/// Guarda el nuevo estado de un bloque si su versión sigue siendo `expected_version`.
/// Devuelve `false` si otro cambio se adelantó.
pub async fn update_block(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page_id: Uuid,
    block: &BlockState,
    expected_version: i32,
) -> sqlx::Result<bool> {
    sqlx::query(
        "UPDATE blocks
         SET parent_block_id = $4, position = $5, type = $6, content = $7, version = $8,
             updated_at = now()
         WHERE workspace_id = $1 AND page_id = $2 AND id = $3 AND version = $9",
    )
    .bind(workspace_id)
    .bind(page_id)
    .bind(block.id)
    .bind(block.parent_block_id)
    .bind(&block.position)
    .bind(block.block_type.as_str())
    .bind(&block.content)
    .bind(block.version)
    .bind(expected_version)
    .execute(exec)
    .await
    .map(|result| result.rows_affected() == 1)
}

pub async fn delete_blocks(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM blocks WHERE workspace_id = $1 AND page_id = $2 AND id = ANY($3)")
        .bind(workspace_id)
        .bind(page_id)
        .bind(ids)
        .execute(exec)
        .await
        .map(|result| result.rows_affected())
}

/// Convierte una fila en estado de dominio. Un tipo desconocido es un fallo interno.
pub fn block_state(row: BlockRow) -> Option<BlockState> {
    Some(BlockState {
        id: row.id,
        parent_block_id: row.parent_block_id,
        position: row.position,
        block_type: BlockType::parse(&row.block_type)?,
        content: row.content,
        version: row.version,
    })
}

// ------------------------------------------------------------------ enlaces

/// Columnas de `LinkRow`.
macro_rules! link_columns {
    () => {
        "id, workspace_id, source_type, source_id, target_type, target_id, origin, created_at"
    };
}

pub async fn insert_link(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    link: &NewLink<'_>,
) -> sqlx::Result<LinkRow> {
    sqlx::query_as::<_, LinkRow>(concat!(
        "INSERT INTO entity_links (id, workspace_id, source_type, source_id, target_type,
                                   target_id, origin, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ",
        link_columns!()
    ))
    .bind(link.id)
    .bind(workspace_id)
    .bind(link.source_type)
    .bind(link.source_id)
    .bind(link.target_type)
    .bind(link.target_id)
    .bind(link.origin)
    .bind(link.created_by)
    .fetch_one(exec)
    .await
}

pub async fn find_link(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<LinkRow>> {
    sqlx::query_as::<_, LinkRow>(concat!(
        "SELECT ",
        link_columns!(),
        " FROM entity_links WHERE workspace_id = $1 AND id = $2"
    ))
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(exec)
    .await
}

pub async fn delete_link(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<bool> {
    sqlx::query("DELETE FROM entity_links WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|result| result.rows_affected() > 0)
}

/// Enlaces que apuntan a una entidad, por orden de creación.
pub async fn list_backlinks(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    target_type: &str,
    target_id: Uuid,
    page: &PageRequest,
) -> sqlx::Result<Vec<LinkRow>> {
    sqlx::query_as::<_, LinkRow>(concat!(
        "SELECT ",
        link_columns!(),
        " FROM entity_links
         WHERE workspace_id = $1 AND target_type = $2 AND target_id = $3
           AND ($4::timestamptz IS NULL OR (created_at, id) > ($4, $5::uuid))
         ORDER BY created_at, id
         LIMIT $6"
    ))
    .bind(workspace_id)
    .bind(target_type)
    .bind(target_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Deja los enlaces `mention` cuyo origen es la página exactamente iguales a
/// `targets`: borra los que sobran y crea los que faltan. Si ya existe un enlace
/// `manual` para el mismo par, se conserva y no se duplica.
pub async fn sync_mention_links(
    conn: &mut sqlx::PgConnection,
    workspace_id: Uuid,
    source_type: &str,
    source_id: Uuid,
    targets: &[(String, Uuid)],
    created_by: Option<Uuid>,
) -> sqlx::Result<()> {
    let types: Vec<&str> = targets.iter().map(|(kind, _)| kind.as_str()).collect();
    let ids: Vec<Uuid> = targets.iter().map(|(_, id)| *id).collect();
    let new_ids: Vec<Uuid> = targets
        .iter()
        .map(|_| crate::shared::ids::new_id())
        .collect();

    sqlx::query(
        "DELETE FROM entity_links l
         WHERE l.workspace_id = $1 AND l.source_type = $2 AND l.source_id = $3
           AND l.origin = 'mention'
           AND NOT EXISTS (
               SELECT 1 FROM unnest($4::text[], $5::uuid[]) AS wanted (kind, id)
               WHERE wanted.kind = l.target_type AND wanted.id = l.target_id)",
    )
    .bind(workspace_id)
    .bind(source_type)
    .bind(source_id)
    .bind(&types)
    .bind(&ids)
    .execute(&mut *conn)
    .await?;

    sqlx::query(
        "INSERT INTO entity_links (id, workspace_id, source_type, source_id, target_type,
                                   target_id, origin, created_by)
         SELECT wanted.link_id, $1, $2, $3, wanted.kind, wanted.id, 'mention', $7
         FROM unnest($4::uuid[], $5::text[], $6::uuid[]) AS wanted (link_id, kind, id)
         ON CONFLICT ON CONSTRAINT entity_links_pair_unique DO NOTHING",
    )
    .bind(workspace_id)
    .bind(source_type)
    .bind(source_id)
    .bind(&new_ids)
    .bind(&types)
    .bind(&ids)
    .bind(created_by)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Borra los enlaces en los que alguna de las entidades es origen o destino.
pub async fn delete_links_touching(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    entity_type: &str,
    ids: &[Uuid],
) -> sqlx::Result<u64> {
    sqlx::query(
        "DELETE FROM entity_links
         WHERE workspace_id = $1
           AND ((source_type = $2 AND source_id = ANY($3))
                OR (target_type = $2 AND target_id = ANY($3)))",
    )
    .bind(workspace_id)
    .bind(entity_type)
    .bind(ids)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

/// Enlaces de todos los workspaces, en lotes por id (job de limpieza).
pub async fn links_after(
    exec: impl PgExecutor<'_>,
    after: Option<Uuid>,
    limit: i64,
) -> sqlx::Result<Vec<LinkRow>> {
    sqlx::query_as::<_, LinkRow>(concat!(
        "SELECT ",
        link_columns!(),
        " FROM entity_links
         WHERE ($1::uuid IS NULL OR id > $1)
         ORDER BY id
         LIMIT $2"
    ))
    .bind(after)
    .bind(limit)
    .fetch_all(exec)
    .await
}

pub async fn delete_links_by_id(exec: impl PgExecutor<'_>, ids: &[Uuid]) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM entity_links WHERE id = ANY($1)")
        .bind(ids)
        .execute(exec)
        .await
        .map(|result| result.rows_affected())
}

// ------------------------------------------------------------------ búsqueda

/// Búsqueda de texto completo sobre títulos y texto de bloques de páginas no
/// archivadas. Un acierto en el título pesa el doble que uno en un bloque.
///
/// Usa la configuración `pages_search` (`simple` más `unaccent`, ver la
/// migración `pages_search_unaccent`): no distingue acentos ni mayúsculas.
/// La consulta se construye en SQL, nunca concatenando texto del usuario:
/// `websearch_to_tsquery` acepta cualquier entrada sin error y devuelve un
/// `tsquery` válido, cuya forma de texto lleva cada lexema entre comillas
/// simples (con `''` dentro). Añadir `:*` tras cada literal entrecomillado
/// convierte todos los términos en prefijos sin tocar los operadores. Una
/// consulta sin lexemas (solo signos) queda vacía y no encuentra nada.
pub async fn search(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    query: &str,
    limit: i64,
) -> sqlx::Result<Vec<SearchRow>> {
    sqlx::query_as::<_, SearchRow>(
        "WITH typed AS (SELECT websearch_to_tsquery('pages_search', $2) AS query),
         q AS (
             SELECT CASE WHEN numnode(query) = 0 THEN query
                         ELSE regexp_replace(query::text, '''(?:[^'']|'''')*''', '\\&:*', 'g')::tsquery
                    END AS query
             FROM typed
         ),
         title_hits AS (
             SELECT p.id, ts_rank(p.search, q.query) AS rank
             FROM pages p CROSS JOIN q
             WHERE p.workspace_id = $1 AND p.archived_at IS NULL AND p.search @@ q.query
         ),
         block_hits AS (
             SELECT DISTINCT ON (b.page_id)
                    b.page_id, ts_rank(b.search, q.query) AS rank, b.content ->> 'text' AS body
             FROM blocks b
             JOIN pages p ON p.workspace_id = b.workspace_id AND p.id = b.page_id
             CROSS JOIN q
             WHERE b.workspace_id = $1 AND p.archived_at IS NULL AND b.search @@ q.query
             ORDER BY b.page_id, ts_rank(b.search, q.query) DESC
         )
         SELECT p.id, p.parent_id, p.title, p.icon,
                (2 * coalesce(t.rank, 0) + coalesce(bh.rank, 0))::float8 AS rank,
                CASE WHEN bh.body IS NULL THEN NULL
                     -- El texto se escapa como HTML antes de marcar los términos:
                     -- el fragmento es HTML seguro con solo las etiquetas <b>.
                     ELSE ts_headline('pages_search',
                                      replace(replace(replace(replace(bh.body,
                                          '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '\"', '&quot;'),
                                      q.query,
                                      'MaxWords=24, MinWords=8, MaxFragments=1')
                END AS snippet
         FROM pages p
         CROSS JOIN q
         LEFT JOIN title_hits t ON t.id = p.id
         LEFT JOIN block_hits bh ON bh.page_id = p.id
         WHERE p.workspace_id = $1 AND (t.id IS NOT NULL OR bh.page_id IS NOT NULL)
         ORDER BY rank DESC, p.id
         LIMIT $3",
    )
    .bind(workspace_id)
    .bind(query)
    .bind(limit)
    .fetch_all(exec)
    .await
}

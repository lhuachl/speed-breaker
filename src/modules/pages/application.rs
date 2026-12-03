//! Casos de uso del módulo pages y su fachada pública.
//!
//! Además de los casos de uso, aquí vive el puerto [`LinkTarget`]: los enlaces,
//! las menciones y las páginas adjuntas apuntan a entidades de cualquier módulo
//! (páginas, proyectos, tareas, transacciones...). Como no puede haber FK hacia
//! una tabla polimórfica, cada módulo registra un [`LinkTarget`] que sabe si una
//! entidad suya existe en un workspace. El registro [`LinkTargets`] lo construye
//! `bootstrap` y llega a los handlers por `AppState`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::modules::pages::domain::blocks::{
    self, BlockNode, BlockOp, BlockState, BlockType, MentionTarget, Placement,
};
use crate::modules::pages::domain::{
    PAGE_ENTITY_TYPE, creates_cycle, search_limit, validate_entity_type, validate_icon,
    validate_search_query, validate_title,
};
use crate::modules::pages::repository::{
    self as repo, Level, LinkRow, NewLink, PageFields, PageRow, is_unique_violation,
};
use crate::shared::errors::AppError;
use crate::shared::ids::new_id;
use crate::shared::pagination::{Cursor, Page, PageRequest, split_page};

// ------------------------------------------------------------ puerto LinkTarget

/// Futuro en caja, `Send`, para que [`LinkTarget`] sea compatible con `dyn`.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Entidad encontrada por un [`LinkTarget`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct ResolvedTarget {
    /// Nombre legible de la entidad (título de la página, nombre del proyecto...).
    pub title: String,
    /// `true` si la entidad está archivada. Se puede enlazar, pero no aparece en backlinks.
    pub archived: bool,
}

/// Puerto que implementa cada módulo cuyas entidades pueden ser origen o destino
/// de un enlace, de una mención o de una página adjunta.
///
/// La implementación debe buscar **solo dentro de `workspace_id`**: una entidad
/// de otro workspace no existe para este puerto. Recibe la conexión (o la
/// transacción) del caso de uso que pregunta, así ve el mismo estado.
pub trait LinkTarget: Send + Sync + 'static {
    /// Nombre estable del tipo de entidad (`page`, `project`, `task`...).
    /// Debe cumplir `^[a-z][a-z0-9_]{0,39}$`.
    fn entity_type(&self) -> &'static str;

    /// Busca una entidad del workspace. `None` si no existe en ese workspace.
    fn resolve<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        id: Uuid,
    ) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>>;

    /// Busca varias entidades a la vez; devuelve solo las que existen. La
    /// implementación por defecto llama a [`LinkTarget::resolve`] una vez por id;
    /// conviene sobrescribirla con una sola consulta.
    fn resolve_many<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        ids: &'a [Uuid],
    ) -> BoxFuture<'a, Result<HashMap<Uuid, ResolvedTarget>, AppError>> {
        Box::pin(async move {
            let mut found = HashMap::new();
            for &id in ids {
                if let Some(target) = self.resolve(&mut *conn, workspace_id, id).await? {
                    found.insert(id, target);
                }
            }
            Ok(found)
        })
    }
}

/// Registro de [`LinkTarget`] por tipo de entidad.
///
/// `LinkTargets::default()` solo conoce `page`. `bootstrap` añade los tipos de
/// otros módulos con [`LinkTargets::with`]; un tipo no registrado es un error de
/// validación (422).
#[derive(Clone)]
pub struct LinkTargets {
    targets: Arc<BTreeMap<&'static str, Arc<dyn LinkTarget>>>,
}

impl std::fmt::Debug for LinkTargets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LinkTargets")
            .field("types", &self.entity_types())
            .finish()
    }
}

impl Default for LinkTargets {
    fn default() -> Self {
        Self::empty().with(PageLinkTarget)
    }
}

impl LinkTargets {
    /// Registro vacío, sin ningún tipo.
    pub fn empty() -> Self {
        Self {
            targets: Arc::new(BTreeMap::new()),
        }
    }

    /// Añade (o reemplaza) el puerto de un tipo de entidad.
    ///
    /// # Panics
    /// Si el nombre del tipo no cumple `^[a-z][a-z0-9_]{0,39}$`: es un error de
    /// programación que debe fallar al arrancar.
    pub fn with(self, target: impl LinkTarget) -> Self {
        let entity_type = target.entity_type();
        assert!(
            validate_entity_type("entity_type", entity_type).is_ok(),
            "invalid link target type `{entity_type}`"
        );
        let mut targets = (*self.targets).clone();
        targets.insert(entity_type, Arc::new(target));
        Self {
            targets: Arc::new(targets),
        }
    }

    /// Tipos registrados, en orden alfabético.
    pub fn entity_types(&self) -> Vec<&'static str> {
        self.targets.keys().copied().collect()
    }

    /// Puerto de un tipo; `None` si no está registrado.
    pub fn get(&self, entity_type: &str) -> Option<&dyn LinkTarget> {
        self.targets.get(entity_type).map(|target| target.as_ref())
    }

    /// Resuelve una referencia: tipo desconocido es 422 en `field`; entidad que
    /// no existe en el workspace es 404.
    pub async fn resolve(
        &self,
        conn: &mut PgConnection,
        workspace_id: Uuid,
        field: &str,
        reference: &EntityRef,
    ) -> Result<ResolvedTarget, AppError> {
        validate_entity_type(field, &reference.entity_type)?;
        let target = self.get(&reference.entity_type).ok_or_else(|| {
            AppError::invalid_field(
                field,
                &format!(
                    "unknown entity type; expected one of: {}",
                    self.entity_types().join(", ")
                ),
            )
        })?;
        target
            .resolve(conn, workspace_id, reference.id)
            .await?
            .ok_or(AppError::NotFound)
    }

    /// Resuelve muchas referencias de un workspace agrupando por tipo. Los tipos
    /// no registrados se omiten; la respuesta solo contiene las que existen.
    async fn resolve_all(
        &self,
        conn: &mut PgConnection,
        workspace_id: Uuid,
        references: impl IntoIterator<Item = (String, Uuid)>,
    ) -> Result<HashMap<(String, Uuid), ResolvedTarget>, AppError> {
        let mut by_type: BTreeMap<String, BTreeSet<Uuid>> = BTreeMap::new();
        for (kind, id) in references {
            by_type.entry(kind).or_default().insert(id);
        }
        let mut found = HashMap::new();
        for (kind, ids) in by_type {
            let Some(target) = self.get(&kind) else {
                continue;
            };
            let ids: Vec<Uuid> = ids.into_iter().collect();
            for (id, resolved) in target.resolve_many(&mut *conn, workspace_id, &ids).await? {
                found.insert((kind.clone(), id), resolved);
            }
        }
        Ok(found)
    }
}

/// [`LinkTarget`] de las propias páginas (`page`).
#[derive(Debug, Clone, Copy, Default)]
pub struct PageLinkTarget;

impl LinkTarget for PageLinkTarget {
    fn entity_type(&self) -> &'static str {
        PAGE_ENTITY_TYPE
    }

    fn resolve<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        id: Uuid,
    ) -> BoxFuture<'a, Result<Option<ResolvedTarget>, AppError>> {
        Box::pin(async move {
            let mut found = self.resolve_many(conn, workspace_id, &[id]).await?;
            Ok(found.remove(&id))
        })
    }

    fn resolve_many<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        workspace_id: Uuid,
        ids: &'a [Uuid],
    ) -> BoxFuture<'a, Result<HashMap<Uuid, ResolvedTarget>, AppError>> {
        Box::pin(async move {
            let rows = repo::resolve_pages(conn, workspace_id, ids).await?;
            Ok(rows
                .into_iter()
                .map(|row| {
                    (
                        row.id,
                        ResolvedTarget {
                            title: row.title,
                            archived: row.archived,
                        },
                    )
                })
                .collect())
        })
    }
}

// ------------------------------------------------------------------ vistas

/// Referencia a una entidad de cualquier módulo: `{"type": "project", "id": "..."}`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
pub struct EntityRef {
    /// Tipo de entidad registrado, por ejemplo `page`.
    #[serde(rename = "type")]
    pub entity_type: String,
    /// Identificador de la entidad.
    pub id: Uuid,
}

/// Página de un workspace.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PageView {
    /// Identificador de la página.
    pub id: Uuid,
    /// Página padre; `null` en el primer nivel.
    pub parent_id: Option<Uuid>,
    /// Título (puede estar vacío).
    pub title: String,
    /// Icono (emoji o nombre corto).
    pub icon: Option<String>,
    /// Entidad a la que pertenece la página, si la hay.
    pub attached_to: Option<EntityRef>,
    /// Fecha de archivado; `null` si está activa.
    pub archived_at: Option<DateTime<Utc>>,
    /// Usuario que la creó; `null` si la creó una API key.
    pub created_by: Option<Uuid>,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
    /// Última modificación de la página o de sus bloques.
    pub updated_at: DateTime<Utc>,
}

fn page_view(row: PageRow) -> PageView {
    let attached_to = match (row.attached_to_type, row.attached_to_id) {
        (Some(entity_type), Some(id)) => Some(EntityRef { entity_type, id }),
        _ => None,
    };
    PageView {
        id: row.id,
        parent_id: row.parent_id,
        title: row.title,
        icon: row.icon,
        attached_to,
        archived_at: row.archived_at,
        created_by: row.created_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

/// Bloque con sus hijos, en orden.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BlockView {
    /// Identificador del bloque.
    pub id: Uuid,
    /// Bloque padre; `null` en el primer nivel de la página.
    pub parent_block_id: Option<Uuid>,
    /// Tipo de bloque.
    #[serde(rename = "type")]
    pub block_type: BlockType,
    /// Contenido según el tipo.
    #[schema(value_type = Object)]
    pub content: Value,
    /// Clave de orden entre hermanos (índice fraccionario, orden byte a byte).
    pub position: String,
    /// Versión actual; las operaciones `update`, `move` y `delete` deben enviarla.
    pub version: i32,
    /// Hijos ordenados por posición.
    #[schema(no_recursion)]
    pub children: Vec<BlockView>,
}

fn block_view(node: BlockNode) -> BlockView {
    BlockView {
        id: node.block.id,
        parent_block_id: node.block.parent_block_id,
        block_type: node.block.block_type,
        content: node.block.content,
        position: node.block.position,
        version: node.block.version,
        children: node.children.into_iter().map(block_view).collect(),
    }
}

/// Árbol de bloques de una página.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BlockTreeView {
    /// Página a la que pertenecen.
    pub page_id: Uuid,
    /// Bloques de primer nivel, en orden, con sus hijos anidados.
    pub blocks: Vec<BlockView>,
}

fn tree_view(page_id: Uuid, blocks: Vec<BlockState>) -> BlockTreeView {
    BlockTreeView {
        page_id,
        blocks: blocks::build_tree(blocks)
            .into_iter()
            .map(block_view)
            .collect(),
    }
}

/// Enlace dirigido entre dos entidades.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct LinkView {
    /// Identificador del enlace.
    pub id: Uuid,
    /// Entidad de origen.
    pub source: EntityRef,
    /// Entidad de destino.
    pub target: EntityRef,
    /// `manual` (creado con `POST /links`) o `mention` (mantenido por un bloque de mención).
    pub origin: String,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
}

fn link_view(row: LinkRow) -> LinkView {
    LinkView {
        id: row.id,
        source: EntityRef {
            entity_type: row.source_type,
            id: row.source_id,
        },
        target: EntityRef {
            entity_type: row.target_type,
            id: row.target_id,
        },
        origin: row.origin,
        created_at: row.created_at,
    }
}

/// Entidad que enlaza o menciona una página.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BacklinkView {
    /// Identificador del enlace (para `DELETE /links/{id}` si es `manual`).
    pub link_id: Uuid,
    /// Entidad de origen.
    pub source: EntityRef,
    /// Nombre legible del origen.
    pub source_title: String,
    /// `manual` o `mention`.
    pub origin: String,
    /// Fecha de creación del enlace.
    pub created_at: DateTime<Utc>,
}

/// Resultado de búsqueda: una página con su relevancia.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SearchHit {
    /// Página encontrada.
    pub page_id: Uuid,
    /// Página padre.
    pub parent_id: Option<Uuid>,
    /// Título.
    pub title: String,
    /// Icono.
    pub icon: Option<String>,
    /// Relevancia (mayor es mejor). Un acierto en el título pesa el doble.
    pub rank: f64,
    /// Fragmento del bloque más relevante con los términos marcados con `<b>`, si
    /// el acierto está en el texto de un bloque. Es HTML seguro: el texto del
    /// bloque llega escapado (`&`, `<`, `>`, `"`) y las únicas etiquetas son `<b>`.
    pub snippet: Option<String>,
}

/// Resultados de búsqueda ordenados por relevancia.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SearchResults {
    /// Resultados, del más relevante al menos.
    pub data: Vec<SearchHit>,
}

// ---------------------------------------------------------------- entradas

/// Distingue un campo ausente (`None`) de un `null` explícito (`Some(None)`).
fn nullable<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// Datos para crear una página.
#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
pub struct CreatePageInput {
    /// Página padre; ausente o `null` para el primer nivel.
    pub parent_id: Option<Uuid>,
    /// Título, hasta 200 caracteres. Vacío por defecto.
    #[serde(default)]
    pub title: String,
    /// Icono, hasta 32 caracteres.
    pub icon: Option<String>,
    /// Entidad a la que pertenece (por ejemplo `{"type": "project", "id": "..."}`).
    pub attached_to: Option<EntityRef>,
}

/// Cambios de una página. Un campo ausente no cambia; `null` lo vacía.
#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
pub struct UpdatePageInput {
    /// Nuevo título.
    pub title: Option<String>,
    /// Nuevo icono; `null` lo quita.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<String>)]
    pub icon: Option<Option<String>>,
    /// Nuevo padre; `null` la mueve al primer nivel. No puede crear ciclos.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<Uuid>)]
    pub parent_id: Option<Option<Uuid>>,
    /// Nueva entidad adjunta; `null` la quita.
    #[serde(default, deserialize_with = "nullable")]
    #[schema(value_type = Option<EntityRef>)]
    pub attached_to: Option<Option<EntityRef>>,
}

/// Filtros de `GET /pages`.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PageFilters {
    /// Hijas de esta página. Sin él, las páginas de primer nivel.
    pub parent_id: Option<Uuid>,
    /// `true` lista la papelera: páginas archivadas (sin `parent_id`, las raíces
    /// de cada subárbol archivado). `false` por defecto.
    pub archived: Option<bool>,
    /// Tipo de la entidad adjunta. Con `attached_to_id`, filtra a cualquier nivel.
    pub attached_to_type: Option<String>,
    /// Id de la entidad adjunta.
    pub attached_to_id: Option<Uuid>,
}

/// Operación de `PATCH /pages/{id}/blocks`. Sin ancla (`after_block_id` /
/// `before_block_id`), el bloque va al final de sus hermanos.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum BlockOperation {
    /// Crea un bloque.
    Insert {
        /// Id opcional elegido por el cliente (UUID) para referirse al bloque en
        /// operaciones posteriores del mismo lote.
        id: Option<Uuid>,
        /// Padre dentro de la página; ausente o `null` para el primer nivel.
        parent_block_id: Option<Uuid>,
        /// Colocar justo después de este hermano.
        after_block_id: Option<Uuid>,
        /// Colocar justo antes de este hermano.
        before_block_id: Option<Uuid>,
        /// Tipo del bloque.
        #[serde(rename = "type")]
        block_type: BlockType,
        /// Contenido según el tipo; `{}` por defecto.
        #[serde(default = "empty_object")]
        #[schema(value_type = Object)]
        content: Value,
    },
    /// Cambia el contenido y, opcionalmente, el tipo.
    Update {
        /// Bloque afectado.
        id: Uuid,
        /// Versión actual del bloque.
        version: i32,
        /// Nuevo tipo; ausente conserva el actual.
        #[serde(rename = "type", default)]
        block_type: Option<BlockType>,
        /// Contenido completo nuevo según el tipo.
        #[schema(value_type = Object)]
        content: Value,
    },
    /// Cambia el padre y la posición.
    Move {
        /// Bloque afectado.
        id: Uuid,
        /// Versión actual del bloque.
        version: i32,
        /// Nuevo padre; ausente o `null` para el primer nivel.
        parent_block_id: Option<Uuid>,
        /// Colocar justo después de este hermano.
        after_block_id: Option<Uuid>,
        /// Colocar justo antes de este hermano.
        before_block_id: Option<Uuid>,
    },
    /// Borra el bloque y sus descendientes.
    Delete {
        /// Bloque afectado.
        id: Uuid,
        /// Versión actual del bloque.
        version: i32,
    },
}

fn empty_object() -> Value {
    Value::Object(Default::default())
}

fn placement(
    index: usize,
    after: Option<Uuid>,
    before: Option<Uuid>,
) -> Result<Placement, AppError> {
    match (after, before) {
        (None, None) => Ok(Placement::End),
        (Some(after), None) => Ok(Placement::After(after)),
        (None, Some(before)) => Ok(Placement::Before(before)),
        (Some(_), Some(_)) => Err(AppError::Validation {
            details: serde_json::json!({
                "operation": index,
                "reason": "use after_block_id or before_block_id, not both"
            }),
        }),
    }
}

impl BlockOperation {
    fn into_domain(self, index: usize) -> Result<BlockOp, AppError> {
        Ok(match self {
            Self::Insert {
                id,
                parent_block_id,
                after_block_id,
                before_block_id,
                block_type,
                content,
            } => BlockOp::Insert {
                id,
                parent_block_id,
                placement: placement(index, after_block_id, before_block_id)?,
                block_type,
                content,
            },
            Self::Update {
                id,
                version,
                block_type,
                content,
            } => BlockOp::Update {
                id,
                version,
                block_type,
                content,
            },
            Self::Move {
                id,
                version,
                parent_block_id,
                after_block_id,
                before_block_id,
            } => BlockOp::Move {
                id,
                version,
                parent_block_id,
                placement: placement(index, after_block_id, before_block_id)?,
            },
            Self::Delete { id, version } => BlockOp::Delete { id, version },
        })
    }
}

/// Lote atómico de operaciones sobre los bloques de una página.
#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct BlockBatchInput {
    /// Operaciones, que se aplican en orden. Entre 1 y 200.
    pub operations: Vec<BlockOperation>,
}

/// Datos para crear un enlace manual.
#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct CreateLinkInput {
    /// Entidad de origen.
    pub source: EntityRef,
    /// Entidad de destino.
    pub target: EntityRef,
}

// ---------------------------------------------------------------- utilidades

fn archived_conflict() -> AppError {
    AppError::Conflict {
        message: "the page is archived; restore it first".to_owned(),
    }
}

fn unique_conflict(err: sqlx::Error, message: &str) -> AppError {
    if is_unique_violation(&err) {
        AppError::Conflict {
            message: message.to_owned(),
        }
    } else {
        AppError::from(err)
    }
}

fn corrupt_block() -> AppError {
    AppError::internal(std::io::Error::other("unknown block type in database"))
}

async fn load_blocks(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    page_id: Uuid,
) -> Result<Vec<BlockState>, AppError> {
    repo::list_blocks(conn, workspace_id, page_id)
        .await?
        .into_iter()
        .map(|row| repo::block_state(row).ok_or_else(corrupt_block))
        .collect()
}

/// Comprueba que `parent_id` sirva de padre: existe en el workspace (404) y no está archivada (422).
async fn check_parent(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    parent_id: Uuid,
) -> Result<(), AppError> {
    let parent = repo::find_page(conn, workspace_id, parent_id)
        .await?
        .ok_or(AppError::NotFound)?;
    if parent.archived_at.is_some() {
        return Err(AppError::invalid_field(
            "parent_id",
            "the parent page is archived",
        ));
    }
    Ok(())
}

// ------------------------------------------------------------------ páginas

/// Crea una página. El padre y la entidad adjunta deben existir en el workspace.
pub async fn create_page(
    db: &PgPool,
    targets: &LinkTargets,
    workspace_id: Uuid,
    created_by: Option<Uuid>,
    input: CreatePageInput,
) -> Result<PageView, AppError> {
    let title = validate_title(&input.title)?;
    let icon = validate_icon(input.icon.as_deref())?;

    let mut tx = db.begin().await?;
    if let Some(parent_id) = input.parent_id {
        // Mismo cerrojo que archivar o borrar: el padre no puede archivarse ni
        // desaparecer entre la comprobación y la inserción.
        repo::lock_tree(&mut *tx, workspace_id).await?;
        check_parent(&mut tx, workspace_id, parent_id).await?;
    }
    if let Some(reference) = &input.attached_to {
        targets
            .resolve(&mut tx, workspace_id, "attached_to", reference)
            .await?;
    }
    let row = repo::insert_page(
        &mut *tx,
        workspace_id,
        new_id(),
        &PageFields {
            parent_id: input.parent_id,
            title: &title,
            icon: icon.as_deref(),
            attached_to_type: input.attached_to.as_ref().map(|r| r.entity_type.as_str()),
            attached_to_id: input.attached_to.as_ref().map(|r| r.id),
        },
        created_by,
    )
    .await?;
    tx.commit().await?;
    Ok(page_view(row))
}

/// Una página del workspace, archivada o no.
pub async fn get_page(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<PageView, AppError> {
    repo::find_page(db, workspace_id, id)
        .await?
        .map(page_view)
        .ok_or(AppError::NotFound)
}

/// Página de páginas según los filtros. Sin `parent_id` lista el primer nivel.
pub async fn list_pages(
    db: &PgPool,
    workspace_id: Uuid,
    filters: &PageFilters,
    page: &PageRequest,
) -> Result<Page<PageView>, AppError> {
    let attached_type = filters
        .attached_to_type
        .as_deref()
        .map(|raw| validate_entity_type("attached_to_type", raw))
        .transpose()?;
    let attached = match (attached_type.as_deref(), filters.attached_to_id) {
        (Some(kind), Some(id)) => Some((kind, id)),
        (None, None) => None,
        _ => {
            return Err(AppError::invalid_field(
                "attached_to_id",
                "attached_to_type and attached_to_id go together",
            ));
        }
    };
    let level = match (filters.parent_id, attached) {
        (Some(parent), _) => Level::ChildrenOf(parent),
        (None, Some(_)) => Level::Any,
        (None, None) => Level::Roots,
    };
    if let Level::ChildrenOf(parent) = level {
        repo::find_page(db, workspace_id, parent)
            .await?
            .ok_or(AppError::NotFound)?;
    }
    let rows = repo::list_pages(
        db,
        workspace_id,
        level,
        filters.archived.unwrap_or(false),
        attached,
        page,
    )
    .await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    Ok(Page {
        data: rows.into_iter().map(page_view).collect(),
        next_cursor,
    })
}

/// Edita título, icono, padre o entidad adjunta. Una página archivada no se edita
/// (409). Mover bajo un descendiente propio es 422.
pub async fn update_page(
    db: &PgPool,
    targets: &LinkTargets,
    workspace_id: Uuid,
    id: Uuid,
    input: UpdatePageInput,
) -> Result<PageView, AppError> {
    let title = input.title.as_deref().map(validate_title).transpose()?;
    let icon = input
        .icon
        .as_ref()
        .map(|icon| validate_icon(icon.as_deref()))
        .transpose()?;

    let mut tx = db.begin().await?;
    if input.parent_id.is_some() {
        repo::lock_tree(&mut *tx, workspace_id).await?;
    }
    let current = repo::lock_page(&mut *tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if current.archived_at.is_some() {
        return Err(archived_conflict());
    }

    let parent_id = match input.parent_id {
        None => current.parent_id,
        Some(None) => None,
        Some(Some(new_parent)) if Some(new_parent) == current.parent_id => Some(new_parent),
        Some(Some(new_parent)) => {
            if new_parent == id {
                return Err(AppError::invalid_field(
                    "parent_id",
                    "a page cannot be its own parent",
                ));
            }
            check_parent(&mut tx, workspace_id, new_parent).await?;
            let chain = repo::parent_chain(&mut *tx, workspace_id, new_parent).await?;
            if creates_cycle(id, new_parent, &chain) {
                return Err(AppError::invalid_field(
                    "parent_id",
                    "a page cannot be moved under one of its descendants",
                ));
            }
            Some(new_parent)
        }
    };

    let attached_to = match input.attached_to {
        None => current
            .attached_to_type
            .clone()
            .zip(current.attached_to_id)
            .map(|(entity_type, id)| EntityRef { entity_type, id }),
        Some(None) => None,
        Some(Some(reference)) => {
            if reference.entity_type == PAGE_ENTITY_TYPE && reference.id == id {
                return Err(AppError::invalid_field(
                    "attached_to",
                    "a page cannot be attached to itself",
                ));
            }
            targets
                .resolve(&mut tx, workspace_id, "attached_to", &reference)
                .await?;
            Some(reference)
        }
    };

    let title = title.unwrap_or(current.title);
    let icon = icon.unwrap_or(current.icon);
    let row = repo::update_page(
        &mut *tx,
        workspace_id,
        id,
        &PageFields {
            parent_id,
            title: &title,
            icon: icon.as_deref(),
            attached_to_type: attached_to.as_ref().map(|r| r.entity_type.as_str()),
            attached_to_id: attached_to.as_ref().map(|r| r.id),
        },
    )
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(page_view(row))
}

/// Archiva la página y todo su subárbol con la misma marca de tiempo. Idempotente.
pub async fn archive_page(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    let mut tx = db.begin().await?;
    repo::lock_tree(&mut *tx, workspace_id).await?;
    let page = repo::find_page(&mut *tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if page.archived_at.is_none() {
        let subtree = repo::subtree_ids(&mut *tx, workspace_id, id).await?;
        repo::archive_subtree(&mut *tx, workspace_id, &subtree).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Restaura una página archivada y los descendientes que se archivaron con ella.
/// Si su padre sigue archivado, es un conflicto: hay que restaurar antes el padre.
/// Restaurar una página activa no cambia nada.
pub async fn restore_page(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<PageView, AppError> {
    let mut tx = db.begin().await?;
    repo::lock_tree(&mut *tx, workspace_id).await?;
    let page = repo::find_page(&mut *tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let Some(archived_at) = page.archived_at else {
        tx.commit().await?;
        return Ok(page_view(page));
    };
    if let Some(parent_id) = page.parent_id {
        let parent = repo::find_page(&mut *tx, workspace_id, parent_id)
            .await?
            .ok_or(AppError::NotFound)?;
        if parent.archived_at.is_some() {
            return Err(AppError::Conflict {
                message: "the parent page is archived; restore it first".to_owned(),
            });
        }
    }
    let subtree = repo::subtree_ids(&mut *tx, workspace_id, id).await?;
    repo::restore_subtree(&mut *tx, workspace_id, &subtree, archived_at).await?;
    let row = repo::find_page(&mut *tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(page_view(row))
}

/// Borra definitivamente la página, su subárbol y sus bloques. En la misma
/// transacción borra los enlaces que salen o llegan a esas páginas y quita la
/// adjunción de las páginas adjuntas a ellas.
pub async fn delete_page_permanently(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<(), AppError> {
    let mut tx = db.begin().await?;
    repo::lock_tree(&mut *tx, workspace_id).await?;
    let subtree = repo::subtree_ids(&mut *tx, workspace_id, id).await?;
    if subtree.is_empty() {
        return Err(AppError::NotFound);
    }
    repo::delete_links_touching(&mut *tx, workspace_id, PAGE_ENTITY_TYPE, &subtree).await?;
    repo::clear_attachments_to(&mut *tx, workspace_id, PAGE_ENTITY_TYPE, &subtree).await?;
    repo::delete_page(&mut *tx, workspace_id, id).await?;
    tx.commit().await?;
    Ok(())
}

// ------------------------------------------------------------------ bloques

/// Árbol ordenado de bloques de una página.
pub async fn get_blocks(
    db: &PgPool,
    workspace_id: Uuid,
    page_id: Uuid,
) -> Result<BlockTreeView, AppError> {
    let mut conn = db.acquire().await?;
    repo::find_page(&mut *conn, workspace_id, page_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let blocks = load_blocks(&mut conn, workspace_id, page_id).await?;
    Ok(tree_view(page_id, blocks))
}

/// Aplica un lote de operaciones de forma atómica: o se aplican todas o ninguna.
///
/// - La fila de la página se bloquea durante el lote, así dos lotes sobre la
///   misma página se serializan y el segundo ve las versiones del primero:
///   de dos ediciones concurrentes del mismo bloque, una gana y la otra recibe 409.
/// - Las menciones de los bloques nuevos o modificados se validan con el puerto
///   [`LinkTarget`] (tipo desconocido 422, destino inexistente 404) y los enlaces
///   `mention` de la página se sincronizan en la misma transacción.
pub async fn apply_block_operations(
    db: &PgPool,
    targets: &LinkTargets,
    workspace_id: Uuid,
    page_id: Uuid,
    actor: Option<Uuid>,
    input: BlockBatchInput,
) -> Result<BlockTreeView, AppError> {
    let ops = input
        .operations
        .into_iter()
        .enumerate()
        .map(|(index, op)| op.into_domain(index))
        .collect::<Result<Vec<_>, _>>()?;

    let mut tx = db.begin().await?;
    let page = repo::lock_page(&mut *tx, workspace_id, page_id)
        .await?
        .ok_or(AppError::NotFound)?;
    if page.archived_at.is_some() {
        return Err(archived_conflict());
    }
    let current = load_blocks(&mut tx, workspace_id, page_id).await?;
    let outcome = blocks::apply_batch(current, ops, new_id)?;

    let mention_links = mention_links(&mut tx, targets, workspace_id, page_id, &outcome).await?;

    for block in &outcome.inserted {
        repo::insert_block(&mut *tx, workspace_id, page_id, block)
            .await
            .map_err(|err| unique_conflict(err, "a block with this id already exists"))?;
    }
    for block in &outcome.updated {
        let saved =
            repo::update_block(&mut *tx, workspace_id, page_id, block, block.version - 1).await?;
        if !saved {
            return Err(AppError::Conflict {
                message: "a block was modified by someone else; reload the page".to_owned(),
            });
        }
    }
    if !outcome.deleted.is_empty() {
        repo::delete_blocks(&mut *tx, workspace_id, page_id, &outcome.deleted).await?;
    }
    repo::sync_mention_links(
        &mut tx,
        workspace_id,
        PAGE_ENTITY_TYPE,
        page_id,
        &mention_links,
        actor,
    )
    .await?;
    repo::touch_page(&mut *tx, workspace_id, page_id).await?;
    // La unicidad de posiciones es diferida: un choque aparece al confirmar.
    tx.commit()
        .await
        .map_err(|err| unique_conflict(err, "concurrent edit of the same position; retry"))?;

    Ok(tree_view(page_id, outcome.blocks))
}

/// Destinos de los enlaces `mention` que debe tener la página tras el lote.
///
/// Las menciones de bloques nuevos o modificados deben resolverse (si no, el lote
/// falla). Las de bloques que no se tocaron y ya no resuelven se omiten: su
/// destino desapareció y el enlace no debe volver a crearse.
async fn mention_links(
    conn: &mut PgConnection,
    targets: &LinkTargets,
    workspace_id: Uuid,
    page_id: Uuid,
    outcome: &blocks::BatchOutcome,
) -> Result<Vec<(String, Uuid)>, AppError> {
    let mut mentions: BTreeMap<MentionTarget, bool> = BTreeMap::new();
    for block in &outcome.blocks {
        if let Some(target) = blocks::mention_target(block.block_type, &block.content) {
            let touched = outcome.touched.contains(&block.id);
            *mentions.entry(target).or_default() |= touched;
        }
    }
    for (target, touched) in &mentions {
        if *touched && targets.get(&target.entity_type).is_none() {
            return Err(AppError::invalid_field(
                "target_type",
                &format!(
                    "unknown entity type `{}`; expected one of: {}",
                    target.entity_type,
                    targets.entity_types().join(", ")
                ),
            ));
        }
    }
    let resolved = targets
        .resolve_all(
            conn,
            workspace_id,
            mentions
                .keys()
                .map(|target| (target.entity_type.clone(), target.id)),
        )
        .await?;

    let mut links = Vec::new();
    for (target, touched) in mentions {
        let key = (target.entity_type, target.id);
        if !resolved.contains_key(&key) {
            if touched {
                return Err(AppError::NotFound);
            }
            continue;
        }
        // Una página que se menciona a sí misma no genera enlace.
        if key.0 == PAGE_ENTITY_TYPE && key.1 == page_id {
            continue;
        }
        links.push(key);
    }
    Ok(links)
}

// ------------------------------------------------------------------ enlaces

/// Crea un enlace manual entre dos entidades del workspace. Ambas deben existir
/// en él (tipo desconocido 422, entidad inexistente 404); un par repetido es 409.
pub async fn create_link(
    db: &PgPool,
    targets: &LinkTargets,
    workspace_id: Uuid,
    created_by: Option<Uuid>,
    input: CreateLinkInput,
) -> Result<LinkView, AppError> {
    if input.source == input.target {
        return Err(AppError::invalid_field(
            "target",
            "an entity cannot link to itself",
        ));
    }
    let mut tx = db.begin().await?;
    targets
        .resolve(&mut tx, workspace_id, "source", &input.source)
        .await?;
    targets
        .resolve(&mut tx, workspace_id, "target", &input.target)
        .await?;
    let row = repo::insert_link(
        &mut *tx,
        workspace_id,
        &NewLink {
            id: new_id(),
            source_type: &input.source.entity_type,
            source_id: input.source.id,
            target_type: &input.target.entity_type,
            target_id: input.target.id,
            origin: "manual",
            created_by,
        },
    )
    .await
    .map_err(|err| unique_conflict(err, "these entities are already linked"))?;
    tx.commit().await?;
    Ok(link_view(row))
}

/// Borra un enlace manual. Los enlaces `mention` se quitan editando la página (409).
pub async fn delete_link(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    let link = repo::find_link(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if link.origin != "manual" {
        return Err(AppError::Conflict {
            message: "this link comes from a mention; remove the mention block instead".to_owned(),
        });
    }
    repo::delete_link(db, workspace_id, id).await?;
    Ok(())
}

/// Entidades que enlazan o mencionan la página, por orden de creación del enlace.
///
/// Los orígenes se resuelven al leer: los que ya no existen o están archivados
/// no aparecen (el job `pages.cleanup_links` borra los huérfanos). Por eso una
/// página puede traer menos elementos que `limit` y aun así tener `next_cursor`.
pub async fn backlinks(
    db: &PgPool,
    targets: &LinkTargets,
    workspace_id: Uuid,
    page_id: Uuid,
    page: &PageRequest,
) -> Result<Page<BacklinkView>, AppError> {
    let mut conn = db.acquire().await?;
    repo::find_page(&mut *conn, workspace_id, page_id)
        .await?
        .ok_or(AppError::NotFound)?;
    backlinks_to(
        &mut conn,
        targets,
        workspace_id,
        PAGE_ENTITY_TYPE,
        page_id,
        page,
    )
    .await
}

/// Entidades que enlazan o mencionan una entidad de cualquier tipo registrado
/// (por ejemplo, las páginas que mencionan un proyecto). Mismas reglas que
/// [`backlinks`]. Tipo no registrado: 422 en `type`; entidad que no existe en
/// el workspace: 404.
pub async fn entity_backlinks(
    db: &PgPool,
    targets: &LinkTargets,
    workspace_id: Uuid,
    target: &EntityRef,
    page: &PageRequest,
) -> Result<Page<BacklinkView>, AppError> {
    let mut conn = db.acquire().await?;
    targets
        .resolve(&mut conn, workspace_id, "type", target)
        .await?;
    backlinks_to(
        &mut conn,
        targets,
        workspace_id,
        &target.entity_type,
        target.id,
        page,
    )
    .await
}

async fn backlinks_to(
    conn: &mut PgConnection,
    targets: &LinkTargets,
    workspace_id: Uuid,
    target_type: &str,
    target_id: Uuid,
    page: &PageRequest,
) -> Result<Page<BacklinkView>, AppError> {
    let rows = repo::list_backlinks(&mut *conn, workspace_id, target_type, target_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let resolved = targets
        .resolve_all(
            &mut *conn,
            workspace_id,
            rows.iter()
                .map(|row| (row.source_type.clone(), row.source_id)),
        )
        .await?;
    let data = rows
        .into_iter()
        .filter_map(|row| {
            let source = resolved.get(&(row.source_type.clone(), row.source_id))?;
            (!source.archived).then(|| BacklinkView {
                link_id: row.id,
                source_title: source.title.clone(),
                source: EntityRef {
                    entity_type: row.source_type,
                    id: row.source_id,
                },
                origin: row.origin,
                created_at: row.created_at,
            })
        })
        .collect();
    Ok(Page { data, next_cursor })
}

// ------------------------------------------------------------------ búsqueda

/// Búsqueda de texto completo en títulos y bloques de las páginas no archivadas
/// del workspace, ordenada por relevancia.
pub async fn search(
    db: &PgPool,
    workspace_id: Uuid,
    query: &str,
    limit: Option<u32>,
) -> Result<SearchResults, AppError> {
    let query = validate_search_query(query)?;
    let limit = search_limit(limit)?;
    let rows = repo::search(db, workspace_id, &query, i64::from(limit)).await?;
    Ok(SearchResults {
        data: rows
            .into_iter()
            .map(|row| SearchHit {
                page_id: row.id,
                parent_id: row.parent_id,
                title: row.title,
                icon: row.icon,
                rank: row.rank,
                snippet: row.snippet,
            })
            .collect(),
    })
}

// ---------------------------------------------------------- limpieza (job)

/// Filas que procesa cada vuelta de la limpieza.
const CLEANUP_BATCH: i64 = 500;

/// Resultado de una pasada de limpieza.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CleanupReport {
    /// Enlaces borrados porque su origen o su destino ya no existe.
    pub links: u64,
    /// Páginas a las que se quitó la entidad adjunta porque ya no existe.
    pub attachments: u64,
}

/// Borra los enlaces cuyo origen o destino ya no existe y quita las adjunciones
/// a entidades desaparecidas. Los tipos no registrados se conservan: sin su
/// puerto no se puede saber si la entidad existe.
pub async fn cleanup_orphans(
    db: &PgPool,
    targets: &LinkTargets,
) -> Result<CleanupReport, AppError> {
    let mut conn = db.acquire().await?;
    let mut report = CleanupReport::default();

    let mut after = None;
    loop {
        let rows = repo::links_after(&mut *conn, after, CLEANUP_BATCH).await?;
        let Some(last) = rows.last() else { break };
        after = Some(last.id);
        let refs = rows.iter().flat_map(|row| {
            [
                (row.workspace_id, row.source_type.clone(), row.source_id),
                (row.workspace_id, row.target_type.clone(), row.target_id),
            ]
        });
        let alive = alive_references(&mut conn, targets, refs).await?;
        let dead: Vec<Uuid> = rows
            .iter()
            .filter(|row| {
                !alive.contains(&(row.workspace_id, row.source_type.clone(), row.source_id))
                    || !alive.contains(&(row.workspace_id, row.target_type.clone(), row.target_id))
            })
            .map(|row| row.id)
            .collect();
        if !dead.is_empty() {
            report.links += repo::delete_links_by_id(&mut *conn, &dead).await?;
        }
    }

    let mut after = None;
    loop {
        let rows = repo::attached_pages_after(&mut *conn, after, CLEANUP_BATCH).await?;
        let Some(last) = rows.last() else { break };
        after = Some(last.id);
        let refs = rows.iter().map(|row| {
            (
                row.workspace_id,
                row.attached_to_type.clone(),
                row.attached_to_id,
            )
        });
        let alive = alive_references(&mut conn, targets, refs).await?;
        let dead: Vec<Uuid> = rows
            .iter()
            .filter(|row| {
                !alive.contains(&(
                    row.workspace_id,
                    row.attached_to_type.clone(),
                    row.attached_to_id,
                ))
            })
            .map(|row| row.id)
            .collect();
        if !dead.is_empty() {
            report.attachments += repo::clear_attachments(&mut *conn, &dead).await?;
        }
    }
    Ok(report)
}

/// Referencias que siguen existiendo. Las de tipos no registrados cuentan como vivas.
async fn alive_references(
    conn: &mut PgConnection,
    targets: &LinkTargets,
    refs: impl Iterator<Item = (Uuid, String, Uuid)>,
) -> Result<HashSet<(Uuid, String, Uuid)>, AppError> {
    let mut by_workspace: BTreeMap<Uuid, Vec<(String, Uuid)>> = BTreeMap::new();
    let mut alive = HashSet::new();
    for (workspace_id, kind, id) in refs {
        if targets.get(&kind).is_none() {
            tracing::warn!(entity_type = %kind, "link to an unregistered entity type kept");
            alive.insert((workspace_id, kind, id));
        } else {
            by_workspace
                .entry(workspace_id)
                .or_default()
                .push((kind, id));
        }
    }
    for (workspace_id, refs) in by_workspace {
        let resolved = targets.resolve_all(conn, workspace_id, refs).await?;
        alive.extend(
            resolved
                .into_keys()
                .map(|(kind, id)| (workspace_id, kind, id)),
        );
    }
    Ok(alive)
}

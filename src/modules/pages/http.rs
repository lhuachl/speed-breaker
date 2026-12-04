//! Handlers HTTP de pages. Solo interpretan la petición, comprueban el rol,
//! invocan un caso de uso y devuelven la respuesta.
//!
//! Roles: leer exige `viewer`, escribir `editor` y el borrado definitivo `admin`.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{delete, get, post},
};
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use crate::api::extractors::{Actor, ApiJson, ApiPath, ApiQuery, WorkspaceCtx};
use crate::api::state::AppState;
use crate::modules::identity::application::Role;
use crate::modules::pages::application::{
    self as pages, BacklinkView, BlockBatchInput, BlockTreeView, CreateLinkInput, CreatePageInput,
    EntityRef, LinkView, PageFilters, PageView, SearchResults, UpdatePageInput,
};
use crate::shared::errors::AppError;
use crate::shared::pagination::{Page, PageQuery};

#[derive(Debug, Deserialize)]
pub struct IdPath {
    id: Uuid,
}

#[derive(Debug, Default, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct DeleteQuery {
    /// `true` borra definitivamente la página y su subárbol (solo admin). Sin él, archiva.
    pub permanent: Option<bool>,
}

#[derive(Debug, Default, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ArchivedQuery {
    /// `true` lista solo páginas archivadas; `false` (por defecto) solo activas.
    pub archived: Option<bool>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SearchQuery {
    /// Texto a buscar (sintaxis de buscador web: `"frase exacta"`, `-excluir`, `or`).
    /// Sin distinguir acentos ni mayúsculas; cada término busca por prefijo
    /// (`gasto` encuentra `gastos` y `Gastó`) y todos deben aparecer.
    pub q: String,
    /// Número máximo de resultados (1 a 50, 20 por defecto).
    pub limit: Option<u32>,
}

/// Usuario que actúa; `None` para una API key.
fn actor_user(ctx: &WorkspaceCtx) -> Option<Uuid> {
    match ctx.actor {
        Actor::User { user_id, .. } => Some(user_id),
        Actor::ApiKey { .. } => None,
    }
}

// ------------------------------------------------------------------ páginas

/// Lista páginas: el primer nivel, las hijas de `parent_id` o las adjuntas a una
/// entidad. Por defecto excluye las archivadas; `archived=true` lista la papelera.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/pages", tag = "pages",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), PageFilters, PageQuery),
    responses((status = 200, body = Page<PageView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_pages(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(filters): ApiQuery<PageFilters>,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<PageView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = query.parse()?;
    Ok(Json(
        pages::list_pages(&state.db, ctx.workspace_id, &filters, &page).await?,
    ))
}

/// Crea una página, opcionalmente bajo otra y adjunta a una entidad.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/pages", tag = "pages",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = CreatePageInput,
    responses(
        (status = 201, body = PageView), (status = 401), (status = 403),
        (status = 404, description = "Workspace, parent page or attached entity not found"),
        (status = 422)
    )
)]
pub async fn create_page(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<CreatePageInput>,
) -> Result<(StatusCode, Json<PageView>), AppError> {
    ctx.require(Role::Editor)?;
    let page = pages::create_page(
        &state.db,
        &state.link_targets,
        ctx.workspace_id,
        actor_user(&ctx),
        body,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(page)))
}

/// Una página, archivada o no.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/pages/{id}", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier")
    ),
    responses((status = 200, body = PageView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_page(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<PageView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        pages::get_page(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Edita título, icono, padre (sin ciclos) o entidad adjunta. `null` vacía un campo.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/pages/{id}", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier")
    ),
    request_body = UpdatePageInput,
    responses(
        (status = 200, body = PageView), (status = 401), (status = 403), (status = 404),
        (status = 409, description = "The page is archived"),
        (status = 422, description = "Invalid input or the move would create a cycle")
    )
)]
pub async fn update_page(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<UpdatePageInput>,
) -> Result<Json<PageView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        pages::update_page(
            &state.db,
            &state.link_targets,
            ctx.workspace_id,
            path.id,
            body,
        )
        .await?,
    ))
}

/// Archiva la página y su subárbol (editor). Con `?permanent=true` la borra
/// definitivamente con su subárbol, bloques y enlaces (admin).
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/pages/{id}", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier"),
        DeleteQuery
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn delete_page(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiQuery(query): ApiQuery<DeleteQuery>,
) -> Result<StatusCode, AppError> {
    if query.permanent.unwrap_or(false) {
        ctx.require(Role::Admin)?;
        pages::delete_page_permanently(&state.db, ctx.workspace_id, path.id).await?;
    } else {
        ctx.require(Role::Editor)?;
        pages::archive_page(&state.db, ctx.workspace_id, path.id).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Restaura una página archivada y el subárbol que se archivó con ella.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/pages/{id}/restore", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier")
    ),
    responses(
        (status = 200, body = PageView), (status = 401), (status = 403), (status = 404), (status = 422),
        (status = 409, description = "The parent page is still archived")
    )
)]
pub async fn restore_page(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<PageView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        pages::restore_page(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Hijas directas de una página.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/pages/{id}/children", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier"),
        ArchivedQuery, PageQuery
    ),
    responses((status = 200, body = Page<PageView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_children(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiQuery(archived): ApiQuery<ArchivedQuery>,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<PageView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = query.parse()?;
    let filters = PageFilters {
        parent_id: Some(path.id),
        archived: archived.archived,
        ..PageFilters::default()
    };
    Ok(Json(
        pages::list_pages(&state.db, ctx.workspace_id, &filters, &page).await?,
    ))
}

// ------------------------------------------------------------------ bloques

/// Árbol ordenado de bloques de una página.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/pages/{id}/blocks", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier")
    ),
    responses((status = 200, body = BlockTreeView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_blocks(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<BlockTreeView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        pages::get_blocks(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Aplica un lote atómico de operaciones (`insert`, `update`, `move`, `delete`).
/// Si una operación falla, no se aplica ninguna. Devuelve el árbol resultante.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/pages/{id}/blocks", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier")
    ),
    request_body = BlockBatchInput,
    responses(
        (status = 200, body = BlockTreeView), (status = 401), (status = 403),
        (status = 404, description = "Page or mentioned entity not found"),
        (status = 409, description = "Stale block version, missing block or archived page"),
        (status = 422, description = "Invalid operation; details carry its index")
    )
)]
pub async fn patch_blocks(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<BlockBatchInput>,
) -> Result<Json<BlockTreeView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        pages::apply_block_operations(
            &state.db,
            &state.link_targets,
            ctx.workspace_id,
            path.id,
            actor_user(&ctx),
            body,
        )
        .await?,
    ))
}

/// Entidades que enlazan o mencionan la página.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/pages/{id}/backlinks", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Page identifier"),
        PageQuery
    ),
    responses((status = 200, body = Page<BacklinkView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_backlinks(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<BacklinkView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = query.parse()?;
    Ok(Json(
        pages::backlinks(
            &state.db,
            &state.link_targets,
            ctx.workspace_id,
            path.id,
            &page,
        )
        .await?,
    ))
}

/// Entidad cuyos backlinks se piden, más la paginación.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct EntityBacklinksQuery {
    /// Tipo de entidad registrado: `page`, `project`, `task`,
    /// `finance_transaction`, `finance_account`.
    #[serde(rename = "type")]
    #[param(rename = "type")]
    pub entity_type: String,
    /// Identificador de la entidad.
    pub id: Uuid,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor` por la página anterior.
    pub cursor: Option<String>,
}

/// Entidades que enlazan o mencionan una entidad de cualquier tipo registrado:
/// por ejemplo, las páginas que mencionan un proyecto. Oculta los orígenes
/// archivados o que ya no existen.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/backlinks", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        EntityBacklinksQuery
    ),
    responses(
        (status = 200, body = Page<BacklinkView>), (status = 401),
        (status = 404, description = "The entity does not exist in this workspace"),
        (status = 422, description = "Unknown entity type or invalid pagination")
    )
)]
pub async fn list_entity_backlinks(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<EntityBacklinksQuery>,
) -> Result<Json<Page<BacklinkView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = PageQuery {
        limit: query.limit,
        cursor: query.cursor,
    }
    .parse()?;
    let target = EntityRef {
        entity_type: query.entity_type,
        id: query.id,
    };
    Ok(Json(
        pages::entity_backlinks(
            &state.db,
            &state.link_targets,
            ctx.workspace_id,
            &target,
            &page,
        )
        .await?,
    ))
}

// ------------------------------------------------------------------ enlaces

/// Crea un enlace manual entre dos entidades del workspace.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/links", tag = "pages",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = CreateLinkInput,
    responses(
        (status = 201, body = LinkView), (status = 401), (status = 403),
        (status = 404, description = "Source or target not found in this workspace"),
        (status = 409, description = "The entities are already linked"),
        (status = 422, description = "Unknown entity type or self link")
    )
)]
pub async fn create_link(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<CreateLinkInput>,
) -> Result<(StatusCode, Json<LinkView>), AppError> {
    ctx.require(Role::Editor)?;
    let link = pages::create_link(
        &state.db,
        &state.link_targets,
        ctx.workspace_id,
        actor_user(&ctx),
        body,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(link)))
}

/// Borra un enlace manual. Los de origen `mention` se quitan editando la página.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/links/{id}", tag = "pages",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Link identifier")
    ),
    responses(
        (status = 204), (status = 401), (status = 403), (status = 404), (status = 422),
        (status = 409, description = "The link is maintained by a mention block")
    )
)]
pub async fn delete_link(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Editor)?;
    pages::delete_link(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ------------------------------------------------------------------ búsqueda

/// Búsqueda de texto completo en títulos y bloques de las páginas no archivadas.
///
/// No distingue acentos ni mayúsculas (`credito` encuentra `Crédito` y al
/// revés) y cada término busca por prefijo (`gasto` encuentra `gastos`, `cred`
/// encuentra `crédito`). Los términos se combinan con AND; se admiten
/// `"frase exacta"`, `-excluir` y `or`. Cualquier otro signo se ignora: una
/// consulta sin palabras devuelve una lista vacía. El fragmento conserva el
/// texto original, con acentos, y marca los términos con `<b>`.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/search", tag = "pages",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), SearchQuery),
    responses((status = 200, body = SearchResults), (status = 401), (status = 404), (status = 422))
)]
pub async fn search(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<SearchQuery>,
) -> Result<Json<SearchResults>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        pages::search(&state.db, ctx.workspace_id, &query.q, query.limit).await?,
    ))
}

// ---------------------------------------------------------------- rutas

pub fn routes() -> Router<AppState> {
    let base = "/api/v1/workspaces/{workspace_id}";
    Router::new()
        .route(&format!("{base}/pages"), get(list_pages).post(create_page))
        .route(
            &format!("{base}/pages/{{id}}"),
            get(get_page).patch(update_page).delete(delete_page),
        )
        .route(&format!("{base}/pages/{{id}}/restore"), post(restore_page))
        .route(&format!("{base}/pages/{{id}}/children"), get(list_children))
        .route(
            &format!("{base}/pages/{{id}}/blocks"),
            get(get_blocks).patch(patch_blocks),
        )
        .route(
            &format!("{base}/pages/{{id}}/backlinks"),
            get(list_backlinks),
        )
        .route(&format!("{base}/backlinks"), get(list_entity_backlinks))
        .route(&format!("{base}/links"), post(create_link))
        .route(&format!("{base}/links/{{id}}"), delete(delete_link))
        .route(&format!("{base}/search"), get(search))
}

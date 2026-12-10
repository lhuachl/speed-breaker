//! Handlers HTTP de Finance. Solo interpretan la petición, exigen el rol mínimo
//! (lectura: viewer; escritura: editor), invocan un caso de uso y devuelven la
//! respuesta. Las operaciones que crean movimientos aceptan `Idempotency-Key`.

use axum::{
    Json, Router,
    body::Bytes,
    extract::State,
    http::StatusCode,
    response::Response,
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use crate::api::extractors::{ApiJson, ApiPath, ApiQuery, WorkspaceCtx};
use crate::api::state::AppState;
use crate::infrastructure::idempotency::IdempotencyKey;
use crate::modules::finance::application::{
    self as finance, AccountChanges, AccountView, BudgetChanges, BudgetStatusView, BudgetView,
    CashflowMonthlyView, CashflowView, CategoryChanges, CategoryKind, CategoryView, CurrencyView,
    ExchangeRateView, NetWorthView, NewAccount, NewBudget, NewCategory, NewCurrency, NewExchange,
    NewExchangeRate, NewTransaction, NewTransfer, ReverseTransaction, TransactionChanges,
    TransactionKind, TransactionListFilter, TransactionStatus, TransactionView,
};
use crate::modules::identity::application::Role;
use crate::shared::errors::AppError;
use crate::shared::pagination::{Page, PageQuery, PageRequest};
use crate::shared::time::{DateOrInstant, YearMonth};

const BASE: &str = "/api/v1/workspaces/{workspace_id}/finance";

// ---------------------------------------------------------------- consultas

#[derive(Debug, Deserialize)]
pub(crate) struct IdPath {
    id: Uuid,
}

fn page(limit: Option<u32>, cursor: Option<String>) -> Result<PageRequest, AppError> {
    PageQuery { limit, cursor }.parse()
}

/// Filtros de `GET /exchange-rates`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct RateListQuery {
    /// Solo esta divisa base.
    pub base: Option<String>,
    /// Solo esta divisa cotizada.
    pub quote: Option<String>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor`.
    pub cursor: Option<String>,
}

/// Filtros de `GET /accounts`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AccountListQuery {
    /// Incluir cuentas archivadas (por defecto, no).
    pub include_archived: Option<bool>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor`.
    pub cursor: Option<String>,
}

/// Filtros de `GET /categories`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CategoryListQuery {
    /// Solo categorías de este tipo.
    #[param(value_type = Option<String>, example = "expense")]
    pub kind: Option<CategoryKind>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor`.
    pub cursor: Option<String>,
}

/// Filtros de `GET /transactions`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TransactionListQuery {
    /// Solo transacciones con asientos en esta cuenta.
    pub account_id: Option<Uuid>,
    /// Solo esta categoría.
    pub category_id: Option<Uuid>,
    /// Solo este tipo (`income`, `expense`, `transfer`, `exchange`, `reversal`, `opening`).
    #[param(value_type = Option<String>)]
    pub kind: Option<TransactionKind>,
    /// Solo este estado (`posted` o `reversed`).
    #[param(value_type = Option<String>)]
    pub status: Option<TransactionStatus>,
    /// `occurred_at >= from` (RFC 3339).
    pub from: Option<DateTime<Utc>>,
    /// `occurred_at < to` (RFC 3339).
    pub to: Option<DateTime<Utc>>,
    /// `-occurred_at` (por defecto) u `occurred_at`.
    pub sort: Option<String>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor`.
    pub cursor: Option<String>,
}

/// Filtros de `GET /budgets`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct BudgetListQuery {
    /// Solo presupuestos de esta categoría.
    pub category_id: Option<Uuid>,
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor`.
    pub cursor: Option<String>,
}

/// Parámetros de `GET /budgets/{id}/status`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct BudgetStatusQuery {
    /// Instante dentro del periodo a evaluar (por defecto, ahora). El periodo
    /// se corta en días locales de la zona horaria del workspace.
    pub at: Option<DateTime<Utc>>,
}

/// Parámetros de `GET /cashflow`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CashflowQuery {
    /// Inicio del rango, incluido: un instante RFC 3339 o un día `YYYY-MM-DD`
    /// (desde su medianoche en la zona horaria del workspace).
    #[param(value_type = Option<String>, example = "2026-01-01")]
    pub from: Option<DateOrInstant>,
    /// Fin del rango: un instante RFC 3339 (excluido) o un día `YYYY-MM-DD`
    /// (incluido entero, en la zona horaria del workspace).
    #[param(value_type = Option<String>, example = "2026-01-31")]
    pub to: Option<DateOrInstant>,
}

/// Parámetros de `GET /cashflow/monthly`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CashflowMonthlyQuery {
    /// Primer mes (`YYYY-MM`, en la zona horaria del workspace).
    #[param(value_type = String, example = "2026-01")]
    pub from: YearMonth,
    /// Último mes, incluido. El rango es de 24 meses como máximo.
    #[param(value_type = String, example = "2026-12")]
    pub to: YearMonth,
}

/// Parámetros de `GET /net-worth`.
#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct NetWorthQuery {
    /// Instante del cálculo (por defecto, ahora).
    pub at: Option<DateTime<Utc>>,
    /// Divisa a la que convertir con tipos registrados.
    pub target: Option<String>,
}

// ----------------------------------------------------------------- divisas

/// Divisas visibles: catálogo global y divisas propias del workspace.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/currencies", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), PageQuery),
    responses((status = 200, body = Page<CurrencyView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_currencies(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<PageQuery>,
) -> Result<Json<Page<CurrencyView>>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::list_currencies(&state.db, ctx.workspace_id, &query.parse()?).await?,
    ))
}

/// Crea una divisa propia del workspace (`custom`, `time` o `crypto`).
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/currencies", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = NewCurrency,
    responses(
        (status = 201, body = CurrencyView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "Code already used globally or in the workspace"),
        (status = 422)
    )
)]
pub async fn create_currency(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<NewCurrency>,
) -> Result<(StatusCode, Json<CurrencyView>), AppError> {
    ctx.require(Role::Editor)?;
    let view = finance::create_currency(&state.db, ctx.workspace_id, &body).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

// --------------------------------------------------------- tipos de cambio

/// Tipos de cambio registrados en el workspace.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/exchange-rates", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), RateListQuery),
    responses((status = 200, body = Page<ExchangeRateView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_exchange_rates(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<RateListQuery>,
) -> Result<Json<Page<ExchangeRateView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = page(query.limit, query.cursor)?;
    Ok(Json(
        finance::list_exchange_rates(
            &state.db,
            ctx.workspace_id,
            query.base.as_deref(),
            query.quote.as_deref(),
            &page,
        )
        .await?,
    ))
}

/// Registra un tipo de cambio explícito: 1 `base` = `rate` `quote` desde `valid_at`.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/exchange-rates", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = NewExchangeRate,
    responses(
        (status = 201, body = ExchangeRateView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "A rate for this pair and instant already exists"),
        (status = 422)
    )
)]
pub async fn create_exchange_rate(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<NewExchangeRate>,
) -> Result<(StatusCode, Json<ExchangeRateView>), AppError> {
    ctx.require(Role::Editor)?;
    let view = finance::create_exchange_rate(&state.db, ctx.workspace_id, &body).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

// ----------------------------------------------------------------- cuentas

/// Cuentas del workspace con su saldo en la divisa de cada una.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/accounts", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), AccountListQuery),
    responses((status = 200, body = Page<AccountView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_accounts(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<AccountListQuery>,
) -> Result<Json<Page<AccountView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = page(query.limit, query.cursor)?;
    Ok(Json(
        finance::list_accounts(
            &state.db,
            ctx.workspace_id,
            query.include_archived.unwrap_or(false),
            &page,
        )
        .await?,
    ))
}

/// Crea una cuenta y, opcionalmente, su saldo inicial (transacción `opening`).
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/accounts", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("Idempotency-Key" = Option<String>, Header, description = "Makes retries safe (ADR 0009)")
    ),
    request_body = NewAccount,
    responses(
        (status = 201, body = AccountView),
        (status = 401), (status = 403), (status = 404),
        (status = 422, description = "Invalid input or IDEMPOTENCY_KEY_REUSED")
    )
)]
pub async fn create_account(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    key: Option<IdempotencyKey>,
    ApiJson(body): ApiJson<NewAccount>,
) -> Result<Response, AppError> {
    ctx.require(Role::Editor)?;
    let result = finance::create_account(&state.db, ctx.workspace_id, key.as_ref(), &body).await?;
    Ok(result.into_response_with(StatusCode::CREATED))
}

/// Una cuenta con su saldo.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/accounts/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Account identifier")
    ),
    responses((status = 200, body = AccountView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_account(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<AccountView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::get_account(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Renombra, archiva o desarchiva una cuenta.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/finance/accounts/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Account identifier")
    ),
    request_body = AccountChanges,
    responses((status = 200, body = AccountView), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn update_account(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<AccountChanges>,
) -> Result<Json<AccountView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        finance::update_account(&state.db, ctx.workspace_id, path.id, &body).await?,
    ))
}

/// Borra una cuenta sin movimientos. Con movimientos responde 409: archívala.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/finance/accounts/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Account identifier")
    ),
    responses(
        (status = 204), (status = 401), (status = 403), (status = 404), (status = 422),
        (status = 409, description = "The account has movements; archive it instead")
    )
)]
pub async fn delete_account(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Editor)?;
    finance::delete_account(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// -------------------------------------------------------------- categorías

/// Categorías de ingresos y gastos.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/categories", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), CategoryListQuery),
    responses((status = 200, body = Page<CategoryView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_categories(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<CategoryListQuery>,
) -> Result<Json<Page<CategoryView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = page(query.limit, query.cursor)?;
    Ok(Json(
        finance::list_categories(&state.db, ctx.workspace_id, query.kind, &page).await?,
    ))
}

/// Crea una categoría.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/categories", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = NewCategory,
    responses(
        (status = 201, body = CategoryView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "Name already used for this kind"),
        (status = 422)
    )
)]
pub async fn create_category(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<NewCategory>,
) -> Result<(StatusCode, Json<CategoryView>), AppError> {
    ctx.require(Role::Editor)?;
    let view = finance::create_category(&state.db, ctx.workspace_id, &body).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

/// Una categoría.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/categories/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Category identifier")
    ),
    responses((status = 200, body = CategoryView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_category(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<CategoryView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::get_category(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Renombra una categoría.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/finance/categories/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Category identifier")
    ),
    request_body = CategoryChanges,
    responses((status = 200, body = CategoryView), (status = 401), (status = 403), (status = 404), (status = 409), (status = 422))
)]
pub async fn rename_category(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<CategoryChanges>,
) -> Result<Json<CategoryView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        finance::rename_category(&state.db, ctx.workspace_id, path.id, &body).await?,
    ))
}

/// Borra una categoría: sus transacciones quedan sin categoría y sus presupuestos se borran.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/finance/categories/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Category identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn delete_category(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Editor)?;
    finance::delete_category(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ----------------------------------------------------------- transacciones

/// Transacciones con filtros y paginación por cursor.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/transactions", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), TransactionListQuery),
    responses((status = 200, body = Page<TransactionView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_transactions(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<TransactionListQuery>,
) -> Result<Json<Page<TransactionView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let ascending = match query.sort.as_deref() {
        None | Some("-occurred_at") => false,
        Some("occurred_at") => true,
        Some(_) => {
            return Err(AppError::invalid_field(
                "sort",
                "must be occurred_at or -occurred_at",
            ));
        }
    };
    let page = page(query.limit, query.cursor)?;
    let filter = TransactionListFilter {
        account_id: query.account_id,
        category_id: query.category_id,
        kind: query.kind,
        status: query.status,
        from: query.from,
        to: query.to,
        ascending,
    };
    Ok(Json(
        finance::list_transactions(&state.db, ctx.workspace_id, &filter, &page).await?,
    ))
}

/// Registra un ingreso o un gasto.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/transactions", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("Idempotency-Key" = Option<String>, Header, description = "Makes retries safe (ADR 0009)")
    ),
    request_body = NewTransaction,
    responses(
        (status = 201, body = TransactionView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "The account is archived"),
        (status = 422, description = "Invalid input or IDEMPOTENCY_KEY_REUSED")
    )
)]
pub async fn create_transaction(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    key: Option<IdempotencyKey>,
    ApiJson(body): ApiJson<NewTransaction>,
) -> Result<Response, AppError> {
    ctx.require(Role::Editor)?;
    let result =
        finance::record_transaction(&state.db, ctx.workspace_id, key.as_ref(), &body).await?;
    Ok(result.into_response_with(StatusCode::CREATED))
}

/// Una transacción con sus asientos.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/transactions/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Transaction identifier")
    ),
    responses((status = 200, body = TransactionView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_transaction(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<TransactionView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::get_transaction(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Cambia metadatos (descripción, nota, categoría, etiquetas). Los importes se
/// corrigen con una reversión.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/finance/transactions/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Transaction identifier")
    ),
    request_body = TransactionChanges,
    responses((status = 200, body = TransactionView), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn update_transaction(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<TransactionChanges>,
) -> Result<Json<TransactionView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        finance::update_transaction(&state.db, ctx.workspace_id, path.id, &body).await?,
    ))
}

/// Revierte una transacción con su transacción espejo. Solo una vez.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/transactions/{id}/reverse", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Transaction to reverse"),
        ("Idempotency-Key" = Option<String>, Header, description = "Makes retries safe (ADR 0009)")
    ),
    request_body(content = Option<ReverseTransaction>, description = "Optional; may be omitted"),
    responses(
        (status = 201, description = "The reversal transaction", body = TransactionView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "Already reversed, or it is a reversal itself"),
        (status = 422)
    )
)]
pub async fn reverse_transaction(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    key: Option<IdempotencyKey>,
    body: Bytes,
) -> Result<Response, AppError> {
    ctx.require(Role::Editor)?;
    // El cuerpo es opcional: vacío equivale a `{}`.
    let input: ReverseTransaction = if body.iter().all(u8::is_ascii_whitespace) {
        ReverseTransaction::default()
    } else {
        serde_json::from_slice(&body)
            .map_err(|err| AppError::invalid_field("body", &err.to_string()))?
    };
    let result =
        finance::reverse_transaction(&state.db, ctx.workspace_id, key.as_ref(), path.id, &input)
            .await?;
    Ok(result.into_response_with(StatusCode::CREATED))
}

/// Transferencia entre dos cuentas de la misma divisa. No es ingreso ni gasto.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/transfers", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("Idempotency-Key" = Option<String>, Header, description = "Makes retries safe (ADR 0009)")
    ),
    request_body = NewTransfer,
    responses(
        (status = 201, body = TransactionView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "An account is archived"),
        (status = 422, description = "Invalid input, different currencies or IDEMPOTENCY_KEY_REUSED")
    )
)]
pub async fn create_transfer(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    key: Option<IdempotencyKey>,
    ApiJson(body): ApiJson<NewTransfer>,
) -> Result<Response, AppError> {
    ctx.require(Role::Editor)?;
    let result = finance::record_transfer(&state.db, ctx.workspace_id, key.as_ref(), &body).await?;
    Ok(result.into_response_with(StatusCode::CREATED))
}

/// Cambio de divisa entre dos cuentas, con su `fx_rate`.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/exchanges", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("Idempotency-Key" = Option<String>, Header, description = "Makes retries safe (ADR 0009)")
    ),
    request_body = NewExchange,
    responses(
        (status = 201, body = TransactionView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "An account is archived"),
        (status = 422, description = "Invalid input, same currency or IDEMPOTENCY_KEY_REUSED")
    )
)]
pub async fn create_exchange(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    key: Option<IdempotencyKey>,
    ApiJson(body): ApiJson<NewExchange>,
) -> Result<Response, AppError> {
    ctx.require(Role::Editor)?;
    let result = finance::record_exchange(&state.db, ctx.workspace_id, key.as_ref(), &body).await?;
    Ok(result.into_response_with(StatusCode::CREATED))
}

// ------------------------------------------------------------- presupuestos

/// Presupuestos del workspace.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/budgets", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), BudgetListQuery),
    responses((status = 200, body = Page<BudgetView>), (status = 401), (status = 404), (status = 422))
)]
pub async fn list_budgets(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<BudgetListQuery>,
) -> Result<Json<Page<BudgetView>>, AppError> {
    ctx.require(Role::Viewer)?;
    let page = page(query.limit, query.cursor)?;
    Ok(Json(
        finance::list_budgets(&state.db, ctx.workspace_id, query.category_id, &page).await?,
    ))
}

/// Crea un presupuesto para una categoría de gastos.
#[utoipa::path(
    post, path = "/api/v1/workspaces/{workspace_id}/finance/budgets", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier")),
    request_body = NewBudget,
    responses(
        (status = 201, body = BudgetView),
        (status = 401), (status = 403), (status = 404),
        (status = 409, description = "A budget for this category, period and currency exists"),
        (status = 422)
    )
)]
pub async fn create_budget(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiJson(body): ApiJson<NewBudget>,
) -> Result<(StatusCode, Json<BudgetView>), AppError> {
    ctx.require(Role::Editor)?;
    let view = finance::create_budget(&state.db, ctx.workspace_id, &body).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

/// Un presupuesto.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/budgets/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Budget identifier")
    ),
    responses((status = 200, body = BudgetView), (status = 401), (status = 404), (status = 422))
)]
pub async fn get_budget(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<Json<BudgetView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::get_budget(&state.db, ctx.workspace_id, path.id).await?,
    ))
}

/// Cambia el importe de un presupuesto.
#[utoipa::path(
    patch, path = "/api/v1/workspaces/{workspace_id}/finance/budgets/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Budget identifier")
    ),
    request_body = BudgetChanges,
    responses((status = 200, body = BudgetView), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn update_budget(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiJson(body): ApiJson<BudgetChanges>,
) -> Result<Json<BudgetView>, AppError> {
    ctx.require(Role::Editor)?;
    Ok(Json(
        finance::update_budget(&state.db, ctx.workspace_id, path.id, &body).await?,
    ))
}

/// Borra un presupuesto.
#[utoipa::path(
    delete, path = "/api/v1/workspaces/{workspace_id}/finance/budgets/{id}", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Budget identifier")
    ),
    responses((status = 204), (status = 401), (status = 403), (status = 404), (status = 422))
)]
pub async fn delete_budget(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
) -> Result<StatusCode, AppError> {
    ctx.require(Role::Editor)?;
    finance::delete_budget(&state.db, ctx.workspace_id, path.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Gasto real frente al presupuesto en el periodo que contiene `at`.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/budgets/{id}/status", tag = "finance",
    security(("bearer" = [])),
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace identifier"),
        ("id" = Uuid, Path, description = "Budget identifier"),
        BudgetStatusQuery
    ),
    responses((status = 200, body = BudgetStatusView), (status = 401), (status = 404), (status = 422))
)]
pub async fn budget_status(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiPath(path): ApiPath<IdPath>,
    ApiQuery(query): ApiQuery<BudgetStatusQuery>,
) -> Result<Json<BudgetStatusView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::budget_status(&state.db, ctx.workspace_id, path.id, query.at).await?,
    ))
}

// ----------------------------------------------------------------- informes

/// Ingresos y gastos por divisa en un rango. Sin transferencias ni cambios. Los
/// límites dados como días se interpretan en la zona horaria del workspace,
/// que se devuelve en `timezone`.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/cashflow", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), CashflowQuery),
    responses((status = 200, body = CashflowView), (status = 401), (status = 404), (status = 422))
)]
pub async fn cashflow(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<CashflowQuery>,
) -> Result<Json<CashflowView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::cashflow(&state.db, ctx.workspace_id, query.from, query.to).await?,
    ))
}

/// Ingresos, gastos y neto por divisa y mes local, de `from` a `to` incluidos.
/// Devuelve todos los meses del rango y los totales de la serie.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/cashflow/monthly", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), CashflowMonthlyQuery),
    responses((status = 200, body = CashflowMonthlyView), (status = 401), (status = 404), (status = 422))
)]
pub async fn cashflow_monthly(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<CashflowMonthlyQuery>,
) -> Result<Json<CashflowMonthlyView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::cashflow_monthly(&state.db, ctx.workspace_id, query.from, query.to).await?,
    ))
}

/// Patrimonio por divisa y, con `target`, convertido con tipos registrados.
#[utoipa::path(
    get, path = "/api/v1/workspaces/{workspace_id}/finance/net-worth", tag = "finance",
    security(("bearer" = [])),
    params(("workspace_id" = Uuid, Path, description = "Workspace identifier"), NetWorthQuery),
    responses((status = 200, body = NetWorthView), (status = 401), (status = 404), (status = 422))
)]
pub async fn net_worth(
    State(state): State<AppState>,
    ctx: WorkspaceCtx,
    ApiQuery(query): ApiQuery<NetWorthQuery>,
) -> Result<Json<NetWorthView>, AppError> {
    ctx.require(Role::Viewer)?;
    Ok(Json(
        finance::net_worth(
            &state.db,
            ctx.workspace_id,
            query.at,
            query.target.as_deref(),
        )
        .await?,
    ))
}

// -------------------------------------------------------------------- rutas

/// Rutas de Finance bajo `/api/v1/workspaces/{workspace_id}/finance`.
pub fn routes() -> Router<AppState> {
    let at = |suffix: &str| format!("{BASE}{suffix}");
    Router::new()
        .route(
            &at("/currencies"),
            get(list_currencies).post(create_currency),
        )
        .route(
            &at("/exchange-rates"),
            get(list_exchange_rates).post(create_exchange_rate),
        )
        .route(&at("/accounts"), get(list_accounts).post(create_account))
        .route(
            &at("/accounts/{id}"),
            get(get_account)
                .patch(update_account)
                .delete(delete_account),
        )
        .route(
            &at("/categories"),
            get(list_categories).post(create_category),
        )
        .route(
            &at("/categories/{id}"),
            get(get_category)
                .patch(rename_category)
                .delete(delete_category),
        )
        .route(
            &at("/transactions"),
            get(list_transactions).post(create_transaction),
        )
        .route(
            &at("/transactions/{id}"),
            get(get_transaction).patch(update_transaction),
        )
        .route(&at("/transactions/{id}/reverse"), post(reverse_transaction))
        .route(&at("/transfers"), post(create_transfer))
        .route(&at("/exchanges"), post(create_exchange))
        .route(&at("/budgets"), get(list_budgets).post(create_budget))
        .route(
            &at("/budgets/{id}"),
            get(get_budget).patch(update_budget).delete(delete_budget),
        )
        .route(&at("/budgets/{id}/status"), get(budget_status))
        .route(&at("/cashflow"), get(cashflow))
        .route(&at("/cashflow/monthly"), get(cashflow_monthly))
        .route(&at("/net-worth"), get(net_worth))
}

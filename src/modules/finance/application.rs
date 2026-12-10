//! Casos de uso de Finance y fachada pública del módulo.
//!
//! Todo movimiento de dinero pasa por la función interna `post`: valida que el plan de asientos
//! cuadre por divisa, escribe la cabecera y sus asientos en la misma transacción
//! de base de datos y la base vuelve a comprobarlo al hacer commit (ADR 0003).
//! Las operaciones que crean movimientos respetan `Idempotency-Key` (ADR 0009).
//!
//! Otros módulos (Projects, Pages) solo deben usar la fachada de enlaces:
//! [`transaction_summary`] y [`account_summary`].

use std::collections::{BTreeMap, HashMap};

use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer, Serialize};
use sqlx::{PgConnection, PgExecutor, PgPool};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::infrastructure::idempotency::{self, Claim, IdempotencyKey, Idempotent, StoredResponse};
use crate::modules::finance::domain::{
    self, ExchangeLeg, Posting, convert_balances, ensure_balanced, exchange_target_amount,
    format_amount, format_rate, normalize_tags, plan_exchange, plan_reversal, plan_simple,
    validate_amount, validate_name, validate_optional_text, validate_rate, validate_scale,
};
pub use crate::modules::finance::domain::{
    AccountKind, BudgetPeriod, CategoryKind, CurrencyKind, LedgerKind, Side, TransactionKind,
    TransactionStatus,
};
use crate::modules::finance::repository::{
    self as repo, AccountRow, BudgetRow, CategoryRow, CurrencyRow, EntryRow, RateRow,
    TransactionFilter, TransactionRow, is_unique_violation,
};
use crate::modules::identity::application as identity;
use crate::shared::errors::AppError;
use crate::shared::ids::new_id;
use crate::shared::money::CurrencyCode;
use crate::shared::pagination::{Cursor, Page, PageRequest, split_page};
use crate::shared::time::{DateOrInstant, YearMonth};

const NAME_MAX: usize = 120;
const CATEGORY_NAME_MAX: usize = 80;
const CURRENCY_NAME_MAX: usize = 80;
const DESCRIPTION_MAX: usize = 200;
const NOTE_MAX: usize = 2000;

// ------------------------------------------------------------------ vistas

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Divisa visible en el workspace.
pub struct CurrencyView {
    /// Código (ISO 4217 o propio del workspace).
    pub code: String,
    /// Nombre legible.
    pub name: String,
    /// Clase de divisa.
    pub kind: CurrencyKind,
    /// Decimales con los que se registran los importes.
    pub scale: u32,
    /// `true` si es propia del workspace; `false` si es del catálogo global.
    pub custom: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Tipo de cambio explícito: 1 `base` = `rate` `quote` desde `valid_at`.
pub struct ExchangeRateView {
    /// Identificador.
    pub id: Uuid,
    /// Divisa base.
    pub base: String,
    /// Divisa cotizada.
    pub quote: String,
    /// Unidades de `quote` por unidad de `base`, como texto decimal.
    pub rate: String,
    /// Inicio de vigencia.
    pub valid_at: DateTime<Utc>,
    /// Fecha de alta.
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Cuenta del usuario con su saldo.
pub struct AccountView {
    /// Identificador.
    pub id: Uuid,
    /// Nombre.
    pub name: String,
    /// Tipo de cuenta.
    pub kind: AccountKind,
    /// Tipo contable: `asset` o `liability`.
    pub ledger_kind: LedgerKind,
    /// Divisa de la cuenta.
    pub currency: String,
    /// Saldo en la divisa de la cuenta. En un pasivo, positivo = deuda.
    pub balance: String,
    /// Fecha de archivado; una cuenta archivada no admite movimientos nuevos.
    pub archived_at: Option<DateTime<Utc>>,
    /// Fecha de alta.
    pub created_at: DateTime<Utc>,
    /// Última modificación.
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Categoría de ingresos o gastos.
pub struct CategoryView {
    /// Identificador.
    pub id: Uuid,
    /// Nombre, único por tipo dentro del workspace.
    pub name: String,
    /// `income` o `expense`.
    pub kind: CategoryKind,
    /// Fecha de alta.
    pub created_at: DateTime<Utc>,
    /// Última modificación.
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Asiento de una transacción.
pub struct EntryView {
    /// Identificador.
    pub id: Uuid,
    /// Cuenta contable.
    pub ledger_account_id: Uuid,
    /// Tipo de la cuenta contable.
    pub ledger_kind: LedgerKind,
    /// Cuenta del usuario, si el asiento es de una (no en ingresos, gastos o conversión).
    pub account_id: Option<Uuid>,
    /// Débito o crédito.
    pub side: Side,
    /// Importe positivo, como texto decimal.
    pub amount: String,
    /// Divisa.
    pub currency: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Transacción con sus asientos.
pub struct TransactionView {
    /// Identificador.
    pub id: Uuid,
    /// Tipo.
    pub kind: TransactionKind,
    /// `posted` o `reversed`.
    pub status: TransactionStatus,
    /// Cuándo ocurrió el movimiento.
    pub occurred_at: DateTime<Utc>,
    /// Descripción corta.
    pub description: Option<String>,
    /// Nota libre.
    pub note: Option<String>,
    /// Categoría (solo ingresos, gastos y sus reversiones).
    pub category_id: Option<Uuid>,
    /// Etiquetas.
    pub tags: Vec<String>,
    /// Transacción que esta revierte.
    pub reverses_id: Option<Uuid>,
    /// Reversión que anuló esta transacción.
    pub reversed_by_id: Option<Uuid>,
    /// Solo en cambios: unidades de destino por unidad de origen.
    pub fx_rate: Option<String>,
    /// Asientos; cuadran por divisa.
    pub entries: Vec<EntryView>,
    /// Fecha de registro.
    pub created_at: DateTime<Utc>,
    /// Última modificación de metadatos.
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Presupuesto de una categoría de gastos.
pub struct BudgetView {
    /// Identificador.
    pub id: Uuid,
    /// Categoría de gastos.
    pub category_id: Uuid,
    /// Periodo.
    pub period: BudgetPeriod,
    /// Importe presupuestado por periodo.
    pub amount: String,
    /// Divisa del presupuesto.
    pub currency: String,
    /// Fecha de alta.
    pub created_at: DateTime<Utc>,
    /// Última modificación.
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Gasto real frente a presupuesto en un periodo.
pub struct BudgetStatusView {
    /// Presupuesto.
    pub budget: BudgetView,
    /// Inicio del periodo (incluido): medianoche local del primer día.
    pub period_start: DateTime<Utc>,
    /// Fin del periodo (excluido): medianoche local del día siguiente al último.
    pub period_end: DateTime<Utc>,
    /// Zona horaria IANA del workspace con la que se cortó el periodo.
    #[schema(example = "America/La_Paz")]
    pub timezone: String,
    /// Gasto neto de la categoría en la divisa del presupuesto.
    pub spent: String,
    /// Presupuesto menos gasto; negativo si se excedió.
    pub remaining: String,
    /// `true` si el gasto supera el presupuesto.
    pub exceeded: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Ingresos y gastos de una divisa.
pub struct CashflowLine {
    /// Divisa.
    pub currency: String,
    /// Ingresos netos de reversiones.
    pub income: String,
    /// Gastos netos de reversiones.
    pub expense: String,
    /// Ingresos menos gastos.
    pub net: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Flujo de caja por divisa. Transferencias, cambios y saldos iniciales no cuentan.
pub struct CashflowView {
    /// Inicio del rango (incluido), si se pidió, ya resuelto a un instante.
    pub from: Option<DateTime<Utc>>,
    /// Fin del rango (excluido), si se pidió, ya resuelto a un instante.
    pub to: Option<DateTime<Utc>>,
    /// Zona horaria IANA del workspace con la que se interpretan los días.
    #[schema(example = "America/La_Paz")]
    pub timezone: String,
    /// Una línea por divisa con movimientos.
    pub currencies: Vec<CashflowLine>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Flujo de caja de un mes local.
pub struct CashflowMonth {
    /// Mes `YYYY-MM` en la zona del workspace.
    #[schema(example = "2026-01")]
    pub month: String,
    /// Una línea por divisa con movimientos ese mes; vacía si no hubo.
    pub currencies: Vec<CashflowLine>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Serie mensual del flujo de caja, con el mismo criterio que [`CashflowView`].
pub struct CashflowMonthlyView {
    /// Primer mes de la serie.
    #[schema(example = "2026-01")]
    pub from: String,
    /// Último mes de la serie (incluido).
    #[schema(example = "2026-12")]
    pub to: String,
    /// Zona horaria IANA del workspace con la que se cortaron los meses.
    #[schema(example = "America/La_Paz")]
    pub timezone: String,
    /// Totales de toda la serie, una línea por divisa con movimientos.
    pub totals: Vec<CashflowLine>,
    /// Todos los meses del rango, en orden, también los que no tienen movimientos.
    pub months: Vec<CashflowMonth>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Saldo en una divisa.
pub struct BalanceLine {
    /// Divisa.
    pub currency: String,
    /// Activos menos pasivos en esa divisa.
    pub amount: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Tipo de cambio usado en una conversión del patrimonio.
pub struct RateUsed {
    /// Divisa convertida.
    pub currency: String,
    /// Unidades de la divisa objetivo por unidad de `currency`.
    pub rate: String,
    /// Vigencia del tipo registrado.
    pub valid_at: DateTime<Utc>,
    /// `true` si se usó el inverso de un tipo registrado `objetivo -> divisa`.
    pub inverse: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Patrimonio convertido a una divisa con tipos explícitos.
pub struct NetWorthConversion {
    /// Divisa objetivo.
    pub target: String,
    /// Total convertido; `null` si falta algún tipo (nunca se adivina).
    pub total: Option<String>,
    /// Tipos usados.
    pub rates: Vec<RateUsed>,
    /// Divisas con saldo y sin tipo de cambio hacia el objetivo.
    pub missing_rates: Vec<String>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
/// Patrimonio: activos menos pasivos por divisa.
pub struct NetWorthView {
    /// Instante del cálculo.
    pub at: DateTime<Utc>,
    /// Saldo por divisa.
    pub balances: Vec<BalanceLine>,
    /// Conversión opcional a una divisa objetivo.
    pub conversion: Option<NetWorthConversion>,
}

// ---------------------------------------------------------------- entradas

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
/// Divisa propia del workspace.
pub struct NewCurrency {
    /// Código: 3 a 16 caracteres en mayúsculas, dígitos o `_`, empezando por letra.
    pub code: String,
    /// Nombre legible.
    pub name: String,
    /// `custom`, `time` o `crypto`. `fiat` es solo del catálogo global.
    pub kind: CurrencyKind,
    /// Decimales (0 a 18).
    pub scale: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
/// Tipo de cambio nuevo: 1 `base` = `rate` `quote`.
pub struct NewExchangeRate {
    /// Divisa base.
    pub base: String,
    /// Divisa cotizada.
    pub quote: String,
    /// Tipo, como texto decimal.
    #[schema(value_type = String, example = "6.96")]
    pub rate: Decimal,
    /// Inicio de vigencia; por defecto, ahora.
    pub valid_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
/// Cuenta nueva.
pub struct NewAccount {
    /// Nombre.
    pub name: String,
    /// Tipo de cuenta. `card` y `loan` son pasivos.
    pub kind: AccountKind,
    /// Divisa (no puede ser de clase `time`).
    pub currency: String,
    /// Saldo inicial opcional (en un pasivo, la deuda inicial).
    #[schema(value_type = Option<String>, example = "100.00")]
    pub opening_balance: Option<Decimal>,
    /// Fecha del saldo inicial; por defecto, ahora.
    pub opened_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
/// Cambios de una cuenta.
pub struct AccountChanges {
    /// Nombre nuevo.
    pub name: Option<String>,
    /// `true` archiva, `false` desarchiva.
    pub archived: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
/// Categoría nueva.
pub struct NewCategory {
    /// Nombre.
    pub name: String,
    /// `income` o `expense`. No cambia después.
    pub kind: CategoryKind,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
/// Cambios de una categoría.
pub struct CategoryChanges {
    /// Nombre nuevo.
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
/// Ingreso o gasto.
pub struct NewTransaction {
    /// `income` o `expense`. Las transferencias y cambios tienen su propia ruta.
    pub kind: TransactionKind,
    /// Cuenta del usuario.
    pub account_id: Uuid,
    /// Importe positivo en la divisa de la cuenta.
    #[schema(value_type = String, example = "12.50")]
    pub amount: Decimal,
    /// Categoría del mismo tipo que el movimiento.
    pub category_id: Option<Uuid>,
    /// Por defecto, ahora.
    pub occurred_at: Option<DateTime<Utc>>,
    /// Descripción corta.
    pub description: Option<String>,
    /// Nota libre.
    pub note: Option<String>,
    /// Etiquetas.
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
/// Transferencia entre dos cuentas de la misma divisa.
pub struct NewTransfer {
    /// Cuenta de origen.
    pub from_account_id: Uuid,
    /// Cuenta de destino.
    pub to_account_id: Uuid,
    /// Importe positivo.
    #[schema(value_type = String, example = "50.00")]
    pub amount: Decimal,
    /// Por defecto, ahora.
    pub occurred_at: Option<DateTime<Utc>>,
    /// Descripción corta.
    pub description: Option<String>,
    /// Nota libre.
    pub note: Option<String>,
    /// Etiquetas.
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
/// Cambio de divisa entre dos cuentas de divisas distintas.
pub struct NewExchange {
    /// Cuenta de origen.
    pub from_account_id: Uuid,
    /// Cuenta de destino.
    pub to_account_id: Uuid,
    /// Importe que sale de la cuenta de origen.
    #[schema(value_type = String, example = "100.00")]
    pub from_amount: Decimal,
    /// Unidades de destino por unidad de origen. El importe de destino es
    /// `from_amount × fx_rate` redondeado a la escala de la divisa destino.
    #[schema(value_type = String, example = "6.96")]
    pub fx_rate: Decimal,
    /// Por defecto, ahora.
    pub occurred_at: Option<DateTime<Utc>>,
    /// Descripción corta.
    pub description: Option<String>,
    /// Nota libre.
    pub note: Option<String>,
    /// Etiquetas.
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
/// Opciones de una reversión. El cuerpo puede omitirse.
pub struct ReverseTransaction {
    /// Fecha de la reversión; por defecto, la de la transacción original.
    pub occurred_at: Option<DateTime<Utc>>,
    /// Nota libre (por ejemplo, el motivo).
    pub note: Option<String>,
}

/// Distingue un campo ausente (`None`) de un `null` explícito (`Some(None)`).
fn present<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Default, Deserialize, ToSchema)]
/// Cambios de metadatos de una transacción. Un campo ausente no cambia; `null` lo borra.
/// Los importes no se editan: se corrigen con una reversión.
pub struct TransactionChanges {
    /// Descripción corta.
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<String>)]
    pub description: Option<Option<String>>,
    /// Nota libre.
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<String>)]
    pub note: Option<Option<String>>,
    /// Categoría.
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<Uuid>)]
    pub category_id: Option<Option<Uuid>>,
    /// Etiquetas (sustituye la lista completa).
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
/// Presupuesto nuevo.
pub struct NewBudget {
    /// Categoría de gastos.
    pub category_id: Uuid,
    /// Periodo.
    pub period: BudgetPeriod,
    /// Importe por periodo.
    #[schema(value_type = String, example = "300.00")]
    pub amount: Decimal,
    /// Divisa.
    pub currency: String,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
/// Cambios de un presupuesto.
pub struct BudgetChanges {
    /// Importe nuevo por periodo.
    #[schema(value_type = String, example = "350.00")]
    pub amount: Decimal,
}

/// Filtros del listado de transacciones.
#[derive(Debug, Clone, Default)]
pub struct TransactionListFilter {
    /// Solo transacciones con asientos en esta cuenta.
    pub account_id: Option<Uuid>,
    /// Solo esta categoría.
    pub category_id: Option<Uuid>,
    /// Solo este tipo.
    pub kind: Option<TransactionKind>,
    /// Solo este estado.
    pub status: Option<TransactionStatus>,
    /// `occurred_at >= from`.
    pub from: Option<DateTime<Utc>>,
    /// `occurred_at < to`.
    pub to: Option<DateTime<Utc>>,
    /// `true` para el orden ascendente por `occurred_at` (por defecto, descendente).
    pub ascending: bool,
}

// ------------------------------------------------------------- utilidades

fn parse_db<T>(raw: &str, parse: fn(&str) -> Option<T>) -> Result<T, AppError> {
    parse(raw).ok_or_else(|| {
        AppError::internal(std::io::Error::other(format!(
            "unexpected value in finance tables: {raw}"
        )))
    })
}

fn conflict(message: &str) -> AppError {
    AppError::Conflict {
        message: message.to_owned(),
    }
}

fn unique_or(err: sqlx::Error, message: &str) -> AppError {
    if is_unique_violation(&err) {
        conflict(message)
    } else {
        AppError::from(err)
    }
}

/// Divisas visibles en un workspace, para validar códigos y escalas.
struct Currencies(HashMap<String, CurrencyRow>);

impl Currencies {
    async fn load(exec: impl PgExecutor<'_>, workspace_id: Uuid) -> Result<Self, AppError> {
        let rows = repo::visible_currencies(exec, workspace_id).await?;
        Ok(Self(
            rows.into_iter()
                .map(|row| (row.code.clone(), row))
                .collect(),
        ))
    }

    /// Divisa visible; un código desconocido es un error de validación en `field`.
    fn resolve(&self, field: &str, raw: &str) -> Result<(CurrencyCode, &CurrencyRow), AppError> {
        let code = CurrencyCode::new(raw)
            .map_err(|_| AppError::invalid_field(field, "must be a valid currency code"))?;
        let row = self
            .0
            .get(code.as_str())
            .ok_or_else(|| AppError::invalid_field(field, "unknown currency"))?;
        Ok((code, row))
    }

    fn scale(&self, code: &str) -> u32 {
        self.0
            .get(code)
            .and_then(|row| u32::try_from(row.scale).ok())
            .unwrap_or(domain::MAX_SCALE)
    }

    fn fmt(&self, amount: Decimal, code: &str) -> String {
        format_amount(amount, self.scale(code))
    }
}

fn currency_view(row: &CurrencyRow) -> Result<CurrencyView, AppError> {
    Ok(CurrencyView {
        code: row.code.clone(),
        name: row.name.clone(),
        kind: parse_db(&row.kind, CurrencyKind::parse)?,
        scale: u32::try_from(row.scale).map_err(AppError::internal)?,
        custom: row.workspace_id.is_some(),
    })
}

fn rate_view(row: RateRow) -> ExchangeRateView {
    ExchangeRateView {
        id: row.id,
        base: row.base,
        quote: row.quote,
        rate: format_rate(row.rate),
        valid_at: row.valid_at,
        created_at: row.created_at,
    }
}

fn account_view(row: AccountRow, currencies: &Currencies) -> Result<AccountView, AppError> {
    let kind = parse_db(&row.kind, AccountKind::parse)?;
    let ledger_kind = kind.ledger_kind();
    Ok(AccountView {
        id: row.id,
        name: row.name,
        kind,
        ledger_kind,
        balance: currencies.fmt(
            ledger_kind.natural_balance(row.debit_balance),
            &row.currency,
        ),
        currency: row.currency,
        archived_at: row.archived_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

fn category_view(row: CategoryRow) -> Result<CategoryView, AppError> {
    Ok(CategoryView {
        id: row.id,
        name: row.name,
        kind: parse_db(&row.kind, CategoryKind::parse)?,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

fn budget_view(row: BudgetRow, currencies: &Currencies) -> Result<BudgetView, AppError> {
    Ok(BudgetView {
        id: row.id,
        category_id: row.category_id,
        period: parse_db(&row.period, BudgetPeriod::parse)?,
        amount: currencies.fmt(row.amount, &row.currency),
        currency: row.currency,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

fn entry_view(row: EntryRow, currencies: &Currencies) -> Result<EntryView, AppError> {
    Ok(EntryView {
        id: row.id,
        ledger_account_id: row.ledger_account_id,
        ledger_kind: parse_db(&row.ledger_kind, LedgerKind::parse)?,
        account_id: row.account_id,
        side: parse_db(&row.side, Side::parse)?,
        amount: currencies.fmt(row.amount, &row.currency),
        currency: row.currency,
    })
}

/// Arma las vistas de varias cabeceras con sus asientos (una consulta para todos).
async fn transaction_views(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    rows: Vec<TransactionRow>,
    currencies: &Currencies,
) -> Result<Vec<TransactionView>, AppError> {
    let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let mut entries: HashMap<Uuid, Vec<EntryView>> = HashMap::new();
    for entry in repo::entries_for(&mut *conn, workspace_id, &ids).await? {
        let transaction_id = entry.transaction_id;
        entries
            .entry(transaction_id)
            .or_default()
            .push(entry_view(entry, currencies)?);
    }
    rows.into_iter()
        .map(|row| {
            Ok(TransactionView {
                id: row.id,
                kind: parse_db(&row.kind, TransactionKind::parse)?,
                status: parse_db(&row.status, TransactionStatus::parse)?,
                occurred_at: row.occurred_at,
                description: row.description,
                note: row.note,
                category_id: row.category_id,
                tags: row.tags,
                reverses_id: row.reverses_id,
                reversed_by_id: row.reversed_by_id,
                fx_rate: row.fx_rate.map(format_rate),
                entries: entries.remove(&row.id).unwrap_or_default(),
                created_at: row.created_at,
                updated_at: row.updated_at,
            })
        })
        .collect()
}

async fn load_transaction(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
    currencies: &Currencies,
) -> Result<TransactionView, AppError> {
    let row = repo::find_transaction(&mut *conn, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    transaction_views(conn, workspace_id, vec![row], currencies)
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

// ------------------------------------------------------------ idempotencia

/// Reclama la clave (si llegó) dentro de la transacción. `Some` = repetición.
async fn claim_key(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    key: Option<&IdempotencyKey>,
    scope: &str,
    request: &impl Serialize,
) -> Result<Option<StoredResponse>, AppError> {
    let Some(key) = key else {
        return Ok(None);
    };
    let fingerprint = idempotency::fingerprint(scope, request)?;
    match idempotency::claim(conn, workspace_id, key, &fingerprint).await? {
        Claim::Acquired => Ok(None),
        Claim::Replay(stored) => Ok(Some(stored)),
    }
}

/// Guarda la respuesta `201` de una clave reclamada, en la misma transacción.
async fn store_key(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    key: Option<&IdempotencyKey>,
    response: &impl Serialize,
) -> Result<(), AppError> {
    if let Some(key) = key {
        idempotency::store(conn, workspace_id, key, StatusCode::CREATED, response).await?;
    }
    Ok(())
}

// ------------------------------------------------------------- asientos

/// Cabecera de una transacción a registrar.
struct Header {
    kind: TransactionKind,
    occurred_at: DateTime<Utc>,
    description: Option<String>,
    note: Option<String>,
    category_id: Option<Uuid>,
    tags: Vec<String>,
    reverses_id: Option<Uuid>,
    fx_rate: Option<Decimal>,
}

/// Registra la cabecera y sus asientos. El plan debe cuadrar por divisa; la base
/// lo comprueba de nuevo al hacer commit.
async fn post(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    header: &Header,
    postings: &[Posting],
) -> Result<Uuid, AppError> {
    ensure_balanced(postings).map_err(AppError::internal)?;
    let id = new_id();
    repo::insert_transaction(
        &mut *conn,
        id,
        workspace_id,
        header.kind.as_str(),
        header.occurred_at,
        header.description.as_deref(),
        header.note.as_deref(),
        header.category_id,
        &header.tags,
        header.reverses_id,
        header.fx_rate,
    )
    .await?;
    for posting in postings {
        repo::insert_entry(
            &mut *conn,
            new_id(),
            workspace_id,
            id,
            posting.account,
            posting.side.as_str(),
            posting.amount,
            posting.currency.as_str(),
        )
        .await?;
    }
    Ok(id)
}

/// Cuenta del cuerpo de la petición, bloqueada y operable. Una cuenta que no
/// existe en el workspace es un error de validación en `field`.
async fn usable_account(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
    field: &str,
) -> Result<AccountRow, AppError> {
    let account = repo::lock_account(conn, workspace_id, id)
        .await?
        .ok_or_else(|| AppError::invalid_field(field, "unknown account"))?;
    if account.archived_at.is_some() {
        return Err(conflict(
            "the account is archived; unarchive it to record movements",
        ));
    }
    Ok(account)
}

/// Bloquea dos cuentas en orden de id, para que dos operaciones cruzadas no se
/// bloqueen mutuamente.
async fn usable_pair(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    from: Uuid,
    to: Uuid,
) -> Result<(AccountRow, AccountRow), AppError> {
    if from == to {
        return Err(AppError::invalid_field(
            "to_account_id",
            "must be different from from_account_id",
        ));
    }
    if from < to {
        let from = usable_account(conn, workspace_id, from, "from_account_id").await?;
        let to = usable_account(conn, workspace_id, to, "to_account_id").await?;
        Ok((from, to))
    } else {
        let to = usable_account(conn, workspace_id, to, "to_account_id").await?;
        let from = usable_account(conn, workspace_id, from, "from_account_id").await?;
        Ok((from, to))
    }
}

/// Categoría del cuerpo de la petición: debe existir y ser del tipo `kind`.
async fn matching_category(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    kind: CategoryKind,
) -> Result<Uuid, AppError> {
    let row = repo::find_category(exec, workspace_id, id)
        .await?
        .ok_or_else(|| AppError::invalid_field("category_id", "unknown category"))?;
    if parse_db(&row.kind, CategoryKind::parse)? != kind {
        return Err(AppError::invalid_field(
            "category_id",
            &format!("must be an {} category", kind.as_str()),
        ));
    }
    Ok(row.id)
}

/// Descripción, nota y etiquetas validadas de una petición.
struct Metadata {
    description: Option<String>,
    note: Option<String>,
    tags: Vec<String>,
}

fn metadata(
    description: Option<&str>,
    note: Option<&str>,
    tags: &[String],
) -> Result<Metadata, AppError> {
    Ok(Metadata {
        description: validate_optional_text("description", description, DESCRIPTION_MAX)?,
        note: validate_optional_text("note", note, NOTE_MAX)?,
        tags: normalize_tags(tags)?,
    })
}

fn currency_of(account: &AccountRow) -> Result<CurrencyCode, AppError> {
    CurrencyCode::new(&account.currency).map_err(AppError::internal)
}

// ---------------------------------------------------------------- divisas

/// Divisas visibles: el catálogo global y las propias del workspace.
pub async fn list_currencies(
    db: &PgPool,
    workspace_id: Uuid,
    page: &PageRequest,
) -> Result<Page<CurrencyView>, AppError> {
    let rows = repo::list_currencies(db, workspace_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows.iter().map(currency_view).collect::<Result<_, _>>()?;
    Ok(Page { data, next_cursor })
}

/// Crea una divisa propia del workspace (por ejemplo `HOURS`, clase `time`).
/// No puede repetir un código global ni uno propio.
pub async fn create_currency(
    db: &PgPool,
    workspace_id: Uuid,
    input: &NewCurrency,
) -> Result<CurrencyView, AppError> {
    let code = CurrencyCode::new(input.code.trim())?;
    let name = validate_name("name", &input.name, CURRENCY_NAME_MAX)?;
    if input.kind == CurrencyKind::Fiat {
        return Err(AppError::invalid_field(
            "kind",
            "fiat currencies come from the global ISO catalog; use custom, time or crypto",
        ));
    }
    let scale = i16::try_from(validate_scale(input.scale)?).map_err(AppError::internal)?;
    let row = repo::insert_currency(
        db,
        new_id(),
        workspace_id,
        code.as_str(),
        &name,
        input.kind.as_str(),
        scale,
    )
    .await
    .map_err(|err| unique_or(err, "a currency with this code already exists"))?;
    currency_view(&row)
}

// -------------------------------------------------------- tipos de cambio

/// Registra un tipo de cambio explícito entre dos divisas visibles.
pub async fn create_exchange_rate(
    db: &PgPool,
    workspace_id: Uuid,
    input: &NewExchangeRate,
) -> Result<ExchangeRateView, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let (base, _) = currencies.resolve("base", &input.base)?;
    let (quote, _) = currencies.resolve("quote", &input.quote)?;
    if base == quote {
        return Err(AppError::invalid_field("quote", "must differ from base"));
    }
    let rate = validate_rate("rate", input.rate)?;
    let row = repo::insert_rate(
        db,
        new_id(),
        workspace_id,
        base.as_str(),
        quote.as_str(),
        rate,
        input.valid_at.unwrap_or_else(Utc::now),
    )
    .await
    .map_err(|err| unique_or(err, "a rate for this pair and instant already exists"))?;
    Ok(rate_view(row))
}

/// Tipos de cambio del workspace, opcionalmente de un par.
pub async fn list_exchange_rates(
    db: &PgPool,
    workspace_id: Uuid,
    base: Option<&str>,
    quote: Option<&str>,
    page: &PageRequest,
) -> Result<Page<ExchangeRateView>, AppError> {
    let rows = repo::list_rates(db, workspace_id, base, quote, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    Ok(Page {
        data: rows.into_iter().map(rate_view).collect(),
        next_cursor,
    })
}

// ---------------------------------------------------------------- cuentas

/// Crea una cuenta con su cuenta contable y, si se indica, su saldo inicial
/// (transacción `opening` contra la cuenta de patrimonio de la divisa).
pub async fn create_account(
    db: &PgPool,
    workspace_id: Uuid,
    key: Option<&IdempotencyKey>,
    input: &NewAccount,
) -> Result<Idempotent<AccountView>, AppError> {
    let mut tx = db.begin().await?;
    if let Some(stored) =
        claim_key(&mut tx, workspace_id, key, "POST /finance/accounts", input).await?
    {
        return Ok(Idempotent::Replay(stored));
    }

    let name = validate_name("name", &input.name, NAME_MAX)?;
    let currencies = Currencies::load(&mut *tx, workspace_id).await?;
    let (currency, currency_row) = currencies.resolve("currency", &input.currency)?;
    if currency_row.kind == CurrencyKind::Time.as_str() {
        return Err(AppError::invalid_field(
            "currency",
            "time currencies do not have ledger accounts (ADR 0005)",
        ));
    }
    let opening = input
        .opening_balance
        .map(|amount| {
            validate_amount(
                "opening_balance",
                amount,
                currencies.scale(currency.as_str()),
            )
        })
        .transpose()?;

    let ledger_kind = input.kind.ledger_kind();
    let ledger_id = new_id();
    let account_id = new_id();
    repo::insert_ledger_account(
        &mut *tx,
        ledger_id,
        workspace_id,
        ledger_kind.as_str(),
        currency.as_str(),
        &name,
    )
    .await?;
    repo::insert_account(
        &mut *tx,
        account_id,
        workspace_id,
        ledger_id,
        &name,
        input.kind.as_str(),
        currency.as_str(),
    )
    .await?;

    if let Some(amount) = opening {
        let equity = repo::system_account(
            &mut tx,
            workspace_id,
            LedgerKind::Equity.as_str(),
            currency.as_str(),
        )
        .await?;
        let postings = match ledger_kind.normal_side() {
            Side::Debit => plan_simple(ledger_id, equity, amount, &currency),
            Side::Credit => plan_simple(equity, ledger_id, amount, &currency),
        };
        let header = Header {
            kind: TransactionKind::Opening,
            occurred_at: input.opened_at.unwrap_or_else(Utc::now),
            description: Some(
                format!("Opening balance: {name}")
                    .chars()
                    .take(DESCRIPTION_MAX)
                    .collect(),
            ),
            note: None,
            category_id: None,
            tags: Vec::new(),
            reverses_id: None,
            fx_rate: None,
        };
        post(&mut tx, workspace_id, &header, &postings).await?;
    }

    let row = repo::find_account(&mut *tx, workspace_id, account_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let view = account_view(row, &currencies)?;
    store_key(&mut tx, workspace_id, key, &view).await?;
    tx.commit().await?;
    Ok(Idempotent::Fresh(view))
}

/// Cuentas del workspace con su saldo. Las archivadas solo si se piden.
pub async fn list_accounts(
    db: &PgPool,
    workspace_id: Uuid,
    include_archived: bool,
    page: &PageRequest,
) -> Result<Page<AccountView>, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let rows = repo::list_accounts(db, workspace_id, include_archived, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows
        .into_iter()
        .map(|row| account_view(row, &currencies))
        .collect::<Result<_, _>>()?;
    Ok(Page { data, next_cursor })
}

/// Una cuenta con su saldo.
pub async fn get_account(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<AccountView, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let row = repo::find_account(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    account_view(row, &currencies)
}

/// Renombra y/o archiva una cuenta. Archivar no toca sus movimientos.
pub async fn update_account(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
    changes: &AccountChanges,
) -> Result<AccountView, AppError> {
    let name = changes
        .name
        .as_deref()
        .map(|name| validate_name("name", name, NAME_MAX))
        .transpose()?;
    let updated =
        repo::update_account(db, workspace_id, id, name.as_deref(), changes.archived).await?;
    if updated == 0 {
        return Err(AppError::NotFound);
    }
    get_account(db, workspace_id, id).await
}

/// Borra una cuenta sin movimientos. Con movimientos es un conflicto: se archiva.
pub async fn delete_account(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    let mut tx = db.begin().await?;
    let account = repo::lock_account(&mut tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if repo::ledger_account_has_entries(&mut *tx, workspace_id, account.ledger_account_id).await? {
        return Err(conflict(
            "the account has movements and cannot be deleted; archive it instead",
        ));
    }
    repo::delete_account(&mut tx, workspace_id, id, account.ledger_account_id).await?;
    tx.commit().await?;
    Ok(())
}

// ------------------------------------------------------------- categorías

/// Crea una categoría. El nombre es único por tipo (sin distinguir mayúsculas).
pub async fn create_category(
    db: &PgPool,
    workspace_id: Uuid,
    input: &NewCategory,
) -> Result<CategoryView, AppError> {
    let name = validate_name("name", &input.name, CATEGORY_NAME_MAX)?;
    let row = repo::insert_category(db, new_id(), workspace_id, &name, input.kind.as_str())
        .await
        .map_err(|err| unique_or(err, "a category with this name already exists"))?;
    category_view(row)
}

/// Categorías del workspace, opcionalmente de un tipo.
pub async fn list_categories(
    db: &PgPool,
    workspace_id: Uuid,
    kind: Option<CategoryKind>,
    page: &PageRequest,
) -> Result<Page<CategoryView>, AppError> {
    let rows =
        repo::list_categories(db, workspace_id, kind.map(CategoryKind::as_str), page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows
        .into_iter()
        .map(category_view)
        .collect::<Result<_, _>>()?;
    Ok(Page { data, next_cursor })
}

/// Una categoría.
pub async fn get_category(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<CategoryView, AppError> {
    let row = repo::find_category(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    category_view(row)
}

/// Renombra una categoría. El tipo no cambia.
pub async fn rename_category(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
    changes: &CategoryChanges,
) -> Result<CategoryView, AppError> {
    let name = validate_name("name", &changes.name, CATEGORY_NAME_MAX)?;
    let row = repo::rename_category(db, workspace_id, id, &name)
        .await
        .map_err(|err| unique_or(err, "a category with this name already exists"))?
        .ok_or(AppError::NotFound)?;
    category_view(row)
}

/// Borra una categoría. Sus transacciones quedan sin categoría (es un metadato)
/// y sus presupuestos se borran.
pub async fn delete_category(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    if repo::delete_category(db, workspace_id, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

// ---------------------------------------------------------- transacciones

/// Registra un ingreso (débito en la cuenta, crédito en ingresos) o un gasto
/// (débito en gastos, crédito en la cuenta) en la divisa de la cuenta.
pub async fn record_transaction(
    db: &PgPool,
    workspace_id: Uuid,
    key: Option<&IdempotencyKey>,
    input: &NewTransaction,
) -> Result<Idempotent<TransactionView>, AppError> {
    let (ledger_kind, category_kind) = match input.kind {
        TransactionKind::Income => (LedgerKind::Income, CategoryKind::Income),
        TransactionKind::Expense => (LedgerKind::Expense, CategoryKind::Expense),
        _ => {
            return Err(AppError::invalid_field(
                "kind",
                "must be income or expense; use /transfers, /exchanges or /transactions/{id}/reverse",
            ));
        }
    };

    let mut tx = db.begin().await?;
    if let Some(stored) = claim_key(
        &mut tx,
        workspace_id,
        key,
        "POST /finance/transactions",
        input,
    )
    .await?
    {
        return Ok(Idempotent::Replay(stored));
    }

    let Metadata {
        description,
        note,
        tags,
    } = metadata(
        input.description.as_deref(),
        input.note.as_deref(),
        &input.tags,
    )?;
    let currencies = Currencies::load(&mut *tx, workspace_id).await?;
    let account = usable_account(&mut tx, workspace_id, input.account_id, "account_id").await?;
    let currency = currency_of(&account)?;
    let amount = validate_amount("amount", input.amount, currencies.scale(currency.as_str()))?;
    let category_id = match input.category_id {
        Some(id) => Some(matching_category(&mut *tx, workspace_id, id, category_kind).await?),
        None => None,
    };

    let counterpart = repo::system_account(
        &mut tx,
        workspace_id,
        ledger_kind.as_str(),
        currency.as_str(),
    )
    .await?;
    let postings = match input.kind {
        TransactionKind::Income => {
            plan_simple(account.ledger_account_id, counterpart, amount, &currency)
        }
        _ => plan_simple(counterpart, account.ledger_account_id, amount, &currency),
    };
    let header = Header {
        kind: input.kind,
        occurred_at: input.occurred_at.unwrap_or_else(Utc::now),
        description,
        note,
        category_id,
        tags,
        reverses_id: None,
        fx_rate: None,
    };
    let id = post(&mut tx, workspace_id, &header, &postings).await?;

    let view = load_transaction(&mut tx, workspace_id, id, &currencies).await?;
    store_key(&mut tx, workspace_id, key, &view).await?;
    tx.commit().await?;
    Ok(Idempotent::Fresh(view))
}

/// Transferencia entre dos cuentas de la misma divisa: débito en destino,
/// crédito en origen. No toca ingresos ni gastos.
pub async fn record_transfer(
    db: &PgPool,
    workspace_id: Uuid,
    key: Option<&IdempotencyKey>,
    input: &NewTransfer,
) -> Result<Idempotent<TransactionView>, AppError> {
    let mut tx = db.begin().await?;
    if let Some(stored) =
        claim_key(&mut tx, workspace_id, key, "POST /finance/transfers", input).await?
    {
        return Ok(Idempotent::Replay(stored));
    }

    let Metadata {
        description,
        note,
        tags,
    } = metadata(
        input.description.as_deref(),
        input.note.as_deref(),
        &input.tags,
    )?;
    let currencies = Currencies::load(&mut *tx, workspace_id).await?;
    let (from, to) = usable_pair(
        &mut tx,
        workspace_id,
        input.from_account_id,
        input.to_account_id,
    )
    .await?;
    if from.currency != to.currency {
        return Err(AppError::invalid_field(
            "to_account_id",
            "accounts use different currencies; use /exchanges",
        ));
    }
    let currency = currency_of(&from)?;
    let amount = validate_amount("amount", input.amount, currencies.scale(currency.as_str()))?;
    let postings = plan_simple(
        to.ledger_account_id,
        from.ledger_account_id,
        amount,
        &currency,
    );
    let header = Header {
        kind: TransactionKind::Transfer,
        occurred_at: input.occurred_at.unwrap_or_else(Utc::now),
        description,
        note,
        category_id: None,
        tags,
        reverses_id: None,
        fx_rate: None,
    };
    let id = post(&mut tx, workspace_id, &header, &postings).await?;

    let view = load_transaction(&mut tx, workspace_id, id, &currencies).await?;
    store_key(&mut tx, workspace_id, key, &view).await?;
    tx.commit().await?;
    Ok(Idempotent::Fresh(view))
}

/// Cambio de divisa en una sola transacción, cuadrada por divisa con las cuentas
/// `conversion` de cada divisa. Guarda `fx_rate`; el importe de destino es
/// `from_amount × fx_rate` redondeado a la escala de la divisa destino.
pub async fn record_exchange(
    db: &PgPool,
    workspace_id: Uuid,
    key: Option<&IdempotencyKey>,
    input: &NewExchange,
) -> Result<Idempotent<TransactionView>, AppError> {
    let mut tx = db.begin().await?;
    if let Some(stored) =
        claim_key(&mut tx, workspace_id, key, "POST /finance/exchanges", input).await?
    {
        return Ok(Idempotent::Replay(stored));
    }

    let Metadata {
        description,
        note,
        tags,
    } = metadata(
        input.description.as_deref(),
        input.note.as_deref(),
        &input.tags,
    )?;
    let currencies = Currencies::load(&mut *tx, workspace_id).await?;
    let (from, to) = usable_pair(
        &mut tx,
        workspace_id,
        input.from_account_id,
        input.to_account_id,
    )
    .await?;
    if from.currency == to.currency {
        return Err(AppError::invalid_field(
            "to_account_id",
            "accounts use the same currency; use /transfers",
        ));
    }
    let from_currency = currency_of(&from)?;
    let to_currency = currency_of(&to)?;
    let from_amount = validate_amount(
        "from_amount",
        input.from_amount,
        currencies.scale(from_currency.as_str()),
    )?;
    let fx_rate = validate_rate("fx_rate", input.fx_rate)?;
    let to_amount =
        exchange_target_amount(from_amount, fx_rate, currencies.scale(to_currency.as_str()))?;

    // Las cuentas puente se obtienen (y quizá se crean) en orden de divisa: dos
    // cambios simultáneos en sentidos opuestos no se bloquean mutuamente.
    let (first, second) = if from_currency.as_str() <= to_currency.as_str() {
        (from_currency.as_str(), to_currency.as_str())
    } else {
        (to_currency.as_str(), from_currency.as_str())
    };
    let conversion = LedgerKind::Conversion.as_str();
    let first_account = repo::system_account(&mut tx, workspace_id, conversion, first).await?;
    let second_account = repo::system_account(&mut tx, workspace_id, conversion, second).await?;
    let (from_conversion, to_conversion) = if first == from_currency.as_str() {
        (first_account, second_account)
    } else {
        (second_account, first_account)
    };
    let postings = plan_exchange(
        &ExchangeLeg {
            account: from.ledger_account_id,
            conversion: from_conversion,
            currency: from_currency,
            amount: from_amount,
        },
        &ExchangeLeg {
            account: to.ledger_account_id,
            conversion: to_conversion,
            currency: to_currency,
            amount: to_amount,
        },
    );
    let header = Header {
        kind: TransactionKind::Exchange,
        occurred_at: input.occurred_at.unwrap_or_else(Utc::now),
        description,
        note,
        category_id: None,
        tags,
        reverses_id: None,
        fx_rate: Some(fx_rate),
    };
    let id = post(&mut tx, workspace_id, &header, &postings).await?;

    let view = load_transaction(&mut tx, workspace_id, id, &currencies).await?;
    store_key(&mut tx, workspace_id, key, &view).await?;
    tx.commit().await?;
    Ok(Idempotent::Fresh(view))
}

/// Revierte una transacción: registra la transacción espejo (mismos importes,
/// lados contrarios), hereda categoría y etiquetas y marca la original como
/// `reversed`. Solo una vez: la segunda es un conflicto. Una reversión no se revierte.
pub async fn reverse_transaction(
    db: &PgPool,
    workspace_id: Uuid,
    key: Option<&IdempotencyKey>,
    id: Uuid,
    input: &ReverseTransaction,
) -> Result<Idempotent<TransactionView>, AppError> {
    let mut tx = db.begin().await?;
    let scope = format!("POST /finance/transactions/{id}/reverse");
    if let Some(stored) = claim_key(&mut tx, workspace_id, key, &scope, input).await? {
        return Ok(Idempotent::Replay(stored));
    }

    let note = validate_optional_text("note", input.note.as_deref(), NOTE_MAX)?;
    let original = repo::lock_transaction(&mut tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if parse_db(&original.kind, TransactionKind::parse)? == TransactionKind::Reversal {
        return Err(conflict(
            "a reversal cannot be reversed; record the movement again instead",
        ));
    }
    if parse_db(&original.status, TransactionStatus::parse)? == TransactionStatus::Reversed {
        return Err(conflict("the transaction was already reversed"));
    }

    let entries = repo::entries_for(&mut *tx, workspace_id, &[id]).await?;
    let postings = entries
        .iter()
        .map(|entry| {
            Ok(Posting {
                account: entry.ledger_account_id,
                side: parse_db(&entry.side, Side::parse)?,
                amount: entry.amount,
                currency: CurrencyCode::new(&entry.currency).map_err(AppError::internal)?,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let header = Header {
        kind: TransactionKind::Reversal,
        occurred_at: input.occurred_at.unwrap_or(original.occurred_at),
        description: original.description.as_ref().map(|text| {
            format!("Reversal: {text}")
                .chars()
                .take(DESCRIPTION_MAX)
                .collect()
        }),
        note,
        category_id: original.category_id,
        tags: original.tags.clone(),
        reverses_id: Some(id),
        fx_rate: None,
    };
    repo::mark_reversed(&mut *tx, workspace_id, id).await?;
    // La cabecera original está bloqueada: una reversión concurrente espera aquí
    // y después ve el estado `reversed`. `UNIQUE (reverses_id)` lo garantiza en la base.
    let reversal_id = post(&mut tx, workspace_id, &header, &plan_reversal(&postings)).await?;

    let currencies = Currencies::load(&mut *tx, workspace_id).await?;
    let view = load_transaction(&mut tx, workspace_id, reversal_id, &currencies).await?;
    store_key(&mut tx, workspace_id, key, &view).await?;
    tx.commit().await?;
    Ok(Idempotent::Fresh(view))
}

/// Una transacción con sus asientos.
pub async fn get_transaction(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<TransactionView, AppError> {
    let mut conn = db.acquire().await?;
    let currencies = Currencies::load(&mut *conn, workspace_id).await?;
    load_transaction(&mut conn, workspace_id, id, &currencies).await
}

/// Transacciones con filtros, ordenadas por `occurred_at` (descendente por defecto).
pub async fn list_transactions(
    db: &PgPool,
    workspace_id: Uuid,
    filter: &TransactionListFilter,
    page: &PageRequest,
) -> Result<Page<TransactionView>, AppError> {
    if let (Some(from), Some(to)) = (filter.from, filter.to)
        && from >= to
    {
        return Err(AppError::invalid_field("to", "must be later than from"));
    }
    let mut conn = db.acquire().await?;
    let ledger_account_id = match filter.account_id {
        Some(id) => Some(
            repo::find_account(&mut *conn, workspace_id, id)
                .await?
                .ok_or_else(|| AppError::invalid_field("account_id", "unknown account"))?
                .ledger_account_id,
        ),
        None => None,
    };
    let repo_filter = TransactionFilter {
        ledger_account_id,
        category_id: filter.category_id,
        kind: filter.kind.map(|kind| kind.as_str().to_owned()),
        status: filter.status.map(|status| status.as_str().to_owned()),
        from: filter.from,
        to: filter.to,
        descending: !filter.ascending,
    };
    let rows = repo::list_transactions(&mut *conn, workspace_id, &repo_filter, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.occurred_at,
        id: row.id,
    });
    let currencies = Currencies::load(&mut *conn, workspace_id).await?;
    let data = transaction_views(&mut conn, workspace_id, rows, &currencies).await?;
    Ok(Page { data, next_cursor })
}

/// Cambia metadatos (descripción, nota, categoría, etiquetas). Los importes, las
/// cuentas y la fecha no se editan: se corrigen con una reversión.
pub async fn update_transaction(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
    changes: &TransactionChanges,
) -> Result<TransactionView, AppError> {
    let mut tx = db.begin().await?;
    let row = repo::lock_transaction(&mut tx, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;

    let description = changes
        .description
        .as_ref()
        .map(|text| validate_optional_text("description", text.as_deref(), DESCRIPTION_MAX))
        .transpose()?;
    let note = changes
        .note
        .as_ref()
        .map(|text| validate_optional_text("note", text.as_deref(), NOTE_MAX))
        .transpose()?;
    let tags = changes.tags.as_deref().map(normalize_tags).transpose()?;
    // Una transacción revertida y su reversión se anulan dentro de la misma
    // categoría. Cambiar la de una sola dejaría +X en una y -X en otra y
    // falsearía los presupuestos, así que la categoría queda fija.
    let is_reversal = parse_db(&row.kind, TransactionKind::parse)? == TransactionKind::Reversal;
    let is_reversed =
        parse_db(&row.status, TransactionStatus::parse)? == TransactionStatus::Reversed;
    if changes.category_id.is_some() && (is_reversal || is_reversed) {
        return Err(AppError::Conflict {
            message: "The category of a reversed transaction or of a reversal cannot change."
                .to_owned(),
        });
    }
    let category_id = match changes.category_id {
        None => None,
        Some(None) => Some(None),
        Some(Some(category)) => {
            let kind = category_kind_for(&mut tx, workspace_id, &row).await?;
            Some(Some(
                matching_category(&mut *tx, workspace_id, category, kind).await?,
            ))
        }
    };

    repo::update_transaction_metadata(
        &mut *tx,
        workspace_id,
        id,
        description.as_ref().map(Option::as_deref),
        note.as_ref().map(Option::as_deref),
        category_id,
        tags.as_deref(),
    )
    .await?;
    let currencies = Currencies::load(&mut *tx, workspace_id).await?;
    let view = load_transaction(&mut tx, workspace_id, id, &currencies).await?;
    tx.commit().await?;
    Ok(view)
}

/// Tipo de categoría admitido por una transacción: el de su tipo o, en una
/// reversión, el de la transacción revertida.
async fn category_kind_for(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    row: &TransactionRow,
) -> Result<CategoryKind, AppError> {
    let kind = match parse_db(&row.kind, TransactionKind::parse)? {
        TransactionKind::Reversal => {
            let original_id = row.reverses_id.ok_or(AppError::NotFound)?;
            let original = repo::find_transaction(&mut *conn, workspace_id, original_id)
                .await?
                .ok_or(AppError::NotFound)?;
            parse_db(&original.kind, TransactionKind::parse)?
        }
        other => other,
    };
    match kind {
        TransactionKind::Income => Ok(CategoryKind::Income),
        TransactionKind::Expense => Ok(CategoryKind::Expense),
        _ => Err(AppError::invalid_field(
            "category_id",
            "only income and expense transactions have a category",
        )),
    }
}

// ----------------------------------------------------------- presupuestos

/// Crea un presupuesto para una categoría de gastos, un periodo y una divisa.
pub async fn create_budget(
    db: &PgPool,
    workspace_id: Uuid,
    input: &NewBudget,
) -> Result<BudgetView, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let (currency, _) = currencies.resolve("currency", &input.currency)?;
    let amount = validate_amount("amount", input.amount, currencies.scale(currency.as_str()))?;
    let category_id =
        matching_category(db, workspace_id, input.category_id, CategoryKind::Expense).await?;
    let row = repo::insert_budget(
        db,
        new_id(),
        workspace_id,
        category_id,
        input.period.as_str(),
        amount,
        currency.as_str(),
    )
    .await
    .map_err(|err| {
        unique_or(
            err,
            "a budget for this category, period and currency already exists",
        )
    })?;
    budget_view(row, &currencies)
}

/// Presupuestos del workspace, opcionalmente de una categoría.
pub async fn list_budgets(
    db: &PgPool,
    workspace_id: Uuid,
    category_id: Option<Uuid>,
    page: &PageRequest,
) -> Result<Page<BudgetView>, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let rows = repo::list_budgets(db, workspace_id, category_id, page).await?;
    let (rows, next_cursor) = split_page(rows, page.limit, |row| Cursor {
        created_at: row.created_at,
        id: row.id,
    });
    let data = rows
        .into_iter()
        .map(|row| budget_view(row, &currencies))
        .collect::<Result<_, _>>()?;
    Ok(Page { data, next_cursor })
}

/// Un presupuesto.
pub async fn get_budget(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<BudgetView, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let row = repo::find_budget(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    budget_view(row, &currencies)
}

/// Cambia el importe de un presupuesto.
pub async fn update_budget(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
    changes: &BudgetChanges,
) -> Result<BudgetView, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let current = repo::find_budget(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let amount = validate_amount(
        "amount",
        changes.amount,
        currencies.scale(&current.currency),
    )?;
    let row = repo::update_budget_amount(db, workspace_id, id, amount)
        .await?
        .ok_or(AppError::NotFound)?;
    budget_view(row, &currencies)
}

/// Borra un presupuesto.
pub async fn delete_budget(db: &PgPool, workspace_id: Uuid, id: Uuid) -> Result<(), AppError> {
    if repo::delete_budget(db, workspace_id, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

/// Gasto real frente al presupuesto en el periodo que contiene `at` (por defecto,
/// ahora). El periodo se corta en días locales de la zona del workspace.
pub async fn budget_status(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
    at: Option<DateTime<Utc>>,
) -> Result<BudgetStatusView, AppError> {
    let currencies = Currencies::load(db, workspace_id).await?;
    let row = repo::find_budget(db, workspace_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let period = parse_db(&row.period, BudgetPeriod::parse)?;
    let tz = identity::workspace_timezone(db, workspace_id).await?;
    let (start, end) = period.window(at.unwrap_or_else(Utc::now), tz);
    let spent =
        repo::spent_in_category(db, workspace_id, row.category_id, &row.currency, start, end)
            .await?;
    let remaining = row.amount - spent;
    Ok(BudgetStatusView {
        spent: currencies.fmt(spent, &row.currency),
        remaining: currencies.fmt(remaining, &row.currency),
        exceeded: spent > row.amount,
        period_start: start,
        period_end: end,
        timezone: tz.name().to_owned(),
        budget: budget_view(row, &currencies)?,
    })
}

// ---------------------------------------------------------------- informes

/// Ingresos y gastos por divisa en `[from, to)`. Las transferencias, los cambios
/// de divisa y los saldos iniciales no son ingreso ni gasto y no aparecen.
///
/// Cada límite es un instante exacto o un día local en la zona del workspace:
/// `from = 2026-01-01` empieza en la medianoche local de ese día y
/// `to = 2026-01-31` incluye el día entero.
pub async fn cashflow(
    db: &PgPool,
    workspace_id: Uuid,
    from: Option<DateOrInstant>,
    to: Option<DateOrInstant>,
) -> Result<CashflowView, AppError> {
    let tz = identity::workspace_timezone(db, workspace_id).await?;
    let from = from.map(|bound| bound.start(tz));
    let to = to.map(|bound| bound.end(tz));
    if let (Some(from), Some(to)) = (from, to)
        && from >= to
    {
        return Err(AppError::invalid_field("to", "must be later than from"));
    }
    let currencies = Currencies::load(db, workspace_id).await?;
    let lines = repo::cashflow(db, workspace_id, from, to)
        .await?
        .into_iter()
        .map(|row| CashflowLine {
            income: currencies.fmt(row.income, &row.currency),
            expense: currencies.fmt(row.expense, &row.currency),
            net: currencies.fmt(row.income - row.expense, &row.currency),
            currency: row.currency,
        })
        .collect();
    Ok(CashflowView {
        from,
        to,
        timezone: tz.name().to_owned(),
        currencies: lines,
    })
}

/// Meses que admite como máximo la serie mensual.
pub const CASHFLOW_MAX_MONTHS: usize = 24;

/// Flujo de caja por divisa y mes local, de `from` a `to` incluidos (24 meses
/// como máximo). Una sola consulta al ledger, sea cual sea el rango.
pub async fn cashflow_monthly(
    db: &PgPool,
    workspace_id: Uuid,
    from: YearMonth,
    to: YearMonth,
) -> Result<CashflowMonthlyView, AppError> {
    if to < from {
        return Err(AppError::invalid_field("to", "must be on or after from"));
    }
    let months = from.through(to, CASHFLOW_MAX_MONTHS);
    if months.len() > CASHFLOW_MAX_MONTHS {
        return Err(AppError::invalid_field(
            "to",
            &format!("the series covers at most {CASHFLOW_MAX_MONTHS} months"),
        ));
    }
    let tz = identity::workspace_timezone(db, workspace_id).await?;
    let starts: Vec<DateTime<Utc>> = months.iter().map(|month| month.start(tz)).collect();
    let end = to
        .next()
        .ok_or_else(|| AppError::invalid_field("to", "month out of range"))?
        .start(tz);
    let currencies = Currencies::load(db, workspace_id).await?;
    let rows = repo::cashflow_by_bucket(db, workspace_id, &starts, end).await?;

    let line = |currency: String, income: Decimal, expense: Decimal| CashflowLine {
        income: currencies.fmt(income, &currency),
        expense: currencies.fmt(expense, &currency),
        net: currencies.fmt(income - expense, &currency),
        currency,
    };
    let mut series: Vec<CashflowMonth> = months
        .iter()
        .map(|month| CashflowMonth {
            month: month.to_string(),
            currencies: Vec::new(),
        })
        .collect();
    let mut totals: BTreeMap<String, (Decimal, Decimal)> = BTreeMap::new();
    for row in rows {
        let total = totals.entry(row.currency.clone()).or_default();
        total.0 += row.income;
        total.1 += row.expense;
        if let Some(month) = usize::try_from(row.bucket)
            .ok()
            .and_then(|bucket| bucket.checked_sub(1))
            .and_then(|index| series.get_mut(index))
        {
            month
                .currencies
                .push(line(row.currency, row.income, row.expense));
        }
    }
    Ok(CashflowMonthlyView {
        from: from.to_string(),
        to: to.to_string(),
        timezone: tz.name().to_owned(),
        totals: totals
            .into_iter()
            .map(|(currency, (income, expense))| line(currency, income, expense))
            .collect(),
        months: series,
    })
}

/// Patrimonio (activos menos pasivos) por divisa en `at`. Con `target`, lo
/// convierte usando solo tipos registrados vigentes en `at` (directos o su
/// inverso); si falta alguno, el total es `null` y se listan las divisas sin tipo.
pub async fn net_worth(
    db: &PgPool,
    workspace_id: Uuid,
    at: Option<DateTime<Utc>>,
    target: Option<&str>,
) -> Result<NetWorthView, AppError> {
    let at = at.unwrap_or_else(Utc::now);
    let currencies = Currencies::load(db, workspace_id).await?;
    let target = target
        .map(|raw| currencies.resolve("target", raw).map(|(code, _)| code))
        .transpose()?;

    let rows = repo::net_worth(db, workspace_id, at).await?;
    let balances: BTreeMap<String, Decimal> = rows
        .into_iter()
        .map(|row| (row.currency, row.amount))
        .collect();
    let lines = balances
        .iter()
        .map(|(currency, amount)| BalanceLine {
            currency: currency.clone(),
            amount: currencies.fmt(*amount, currency),
        })
        .collect();

    let conversion = match target {
        None => None,
        Some(target) => {
            let target = target.as_str();
            let non_zero: BTreeMap<String, Decimal> = balances
                .into_iter()
                .filter(|(_, amount)| !amount.is_zero())
                .collect();
            let mut rates = BTreeMap::new();
            let mut used = Vec::new();
            for currency in non_zero.keys().filter(|code| code.as_str() != target) {
                if let Some(rate) =
                    repo::latest_rate(db, workspace_id, currency, target, at).await?
                {
                    rates.insert(currency.clone(), rate.rate);
                    used.push(RateUsed {
                        currency: currency.clone(),
                        rate: format_rate(rate.rate),
                        valid_at: rate.valid_at,
                        inverse: false,
                    });
                } else if let Some(rate) =
                    repo::latest_rate(db, workspace_id, target, currency, at).await?
                {
                    let inverse = Decimal::ONE.checked_div(rate.rate).ok_or_else(|| {
                        AppError::internal(std::io::Error::other("invalid stored rate"))
                    })?;
                    rates.insert(currency.clone(), inverse);
                    used.push(RateUsed {
                        currency: currency.clone(),
                        rate: format_rate(inverse),
                        valid_at: rate.valid_at,
                        inverse: true,
                    });
                }
            }
            let converted = convert_balances(&non_zero, target, &rates);
            Some(NetWorthConversion {
                target: target.to_owned(),
                total: converted.total.map(|total| currencies.fmt(total, target)),
                rates: used,
                missing_rates: converted.missing,
            })
        }
    };

    Ok(NetWorthView {
        at,
        balances: lines,
        conversion,
    })
}

// ------------------------------------------------------- fachada pública

/// Resumen de una transacción para enlazarla desde otros módulos sin leer las
/// tablas de Finance.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct TransactionSummary {
    /// Identificador.
    pub id: Uuid,
    /// Tipo.
    pub kind: TransactionKind,
    /// Estado.
    pub status: TransactionStatus,
    /// Cuándo ocurrió.
    pub occurred_at: DateTime<Utc>,
    /// Título para mostrar: la descripción o el tipo.
    pub title: String,
    /// Importes por divisa (total de débitos), por ejemplo `"12.50 USD"`.
    pub amounts: Vec<String>,
}

/// Resumen de una cuenta para enlazarla desde otros módulos.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct AccountSummary {
    /// Identificador.
    pub id: Uuid,
    /// Nombre.
    pub name: String,
    /// Tipo de cuenta.
    pub kind: AccountKind,
    /// Divisa.
    pub currency: String,
    /// `true` si está archivada.
    pub archived: bool,
}

/// Fachada para Projects y Pages: `Some` si la transacción existe en el
/// workspace, con un título para mostrar. Nunca ve otros workspaces.
pub async fn transaction_summary(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<Option<TransactionSummary>, AppError> {
    let mut conn = db.acquire().await?;
    Ok(transaction_summaries(&mut conn, workspace_id, &[id])
        .await?
        .into_iter()
        .next())
}

/// Fachada: resúmenes de varias transacciones del workspace con un número fijo
/// de consultas (cabeceras, asientos y divisas), sin importar cuántos ids haya.
/// Los ids ajenos o inexistentes se omiten. Orden: `occurred_at` descendente.
pub async fn transaction_summaries(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> Result<Vec<TransactionSummary>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let rows = repo::find_transactions(&mut *conn, workspace_id, ids).await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let found: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let currencies = Currencies::load(&mut *conn, workspace_id).await?;
    let mut debits: HashMap<Uuid, BTreeMap<String, Decimal>> = HashMap::new();
    for entry in repo::entries_for(&mut *conn, workspace_id, &found).await? {
        if entry.side == Side::Debit.as_str() {
            *debits
                .entry(entry.transaction_id)
                .or_default()
                .entry(entry.currency)
                .or_default() += entry.amount;
        }
    }
    rows.into_iter()
        .map(|row| {
            let kind = parse_db(&row.kind, TransactionKind::parse)?;
            let amounts = debits
                .get(&row.id)
                .map(|by_currency| {
                    by_currency
                        .iter()
                        .map(|(currency, amount)| {
                            format!("{} {currency}", currencies.fmt(*amount, currency))
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(TransactionSummary {
                id: row.id,
                kind,
                status: parse_db(&row.status, TransactionStatus::parse)?,
                occurred_at: row.occurred_at,
                title: row.description.unwrap_or_else(|| kind.as_str().to_owned()),
                amounts,
            })
        })
        .collect()
}

/// Referencia mínima a una transacción: lo necesario para validar un vínculo o
/// mostrar una mención, sin importes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransactionRef {
    /// Identificador.
    pub id: Uuid,
    /// Tipo.
    pub kind: TransactionKind,
    /// Estado.
    pub status: TransactionStatus,
    /// Cuándo ocurrió.
    pub occurred_at: DateTime<Utc>,
    /// Título para mostrar: la descripción o el tipo.
    pub title: String,
}

/// Fachada: referencias de varias transacciones del workspace en **una**
/// consulta. Acepta un pool, una conexión o una transacción SQL. Los ids ajenos
/// o inexistentes se omiten.
pub async fn transaction_refs(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> Result<Vec<TransactionRef>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    repo::transaction_refs(exec, workspace_id, ids)
        .await?
        .into_iter()
        .map(|row| {
            let kind = parse_db(&row.kind, TransactionKind::parse)?;
            Ok(TransactionRef {
                id: row.id,
                kind,
                status: parse_db(&row.status, TransactionStatus::parse)?,
                occurred_at: row.occurred_at,
                title: row.description.unwrap_or_else(|| kind.as_str().to_owned()),
            })
        })
        .collect()
}

/// Datos de una transacción para la economía de un proyecto (Analytics).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransactionEconomics {
    /// Identificador.
    pub id: Uuid,
    /// Tipo.
    pub kind: TransactionKind,
    /// Estado: una transacción `reversed` ya no cuenta.
    pub status: TransactionStatus,
    /// Cuándo ocurrió.
    pub occurred_at: DateTime<Utc>,
    /// Ingreso por divisa: créditos menos débitos en la cuenta de ingresos.
    pub income: BTreeMap<String, Decimal>,
    /// Gasto por divisa: débitos menos créditos en la cuenta de gastos.
    pub expense: BTreeMap<String, Decimal>,
}

/// Fachada para Analytics: tipo, estado, fecha e importes de ingresos y gastos
/// por divisa de varias transacciones del workspace, en **una** consulta (sin
/// N+1). Transferencias, cambios y aperturas devuelven mapas vacíos: no son
/// ingreso ni gasto. Los ids ajenos o inexistentes se omiten.
pub async fn transactions_for_economics(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> Result<Vec<TransactionEconomics>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut found: Vec<TransactionEconomics> = Vec::new();
    for row in repo::economics(exec, workspace_id, ids).await? {
        if found.last().is_none_or(|last| last.id != row.id) {
            found.push(TransactionEconomics {
                id: row.id,
                kind: parse_db(&row.kind, TransactionKind::parse)?,
                status: parse_db(&row.status, TransactionStatus::parse)?,
                occurred_at: row.occurred_at,
                income: BTreeMap::new(),
                expense: BTreeMap::new(),
            });
        }
        let (Some(current), Some(currency)) = (found.last_mut(), row.currency) else {
            continue;
        };
        if !row.income.is_zero() {
            current.income.insert(currency.clone(), row.income);
        }
        if !row.expense.is_zero() {
            current.expense.insert(currency, row.expense);
        }
    }
    Ok(found)
}

/// Fachada: decimales de cada divisa visible en el workspace (catálogo global o
/// propia). Los códigos desconocidos no aparecen en el resultado.
pub async fn currency_scales(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    codes: &[String],
) -> Result<BTreeMap<String, u32>, AppError> {
    if codes.is_empty() {
        return Ok(BTreeMap::new());
    }
    repo::currency_scales(exec, workspace_id, codes)
        .await?
        .into_iter()
        .map(|(code, scale)| Ok((code, u32::try_from(scale).map_err(AppError::internal)?)))
        .collect()
}

/// Fachada para Projects y Pages: `Some` si la cuenta existe en el workspace.
pub async fn account_summary(
    db: &PgPool,
    workspace_id: Uuid,
    id: Uuid,
) -> Result<Option<AccountSummary>, AppError> {
    let Some(row) = repo::find_account(db, workspace_id, id).await? else {
        return Ok(None);
    };
    Ok(Some(AccountSummary {
        id: row.id,
        name: row.name,
        kind: parse_db(&row.kind, AccountKind::parse)?,
        currency: row.currency,
        archived: row.archived_at.is_some(),
    }))
}

/// Fachada: varias cuentas del workspace en **una** consulta, sin calcular
/// saldos. Acepta un pool, una conexión o una transacción SQL. Los ids ajenos o
/// inexistentes se omiten.
pub async fn account_summaries(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> Result<Vec<AccountSummary>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    repo::account_refs(exec, workspace_id, ids)
        .await?
        .into_iter()
        .map(|row| {
            Ok(AccountSummary {
                id: row.id,
                name: row.name,
                kind: parse_db(&row.kind, AccountKind::parse)?,
                currency: row.currency,
                archived: row.archived_at.is_some(),
            })
        })
        .collect()
}

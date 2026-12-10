//! Acceso a datos de Finance. SQL explícito; toda consulta filtra por
//! `workspace_id` en el propio SQL. Los importes se leen con `trim_scale` para
//! que `NUMERIC(38,18)` quepa en `Decimal` sin arrastrar 18 decimales de ceros.

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use sqlx::{FromRow, PgConnection, PgExecutor};
use uuid::Uuid;

use crate::shared::pagination::PageRequest;

/// `true` si el error es una violación de unicidad de PostgreSQL (SQLSTATE 23505).
pub(crate) fn is_unique_violation(err: &sqlx::Error) -> bool {
    err.as_database_error()
        .and_then(|db| db.code())
        .is_some_and(|code| code == "23505")
}

// ------------------------------------------------------------------- filas

#[derive(Debug, Clone, FromRow)]
pub(crate) struct CurrencyRow {
    pub workspace_id: Option<Uuid>,
    pub code: String,
    pub name: String,
    pub kind: String,
    pub scale: i16,
    pub created_at: DateTime<Utc>,
    pub id: Uuid,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct RateRow {
    pub id: Uuid,
    pub base: String,
    pub quote: String,
    pub rate: Decimal,
    pub valid_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct AccountRow {
    pub id: Uuid,
    pub ledger_account_id: Uuid,
    pub name: String,
    pub kind: String,
    pub currency: String,
    pub archived_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    /// Débitos menos créditos de su cuenta contable.
    pub debit_balance: Decimal,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct CategoryRow {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct TransactionRow {
    pub id: Uuid,
    pub kind: String,
    pub status: String,
    pub occurred_at: DateTime<Utc>,
    pub description: Option<String>,
    pub note: Option<String>,
    pub category_id: Option<Uuid>,
    pub tags: Vec<String>,
    pub reverses_id: Option<Uuid>,
    pub reversed_by_id: Option<Uuid>,
    pub fx_rate: Option<Decimal>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct EntryRow {
    pub id: Uuid,
    pub transaction_id: Uuid,
    pub ledger_account_id: Uuid,
    pub ledger_kind: String,
    pub account_id: Option<Uuid>,
    pub side: String,
    pub amount: Decimal,
    pub currency: String,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct BudgetRow {
    pub id: Uuid,
    pub category_id: Uuid,
    pub period: String,
    pub amount: Decimal,
    pub currency: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct CashflowRow {
    pub currency: String,
    pub income: Decimal,
    pub expense: Decimal,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct BucketCashflowRow {
    /// Tramo, empezando en 1.
    pub bucket: i32,
    pub currency: String,
    pub income: Decimal,
    pub expense: Decimal,
}

#[derive(Debug, Clone, FromRow)]
pub(crate) struct BalanceRow {
    pub currency: String,
    pub amount: Decimal,
}

// ----------------------------------------------------------------- divisas

macro_rules! currency_columns {
    () => {
        "id, workspace_id, code, name, kind, scale, created_at"
    };
}

/// Divisas visibles en el workspace (globales y propias), por `(created_at, id)`.
pub(crate) async fn list_currencies(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    page: &PageRequest,
) -> sqlx::Result<Vec<CurrencyRow>> {
    sqlx::query_as::<_, CurrencyRow>(concat!(
        "SELECT ",
        currency_columns!(),
        " FROM currencies
          WHERE (workspace_id IS NULL OR workspace_id = $1)
            AND ($2::timestamptz IS NULL OR (created_at, id) > ($2, $3::uuid))
          ORDER BY created_at, id
          LIMIT $4"
    ))
    .bind(workspace_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Todas las divisas visibles en el workspace, sin paginar (para escalas).
pub(crate) async fn visible_currencies(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
) -> sqlx::Result<Vec<CurrencyRow>> {
    sqlx::query_as::<_, CurrencyRow>(concat!(
        "SELECT ",
        currency_columns!(),
        " FROM currencies
          WHERE workspace_id IS NULL OR workspace_id = $1"
    ))
    .bind(workspace_id)
    .fetch_all(exec)
    .await
}

pub(crate) async fn insert_currency(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    code: &str,
    name: &str,
    kind: &str,
    scale: i16,
) -> sqlx::Result<CurrencyRow> {
    sqlx::query_as::<_, CurrencyRow>(concat!(
        "INSERT INTO currencies (id, workspace_id, code, name, kind, scale)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ",
        currency_columns!()
    ))
    .bind(id)
    .bind(workspace_id)
    .bind(code)
    .bind(name)
    .bind(kind)
    .bind(scale)
    .fetch_one(exec)
    .await
}

// --------------------------------------------------------- tipos de cambio

macro_rules! rate_columns {
    () => {
        "id, base, quote, trim_scale(rate) AS rate, valid_at, created_at"
    };
}

pub(crate) async fn insert_rate(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    base: &str,
    quote: &str,
    rate: Decimal,
    valid_at: DateTime<Utc>,
) -> sqlx::Result<RateRow> {
    sqlx::query_as::<_, RateRow>(concat!(
        "INSERT INTO exchange_rates (id, workspace_id, base, quote, rate, valid_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ",
        rate_columns!()
    ))
    .bind(id)
    .bind(workspace_id)
    .bind(base)
    .bind(quote)
    .bind(rate)
    .bind(valid_at)
    .fetch_one(exec)
    .await
}

pub(crate) async fn list_rates(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    base: Option<&str>,
    quote: Option<&str>,
    page: &PageRequest,
) -> sqlx::Result<Vec<RateRow>> {
    sqlx::query_as::<_, RateRow>(concat!(
        "SELECT ",
        rate_columns!(),
        " FROM exchange_rates
          WHERE workspace_id = $1
            AND ($2::text IS NULL OR base = $2)
            AND ($3::text IS NULL OR quote = $3)
            AND ($4::timestamptz IS NULL OR (created_at, id) > ($4, $5::uuid))
          ORDER BY created_at, id
          LIMIT $6"
    ))
    .bind(workspace_id)
    .bind(base)
    .bind(quote)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Tipo vigente en `at` para el par exacto `base -> quote`.
pub(crate) async fn latest_rate(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    base: &str,
    quote: &str,
    at: DateTime<Utc>,
) -> sqlx::Result<Option<RateRow>> {
    sqlx::query_as::<_, RateRow>(concat!(
        "SELECT ",
        rate_columns!(),
        " FROM exchange_rates
          WHERE workspace_id = $1 AND base = $2 AND quote = $3 AND valid_at <= $4
          ORDER BY valid_at DESC
          LIMIT 1"
    ))
    .bind(workspace_id)
    .bind(base)
    .bind(quote)
    .bind(at)
    .fetch_optional(exec)
    .await
}

// -------------------------------------------------------- cuentas contables

pub(crate) async fn insert_ledger_account(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    kind: &str,
    currency: &str,
    name: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO ledger_accounts (id, workspace_id, kind, currency, name)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(kind)
    .bind(currency)
    .bind(name)
    .execute(exec)
    .await
    .map(|_| ())
}

/// Cuenta de sistema (`income`, `expense`, `equity` o `conversion`) de una
/// divisa. Se crea la primera vez que hace falta.
pub(crate) async fn system_account(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    kind: &str,
    currency: &str,
) -> sqlx::Result<Uuid> {
    sqlx::query(
        "INSERT INTO ledger_accounts (id, workspace_id, kind, currency, name)
         VALUES ($1, $2, $3, $4, $3 || ' ' || $4)
         ON CONFLICT (workspace_id, kind, currency)
             WHERE kind IN ('income', 'expense', 'equity', 'conversion')
         DO NOTHING",
    )
    .bind(crate::shared::ids::new_id())
    .bind(workspace_id)
    .bind(kind)
    .bind(currency)
    .execute(&mut *conn)
    .await?;
    sqlx::query_scalar(
        "SELECT id FROM ledger_accounts
          WHERE workspace_id = $1 AND kind = $2 AND currency = $3",
    )
    .bind(workspace_id)
    .bind(kind)
    .bind(currency)
    .fetch_one(&mut *conn)
    .await
}

/// `true` si la cuenta contable tiene algún asiento.
pub(crate) async fn ledger_account_has_entries(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ledger_account_id: Uuid,
) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM ledger_entries
                         WHERE workspace_id = $1 AND ledger_account_id = $2)",
    )
    .bind(workspace_id)
    .bind(ledger_account_id)
    .fetch_one(exec)
    .await
}

// ------------------------------------------------------ cuentas del usuario

macro_rules! account_select {
    () => {
        "
    SELECT a.id, a.ledger_account_id, a.name, a.kind, a.currency, a.archived_at,
           a.created_at, a.updated_at,
           COALESCE((SELECT trim_scale(sum(CASE e.side WHEN 'debit' THEN e.amount ELSE -e.amount END))
                       FROM ledger_entries e
                      WHERE e.workspace_id = a.workspace_id
                        AND e.ledger_account_id = a.ledger_account_id), 0) AS debit_balance
      FROM financial_accounts a"
    };
}

pub(crate) async fn insert_account(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    ledger_account_id: Uuid,
    name: &str,
    kind: &str,
    currency: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO financial_accounts (id, workspace_id, ledger_account_id, name, kind, currency)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(ledger_account_id)
    .bind(name)
    .bind(kind)
    .bind(currency)
    .execute(exec)
    .await
    .map(|_| ())
}

pub(crate) async fn find_account(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<AccountRow>> {
    sqlx::query_as::<_, AccountRow>(concat!(
        account_select!(),
        " WHERE a.workspace_id = $1 AND a.id = $2"
    ))
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(exec)
    .await
}

/// Cuenta bloqueada (`FOR UPDATE`) para registrar un movimiento o borrarla sin carreras.
pub(crate) async fn lock_account(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<AccountRow>> {
    let locked: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM financial_accounts WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
    )
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    match locked {
        Some(id) => find_account(&mut *conn, workspace_id, id).await,
        None => Ok(None),
    }
}

pub(crate) async fn list_accounts(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    include_archived: bool,
    page: &PageRequest,
) -> sqlx::Result<Vec<AccountRow>> {
    sqlx::query_as::<_, AccountRow>(concat!(
        account_select!(),
        "
          WHERE a.workspace_id = $1
            AND ($2 OR a.archived_at IS NULL)
            AND ($3::timestamptz IS NULL OR (a.created_at, a.id) > ($3, $4::uuid))
          ORDER BY a.created_at, a.id
          LIMIT $5"
    ))
    .bind(workspace_id)
    .bind(include_archived)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

/// Cambia nombre y/o archivado. `archived`: `Some(true)` archiva (si no lo
/// estaba), `Some(false)` desarchiva, `None` no cambia.
pub(crate) async fn update_account(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    name: Option<&str>,
    archived: Option<bool>,
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE financial_accounts
            SET name = COALESCE($3, name),
                archived_at = CASE
                    WHEN $4::bool IS NULL THEN archived_at
                    WHEN $4 THEN COALESCE(archived_at, now())
                    ELSE NULL END,
                updated_at = now()
          WHERE workspace_id = $1 AND id = $2",
    )
    .bind(workspace_id)
    .bind(id)
    .bind(name)
    .bind(archived)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

/// Borra la cuenta y su cuenta contable. Solo se llama si no tiene asientos.
pub(crate) async fn delete_account(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
    ledger_account_id: Uuid,
) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM financial_accounts WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM ledger_accounts WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(ledger_account_id)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

// --------------------------------------------------------------- categorías

macro_rules! category_columns {
    () => {
        "id, name, kind, created_at, updated_at"
    };
}

pub(crate) async fn insert_category(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    name: &str,
    kind: &str,
) -> sqlx::Result<CategoryRow> {
    sqlx::query_as::<_, CategoryRow>(concat!(
        "INSERT INTO categories (id, workspace_id, name, kind) VALUES ($1, $2, $3, $4)
         RETURNING ",
        category_columns!()
    ))
    .bind(id)
    .bind(workspace_id)
    .bind(name)
    .bind(kind)
    .fetch_one(exec)
    .await
}

pub(crate) async fn find_category(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<CategoryRow>> {
    sqlx::query_as::<_, CategoryRow>(concat!(
        "SELECT ",
        category_columns!(),
        " FROM categories WHERE workspace_id = $1 AND id = $2"
    ))
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(exec)
    .await
}

pub(crate) async fn list_categories(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    kind: Option<&str>,
    page: &PageRequest,
) -> sqlx::Result<Vec<CategoryRow>> {
    sqlx::query_as::<_, CategoryRow>(concat!(
        "SELECT ",
        category_columns!(),
        " FROM categories
          WHERE workspace_id = $1
            AND ($2::text IS NULL OR kind = $2)
            AND ($3::timestamptz IS NULL OR (created_at, id) > ($3, $4::uuid))
          ORDER BY created_at, id
          LIMIT $5"
    ))
    .bind(workspace_id)
    .bind(kind)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

pub(crate) async fn rename_category(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    name: &str,
) -> sqlx::Result<Option<CategoryRow>> {
    sqlx::query_as::<_, CategoryRow>(concat!(
        "UPDATE categories SET name = $3, updated_at = now()
          WHERE workspace_id = $1 AND id = $2
          RETURNING ",
        category_columns!()
    ))
    .bind(workspace_id)
    .bind(id)
    .bind(name)
    .fetch_optional(exec)
    .await
}

pub(crate) async fn delete_category(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM categories WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|result| result.rows_affected())
}

// ------------------------------------------------------------ transacciones

macro_rules! transaction_select {
    () => {
        "
    SELECT t.id, t.kind, t.status, t.occurred_at, t.description, t.note, t.category_id,
           t.tags, t.reverses_id, r.id AS reversed_by_id, trim_scale(t.fx_rate) AS fx_rate,
           t.created_at, t.updated_at
      FROM transactions t
      LEFT JOIN transactions r ON r.workspace_id = t.workspace_id AND r.reverses_id = t.id"
    };
}

/// Cabecera nueva. Los asientos se insertan después en la misma transacción.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn insert_transaction(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    kind: &str,
    occurred_at: DateTime<Utc>,
    description: Option<&str>,
    note: Option<&str>,
    category_id: Option<Uuid>,
    tags: &[String],
    reverses_id: Option<Uuid>,
    fx_rate: Option<Decimal>,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO transactions
             (id, workspace_id, kind, occurred_at, description, note, category_id, tags,
              reverses_id, fx_rate)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(kind)
    .bind(occurred_at)
    .bind(description)
    .bind(note)
    .bind(category_id)
    .bind(tags)
    .bind(reverses_id)
    .bind(fx_rate)
    .execute(exec)
    .await
    .map(|_| ())
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn insert_entry(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    transaction_id: Uuid,
    ledger_account_id: Uuid,
    side: &str,
    amount: Decimal,
    currency: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO ledger_entries
             (id, workspace_id, transaction_id, ledger_account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(id)
    .bind(workspace_id)
    .bind(transaction_id)
    .bind(ledger_account_id)
    .bind(side)
    .bind(amount)
    .bind(currency)
    .execute(exec)
    .await
    .map(|_| ())
}

pub(crate) async fn find_transaction(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<TransactionRow>> {
    sqlx::query_as::<_, TransactionRow>(concat!(
        transaction_select!(),
        " WHERE t.workspace_id = $1 AND t.id = $2"
    ))
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(exec)
    .await
}

/// Bloquea la cabecera (`FOR UPDATE`) para revertirla sin carreras.
pub(crate) async fn lock_transaction(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<TransactionRow>> {
    let locked: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM transactions WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
    )
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    match locked {
        Some(id) => find_transaction(&mut *conn, workspace_id, id).await,
        None => Ok(None),
    }
}

/// Asientos de varias transacciones, con la cuenta del usuario si la hay.
pub(crate) async fn entries_for(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    transaction_ids: &[Uuid],
) -> sqlx::Result<Vec<EntryRow>> {
    sqlx::query_as::<_, EntryRow>(
        "SELECT e.id, e.transaction_id, e.ledger_account_id, l.kind AS ledger_kind,
                a.id AS account_id, e.side, trim_scale(e.amount) AS amount, e.currency
           FROM ledger_entries e
           JOIN ledger_accounts l ON l.workspace_id = e.workspace_id AND l.id = e.ledger_account_id
           LEFT JOIN financial_accounts a
                  ON a.workspace_id = e.workspace_id AND a.ledger_account_id = e.ledger_account_id
          WHERE e.workspace_id = $1 AND e.transaction_id = ANY($2)
          ORDER BY e.transaction_id, e.id",
    )
    .bind(workspace_id)
    .bind(transaction_ids)
    .fetch_all(exec)
    .await
}

// ------------------------------------------- consultas en lote para fachadas

/// Varias cabeceras del workspace a la vez; los ids ajenos o inexistentes se omiten.
pub(crate) async fn find_transactions(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<TransactionRow>> {
    sqlx::query_as::<_, TransactionRow>(concat!(
        transaction_select!(),
        " WHERE t.workspace_id = $1 AND t.id = ANY($2)
          ORDER BY t.occurred_at DESC, t.id DESC"
    ))
    .bind(workspace_id)
    .bind(ids)
    .fetch_all(exec)
    .await
}

/// Cabecera mínima de una transacción para resolver referencias.
#[derive(Debug, Clone, FromRow)]
pub(crate) struct TransactionRefRow {
    pub id: Uuid,
    pub kind: String,
    pub status: String,
    pub occurred_at: DateTime<Utc>,
    pub description: Option<String>,
}

/// Cabeceras mínimas de varias transacciones del workspace, en una consulta.
pub(crate) async fn transaction_refs(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<TransactionRefRow>> {
    sqlx::query_as::<_, TransactionRefRow>(
        "SELECT id, kind, status, occurred_at, description
           FROM transactions
          WHERE workspace_id = $1 AND id = ANY($2)
          ORDER BY id",
    )
    .bind(workspace_id)
    .bind(ids)
    .fetch_all(exec)
    .await
}

/// Una fila por transacción y divisa de ingresos o gastos. Las transacciones sin
/// asientos en cuentas de ingresos o gastos (transferencias, cambios, aperturas)
/// aparecen una vez con `currency` nula.
#[derive(Debug, Clone, FromRow)]
pub(crate) struct EconomicsRow {
    pub id: Uuid,
    pub kind: String,
    pub status: String,
    pub occurred_at: DateTime<Utc>,
    pub currency: Option<String>,
    /// Créditos menos débitos en la cuenta de ingresos de la divisa.
    pub income: Decimal,
    /// Débitos menos créditos en la cuenta de gastos de la divisa.
    pub expense: Decimal,
}

/// Ingresos y gastos por divisa de varias transacciones del workspace, en una
/// sola consulta (mismo criterio que [`cashflow`]).
pub(crate) async fn economics(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<EconomicsRow>> {
    sqlx::query_as::<_, EconomicsRow>(
        "SELECT t.id, t.kind, t.status, t.occurred_at, x.currency,
                COALESCE(x.income, 0) AS income, COALESCE(x.expense, 0) AS expense
           FROM transactions t
           LEFT JOIN (
                SELECT e.transaction_id, e.currency,
                       COALESCE(trim_scale(sum(CASE WHEN l.kind = 'income'
                           THEN (CASE e.side WHEN 'credit' THEN e.amount ELSE -e.amount END) END)), 0)
                           AS income,
                       COALESCE(trim_scale(sum(CASE WHEN l.kind = 'expense'
                           THEN (CASE e.side WHEN 'debit' THEN e.amount ELSE -e.amount END) END)), 0)
                           AS expense
                  FROM ledger_entries e
                  JOIN ledger_accounts l
                    ON l.workspace_id = e.workspace_id AND l.id = e.ledger_account_id
                 WHERE e.workspace_id = $1 AND e.transaction_id = ANY($2)
                   AND l.kind IN ('income', 'expense')
                 GROUP BY e.transaction_id, e.currency
           ) x ON x.transaction_id = t.id
          WHERE t.workspace_id = $1 AND t.id = ANY($2)
          ORDER BY t.id, x.currency",
    )
    .bind(workspace_id)
    .bind(ids)
    .fetch_all(exec)
    .await
}

/// Datos mínimos de una cuenta del usuario, sin saldo.
#[derive(Debug, Clone, FromRow)]
pub(crate) struct AccountRefRow {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub currency: String,
    pub archived_at: Option<DateTime<Utc>>,
}

/// Varias cuentas del workspace en una consulta, sin calcular saldos.
pub(crate) async fn account_refs(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    ids: &[Uuid],
) -> sqlx::Result<Vec<AccountRefRow>> {
    sqlx::query_as::<_, AccountRefRow>(
        "SELECT id, name, kind, currency, archived_at
           FROM financial_accounts
          WHERE workspace_id = $1 AND id = ANY($2)
          ORDER BY id",
    )
    .bind(workspace_id)
    .bind(ids)
    .fetch_all(exec)
    .await
}

/// Decimales de las divisas visibles en el workspace con esos códigos.
pub(crate) async fn currency_scales(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    codes: &[String],
) -> sqlx::Result<Vec<(String, i16)>> {
    sqlx::query_as::<_, (String, i16)>(
        "SELECT code, scale
           FROM currencies
          WHERE (workspace_id IS NULL OR workspace_id = $1) AND code = ANY($2)",
    )
    .bind(workspace_id)
    .bind(codes)
    .fetch_all(exec)
    .await
}

/// Filtros del listado de transacciones.
#[derive(Debug, Clone, Default)]
pub(crate) struct TransactionFilter {
    pub ledger_account_id: Option<Uuid>,
    pub category_id: Option<Uuid>,
    pub kind: Option<String>,
    pub status: Option<String>,
    pub from: Option<DateTime<Utc>>,
    pub to: Option<DateTime<Utc>>,
    /// Orden por `occurred_at` descendente (por defecto) o ascendente.
    pub descending: bool,
}

/// Página de transacciones por `(occurred_at, id)`.
pub(crate) async fn list_transactions(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    filter: &TransactionFilter,
    page: &PageRequest,
) -> sqlx::Result<Vec<TransactionRow>> {
    macro_rules! list_sql {
        ($cmp:literal, $dir:literal) => {
            concat!(
                transaction_select!(),
                "
          WHERE t.workspace_id = $1
            AND ($2::uuid IS NULL OR EXISTS (
                    SELECT 1 FROM ledger_entries e
                     WHERE e.workspace_id = t.workspace_id AND e.transaction_id = t.id
                       AND e.ledger_account_id = $2))
            AND ($3::uuid IS NULL OR t.category_id = $3)
            AND ($4::text IS NULL OR t.kind = $4)
            AND ($5::text IS NULL OR t.status = $5)
            AND ($6::timestamptz IS NULL OR t.occurred_at >= $6)
            AND ($7::timestamptz IS NULL OR t.occurred_at < $7)
            AND ($8::timestamptz IS NULL OR (t.occurred_at, t.id) ",
                $cmp,
                " ($8, $9::uuid))
          ORDER BY t.occurred_at ",
                $dir,
                ", t.id ",
                $dir,
                "
          LIMIT $10"
            )
        };
    }
    // Dos consultas literales: el orden nunca se arma con texto del cliente.
    let sql = if filter.descending {
        list_sql!("<", "DESC")
    } else {
        list_sql!(">", "ASC")
    };
    sqlx::query_as::<_, TransactionRow>(sql)
        .bind(workspace_id)
        .bind(filter.ledger_account_id)
        .bind(filter.category_id)
        .bind(filter.kind.as_deref())
        .bind(filter.status.as_deref())
        .bind(filter.from)
        .bind(filter.to)
        .bind(page.after_created_at())
        .bind(page.after_id())
        .bind(page.fetch_limit())
        .fetch_all(exec)
        .await
}

/// Cambia solo metadatos. `None` deja el valor; `Some(None)` lo borra.
pub(crate) async fn update_transaction_metadata(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    description: Option<Option<&str>>,
    note: Option<Option<&str>>,
    category_id: Option<Option<Uuid>>,
    tags: Option<&[String]>,
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE transactions
            SET description = CASE WHEN $3 THEN $4 ELSE description END,
                note        = CASE WHEN $5 THEN $6 ELSE note END,
                category_id = CASE WHEN $7 THEN $8::uuid ELSE category_id END,
                tags        = COALESCE($9, tags),
                updated_at  = now()
          WHERE workspace_id = $1 AND id = $2",
    )
    .bind(workspace_id)
    .bind(id)
    .bind(description.is_some())
    .bind(description.flatten())
    .bind(note.is_some())
    .bind(note.flatten())
    .bind(category_id.is_some())
    .bind(category_id.flatten())
    .bind(tags)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

pub(crate) async fn mark_reversed(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE transactions SET status = 'reversed', updated_at = now()
          WHERE workspace_id = $1 AND id = $2 AND status = 'posted'",
    )
    .bind(workspace_id)
    .bind(id)
    .execute(exec)
    .await
    .map(|result| result.rows_affected())
}

// ------------------------------------------------------------- presupuestos

macro_rules! budget_columns {
    () => {
        "id, category_id, period, trim_scale(amount) AS amount, currency, created_at, updated_at"
    };
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn insert_budget(
    exec: impl PgExecutor<'_>,
    id: Uuid,
    workspace_id: Uuid,
    category_id: Uuid,
    period: &str,
    amount: Decimal,
    currency: &str,
) -> sqlx::Result<BudgetRow> {
    sqlx::query_as::<_, BudgetRow>(concat!(
        "INSERT INTO budgets (id, workspace_id, category_id, period, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ",
        budget_columns!()
    ))
    .bind(id)
    .bind(workspace_id)
    .bind(category_id)
    .bind(period)
    .bind(amount)
    .bind(currency)
    .fetch_one(exec)
    .await
}

pub(crate) async fn find_budget(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<BudgetRow>> {
    sqlx::query_as::<_, BudgetRow>(concat!(
        "SELECT ",
        budget_columns!(),
        " FROM budgets WHERE workspace_id = $1 AND id = $2"
    ))
    .bind(workspace_id)
    .bind(id)
    .fetch_optional(exec)
    .await
}

pub(crate) async fn list_budgets(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    category_id: Option<Uuid>,
    page: &PageRequest,
) -> sqlx::Result<Vec<BudgetRow>> {
    sqlx::query_as::<_, BudgetRow>(concat!(
        "SELECT ",
        budget_columns!(),
        " FROM budgets
          WHERE workspace_id = $1
            AND ($2::uuid IS NULL OR category_id = $2)
            AND ($3::timestamptz IS NULL OR (created_at, id) > ($3, $4::uuid))
          ORDER BY created_at, id
          LIMIT $5"
    ))
    .bind(workspace_id)
    .bind(category_id)
    .bind(page.after_created_at())
    .bind(page.after_id())
    .bind(page.fetch_limit())
    .fetch_all(exec)
    .await
}

pub(crate) async fn update_budget_amount(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
    amount: Decimal,
) -> sqlx::Result<Option<BudgetRow>> {
    sqlx::query_as::<_, BudgetRow>(concat!(
        "UPDATE budgets SET amount = $3, updated_at = now()
          WHERE workspace_id = $1 AND id = $2
          RETURNING ",
        budget_columns!()
    ))
    .bind(workspace_id)
    .bind(id)
    .bind(amount)
    .fetch_optional(exec)
    .await
}

pub(crate) async fn delete_budget(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM budgets WHERE workspace_id = $1 AND id = $2")
        .bind(workspace_id)
        .bind(id)
        .execute(exec)
        .await
        .map(|result| result.rows_affected())
}

/// Gasto neto (débitos menos créditos en la cuenta de gastos) de una categoría
/// y divisa en `[from, to)`. Las reversiones heredan la categoría y lo restan.
pub(crate) async fn spent_in_category(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    category_id: Uuid,
    currency: &str,
    from: DateTime<Utc>,
    to: DateTime<Utc>,
) -> sqlx::Result<Decimal> {
    sqlx::query_scalar(
        "SELECT COALESCE(trim_scale(sum(CASE e.side WHEN 'debit' THEN e.amount ELSE -e.amount END)), 0)
           FROM ledger_entries e
           JOIN ledger_accounts l ON l.workspace_id = e.workspace_id AND l.id = e.ledger_account_id
           JOIN transactions t ON t.workspace_id = e.workspace_id AND t.id = e.transaction_id
          WHERE e.workspace_id = $1 AND l.kind = 'expense' AND e.currency = $3
            AND t.category_id = $2 AND t.occurred_at >= $4 AND t.occurred_at < $5",
    )
    .bind(workspace_id)
    .bind(category_id)
    .bind(currency)
    .bind(from)
    .bind(to)
    .fetch_one(exec)
    .await
}

// ------------------------------------------------------------------ informes

/// Ingresos y gastos netos por divisa en `[from, to)`. Solo cuentan las cuentas
/// de ingresos y gastos, así que transferencias, cambios y aperturas no aparecen.
pub(crate) async fn cashflow(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    from: Option<DateTime<Utc>>,
    to: Option<DateTime<Utc>>,
) -> sqlx::Result<Vec<CashflowRow>> {
    sqlx::query_as::<_, CashflowRow>(
        "SELECT e.currency,
                COALESCE(trim_scale(sum(CASE WHEN l.kind = 'income'
                    THEN (CASE e.side WHEN 'credit' THEN e.amount ELSE -e.amount END) END)), 0) AS income,
                COALESCE(trim_scale(sum(CASE WHEN l.kind = 'expense'
                    THEN (CASE e.side WHEN 'debit' THEN e.amount ELSE -e.amount END) END)), 0) AS expense
           FROM ledger_entries e
           JOIN ledger_accounts l ON l.workspace_id = e.workspace_id AND l.id = e.ledger_account_id
           JOIN transactions t ON t.workspace_id = e.workspace_id AND t.id = e.transaction_id
          WHERE e.workspace_id = $1 AND l.kind IN ('income', 'expense')
            AND ($2::timestamptz IS NULL OR t.occurred_at >= $2)
            AND ($3::timestamptz IS NULL OR t.occurred_at < $3)
          GROUP BY e.currency
          ORDER BY e.currency",
    )
    .bind(workspace_id)
    .bind(from)
    .bind(to)
    .fetch_all(exec)
    .await
}

/// [`cashflow`] repartido en tramos consecutivos con una sola consulta.
/// `starts` son los inicios de cada tramo, ordenados, y `end` el fin del último.
pub(crate) async fn cashflow_by_bucket(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    starts: &[DateTime<Utc>],
    end: DateTime<Utc>,
) -> sqlx::Result<Vec<BucketCashflowRow>> {
    sqlx::query_as::<_, BucketCashflowRow>(
        "SELECT width_bucket(t.occurred_at, $2::timestamptz[]) AS bucket, e.currency,
                COALESCE(trim_scale(sum(CASE WHEN l.kind = 'income'
                    THEN (CASE e.side WHEN 'credit' THEN e.amount ELSE -e.amount END) END)), 0) AS income,
                COALESCE(trim_scale(sum(CASE WHEN l.kind = 'expense'
                    THEN (CASE e.side WHEN 'debit' THEN e.amount ELSE -e.amount END) END)), 0) AS expense
           FROM ledger_entries e
           JOIN ledger_accounts l ON l.workspace_id = e.workspace_id AND l.id = e.ledger_account_id
           JOIN transactions t ON t.workspace_id = e.workspace_id AND t.id = e.transaction_id
          WHERE e.workspace_id = $1 AND l.kind IN ('income', 'expense')
            AND t.occurred_at >= ($2::timestamptz[])[1]
            AND t.occurred_at < $3
          GROUP BY 1, e.currency
          ORDER BY 1, e.currency",
    )
    .bind(workspace_id)
    .bind(starts)
    .bind(end)
    .fetch_all(exec)
    .await
}

/// Patrimonio por divisa en `at`: débitos menos créditos de activos y pasivos
/// (los pasivos restan solos porque su saldo es acreedor).
pub(crate) async fn net_worth(
    exec: impl PgExecutor<'_>,
    workspace_id: Uuid,
    at: DateTime<Utc>,
) -> sqlx::Result<Vec<BalanceRow>> {
    sqlx::query_as::<_, BalanceRow>(
        "SELECT e.currency,
                trim_scale(sum(CASE e.side WHEN 'debit' THEN e.amount ELSE -e.amount END)) AS amount
           FROM ledger_entries e
           JOIN ledger_accounts l ON l.workspace_id = e.workspace_id AND l.id = e.ledger_account_id
           JOIN transactions t ON t.workspace_id = e.workspace_id AND t.id = e.transaction_id
          WHERE e.workspace_id = $1 AND l.kind IN ('asset', 'liability') AND t.occurred_at <= $2
          GROUP BY e.currency
          ORDER BY e.currency",
    )
    .bind(workspace_id)
    .bind(at)
    .fetch_all(exec)
    .await
}

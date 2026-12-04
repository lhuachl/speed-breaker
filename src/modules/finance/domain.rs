//! Reglas puras de Finance: tipos del ledger, validación de importes, planes de
//! asientos de cada operación, ventanas de presupuesto y conversión del
//! patrimonio. Sin acceso a base de datos ni a red.

use std::collections::BTreeMap;

use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use rust_decimal::{Decimal, RoundingStrategy};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::shared::errors::AppError;
use crate::shared::money::CurrencyCode;
use crate::shared::time::{Tz, local_date, local_day_start};

/// Mayor importe aceptado en un asiento (10^15). Deja margen a las sumas dentro
/// de `NUMERIC(38,18)` y de `Decimal`.
pub const MAX_AMOUNT: Decimal = Decimal::from_parts(0xA4C6_8000, 0x0003_8D7E, 0, false, 0);
/// Decimales máximos de un importe o un tipo de cambio (`NUMERIC(38,18)`).
pub const MAX_SCALE: u32 = 18;

/// Define un enum de texto con su nombre en la API y en la base de datos.
macro_rules! text_enum {
    (
        $(#[$meta:meta])*
        $name:ident { $($(#[$vmeta:meta])* $variant:ident => $text:literal),+ $(,)? }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
        #[serde(rename_all = "lowercase")]
        pub enum $name {
            $($(#[$vmeta])* $variant),+
        }

        impl $name {
            /// Nombre en la API y en la base de datos.
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }

            /// Valor a partir de su nombre; `None` si no existe.
            pub fn parse(raw: &str) -> Option<Self> {
                match raw {
                    $($text => Some(Self::$variant),)+
                    _ => None,
                }
            }
        }
    };
}

text_enum! {
    /// Clase de divisa (ADR 0002).
    CurrencyKind {
        /// Divisa ISO 4217 del catálogo global.
        Fiat => "fiat",
        /// Criptomoneda.
        Crypto => "crypto",
        /// Unidad propia del workspace (puntos, vales...).
        Custom => "custom",
        /// Tiempo (por ejemplo `HOURS`). No genera asientos en el MVP (ADR 0005).
        Time => "time",
    }
}

text_enum! {
    /// Tipo de cuenta visible para el usuario.
    AccountKind {
        /// Cuenta bancaria.
        Bank => "bank",
        /// Efectivo.
        Cash => "cash",
        /// Tarjeta de crédito (pasivo).
        Card => "card",
        /// Ahorro.
        Savings => "savings",
        /// Billetera digital.
        Wallet => "wallet",
        /// Préstamo recibido (pasivo).
        Loan => "loan",
        /// Cualquier otro activo.
        Other => "other",
    }
}

impl AccountKind {
    /// Tipo contable de la cuenta: las tarjetas y préstamos son pasivos.
    pub fn ledger_kind(self) -> LedgerKind {
        match self {
            Self::Card | Self::Loan => LedgerKind::Liability,
            _ => LedgerKind::Asset,
        }
    }
}

text_enum! {
    /// Tipo de cuenta contable.
    LedgerKind {
        /// Activo: lo que se tiene.
        Asset => "asset",
        /// Pasivo: lo que se debe.
        Liability => "liability",
        /// Ingresos (cuenta de sistema, una por divisa).
        Income => "income",
        /// Gastos (cuenta de sistema, una por divisa).
        Expense => "expense",
        /// Patrimonio: contrapartida de los saldos iniciales.
        Equity => "equity",
        /// Puente de los cambios de divisa (una por divisa).
        Conversion => "conversion",
    }
}

impl LedgerKind {
    /// Lado que aumenta el saldo natural de la cuenta.
    pub fn normal_side(self) -> Side {
        match self {
            Self::Asset | Self::Expense | Self::Conversion => Side::Debit,
            Self::Liability | Self::Income | Self::Equity => Side::Credit,
        }
    }

    /// Saldo natural a partir de `débitos - créditos`: positivo en un activo con
    /// dinero o en un pasivo con deuda.
    pub fn natural_balance(self, debit_minus_credit: Decimal) -> Decimal {
        match self.normal_side() {
            Side::Debit => debit_minus_credit,
            Side::Credit => -debit_minus_credit,
        }
    }

    /// `true` para las cuentas que cuentan en el patrimonio (activos y pasivos).
    pub fn is_balance_sheet(self) -> bool {
        matches!(self, Self::Asset | Self::Liability)
    }
}

text_enum! {
    /// Lado de un asiento.
    Side {
        /// Débito.
        Debit => "debit",
        /// Crédito.
        Credit => "credit",
    }
}

impl Side {
    /// Lado contrario; una reversión invierte todos los asientos.
    pub fn opposite(self) -> Self {
        match self {
            Self::Debit => Self::Credit,
            Self::Credit => Self::Debit,
        }
    }

    /// Importe con signo: positivo en débito, negativo en crédito.
    pub fn signed(self, amount: Decimal) -> Decimal {
        match self {
            Self::Debit => amount,
            Self::Credit => -amount,
        }
    }
}

text_enum! {
    /// Tipo de transacción.
    TransactionKind {
        /// Ingreso a una cuenta.
        Income => "income",
        /// Gasto desde una cuenta.
        Expense => "expense",
        /// Transferencia entre cuentas de la misma divisa.
        Transfer => "transfer",
        /// Cambio de divisa entre cuentas.
        Exchange => "exchange",
        /// Reversión de otra transacción.
        Reversal => "reversal",
        /// Saldo inicial de una cuenta.
        Opening => "opening",
    }
}

text_enum! {
    /// Estado de una transacción.
    TransactionStatus {
        /// Registrada y vigente.
        Posted => "posted",
        /// Anulada por una reversión.
        Reversed => "reversed",
    }
}

text_enum! {
    /// Tipo de categoría.
    CategoryKind {
        /// Categoría de ingresos.
        Income => "income",
        /// Categoría de gastos.
        Expense => "expense",
    }
}

text_enum! {
    /// Periodo de un presupuesto. Las ventanas se cortan en días locales de la
    /// zona horaria del workspace (ADR 0012).
    BudgetPeriod {
        /// Semana ISO, de lunes a domingo.
        Weekly => "weekly",
        /// Mes natural.
        Monthly => "monthly",
        /// Año natural.
        Yearly => "yearly",
    }
}

impl BudgetPeriod {
    /// Ventana `[inicio, fin)` del periodo que contiene `at`, con los días
    /// cortados a medianoche en `tz`.
    pub fn window(self, at: DateTime<Utc>, tz: Tz) -> (DateTime<Utc>, DateTime<Utc>) {
        let date = local_date(at, tz);
        let (start, end) = match self {
            Self::Weekly => {
                let start = date - Duration::days(i64::from(date.weekday().num_days_from_monday()));
                (start, start + Duration::days(7))
            }
            Self::Monthly => {
                let start = first_of_month(date.year(), date.month());
                let end = if date.month() == 12 {
                    first_of_month(date.year() + 1, 1)
                } else {
                    first_of_month(date.year(), date.month() + 1)
                };
                (start, end)
            }
            Self::Yearly => (
                first_of_month(date.year(), 1),
                first_of_month(date.year() + 1, 1),
            ),
        };
        (local_day_start(start, tz), local_day_start(end, tz))
    }
}

fn first_of_month(year: i32, month: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(year, month, 1).expect("day 1 of a valid month")
}

// ------------------------------------------------------------ validaciones

/// Importe de un movimiento: positivo, como mucho `scale` decimales y menor que
/// [`MAX_AMOUNT`]. Devuelve el importe normalizado.
pub fn validate_amount(field: &str, amount: Decimal, scale: u32) -> Result<Decimal, AppError> {
    let amount = amount.normalize();
    if amount <= Decimal::ZERO {
        return Err(AppError::invalid_field(field, "must be greater than zero"));
    }
    if amount >= MAX_AMOUNT {
        return Err(AppError::invalid_field(field, "is too large"));
    }
    if amount.scale() > scale {
        return Err(AppError::invalid_field(
            field,
            &format!("has more than {scale} decimal places for this currency"),
        ));
    }
    Ok(amount)
}

/// Tipo de cambio: positivo, como mucho [`MAX_SCALE`] decimales y menor que [`MAX_AMOUNT`].
pub fn validate_rate(field: &str, rate: Decimal) -> Result<Decimal, AppError> {
    validate_amount(field, rate, MAX_SCALE)
}

/// Nombre obligatorio: sin espacios sobrantes y de 1 a `max` caracteres.
pub fn validate_name(field: &str, raw: &str, max: usize) -> Result<String, AppError> {
    let name = raw.trim();
    let len = name.chars().count();
    if len == 0 || len > max {
        return Err(AppError::invalid_field(
            field,
            &format!("must be between 1 and {max} characters"),
        ));
    }
    Ok(name.to_owned())
}

/// Texto opcional: vacío equivale a ausente; si hay texto, como mucho `max` caracteres.
pub fn validate_optional_text(
    field: &str,
    raw: Option<&str>,
    max: usize,
) -> Result<Option<String>, AppError> {
    match raw.map(str::trim).filter(|text| !text.is_empty()) {
        None => Ok(None),
        Some(text) => validate_name(field, text, max).map(Some),
    }
}

/// Máximo de etiquetas por transacción.
pub const MAX_TAGS: usize = 20;
/// Longitud máxima de una etiqueta.
pub const MAX_TAG_LEN: usize = 40;

/// Etiquetas sin espacios sobrantes ni duplicados, en el orden recibido.
pub fn normalize_tags(raw: &[String]) -> Result<Vec<String>, AppError> {
    let mut tags: Vec<String> = Vec::new();
    for tag in raw {
        let tag = validate_name("tags", tag, MAX_TAG_LEN)?;
        if !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    if tags.len() > MAX_TAGS {
        return Err(AppError::invalid_field(
            "tags",
            &format!("at most {MAX_TAGS} tags"),
        ));
    }
    Ok(tags)
}

/// Escala válida de una divisa (0 a [`MAX_SCALE`]).
pub fn validate_scale(scale: u32) -> Result<u32, AppError> {
    if scale > MAX_SCALE {
        return Err(AppError::invalid_field(
            "scale",
            &format!("must be between 0 and {MAX_SCALE}"),
        ));
    }
    Ok(scale)
}

// ------------------------------------------------------------------ asientos

/// Asiento planificado, antes de persistirse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Posting {
    /// Cuenta contable.
    pub account: Uuid,
    /// Débito o crédito.
    pub side: Side,
    /// Importe positivo.
    pub amount: Decimal,
    /// Divisa de la cuenta.
    pub currency: CurrencyCode,
}

impl Posting {
    /// Asiento nuevo.
    pub fn new(account: Uuid, side: Side, amount: Decimal, currency: &CurrencyCode) -> Self {
        Self {
            account,
            side,
            amount,
            currency: currency.clone(),
        }
    }
}

/// Error de un plan de asientos que no cuadra. Nunca debería ocurrir: los planes
/// de este módulo cuadran por construcción y la base lo vuelve a comprobar.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LedgerError {
    /// Débitos y créditos no coinciden en una divisa.
    #[error("postings are unbalanced in {0}")]
    Unbalanced(String),
    /// Un asiento con importe no positivo.
    #[error("posting amounts must be positive")]
    NonPositive,
    /// Menos de dos asientos.
    #[error("a transaction needs at least two postings")]
    TooFew,
}

/// Comprueba que débitos = créditos en cada divisa y que todos los importes son positivos.
pub fn ensure_balanced(postings: &[Posting]) -> Result<(), LedgerError> {
    if postings.len() < 2 {
        return Err(LedgerError::TooFew);
    }
    let mut totals: BTreeMap<&str, Decimal> = BTreeMap::new();
    for posting in postings {
        if posting.amount <= Decimal::ZERO {
            return Err(LedgerError::NonPositive);
        }
        *totals.entry(posting.currency.as_str()).or_default() +=
            posting.side.signed(posting.amount);
    }
    match totals.into_iter().find(|(_, total)| !total.is_zero()) {
        Some((currency, _)) => Err(LedgerError::Unbalanced(currency.to_owned())),
        None => Ok(()),
    }
}

/// Movimiento entre dos cuentas de la misma divisa: débito en `debit`, crédito en `credit`.
///
/// - Ingreso: débito en la cuenta del usuario, crédito en ingresos.
/// - Gasto: débito en gastos, crédito en la cuenta del usuario.
/// - Transferencia: débito en la cuenta destino, crédito en la de origen.
/// - Saldo inicial: entre la cuenta y patrimonio.
pub fn plan_simple(
    debit: Uuid,
    credit: Uuid,
    amount: Decimal,
    currency: &CurrencyCode,
) -> Vec<Posting> {
    vec![
        Posting::new(debit, Side::Debit, amount, currency),
        Posting::new(credit, Side::Credit, amount, currency),
    ]
}

/// Lado de un cambio de divisa: cuenta del usuario y cuenta puente de su divisa.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExchangeLeg {
    /// Cuenta del usuario.
    pub account: Uuid,
    /// Cuenta `conversion` de la misma divisa.
    pub conversion: Uuid,
    /// Divisa de ambas.
    pub currency: CurrencyCode,
    /// Importe que sale (origen) o entra (destino).
    pub amount: Decimal,
}

/// Cambio de divisa en una sola transacción, cuadrado por divisa a través de las
/// cuentas `conversion`. Ejemplo, 100 USD → 690 BOB:
/// débito BOB 690 / crédito conversión-BOB 690 y débito conversión-USD 100 / crédito USD 100.
pub fn plan_exchange(from: &ExchangeLeg, to: &ExchangeLeg) -> Vec<Posting> {
    vec![
        Posting::new(to.account, Side::Debit, to.amount, &to.currency),
        Posting::new(to.conversion, Side::Credit, to.amount, &to.currency),
        Posting::new(from.conversion, Side::Debit, from.amount, &from.currency),
        Posting::new(from.account, Side::Credit, from.amount, &from.currency),
    ]
}

/// Importe de destino de un cambio: `from_amount × fx_rate`, redondeado a la
/// escala de la divisa destino (mitad hacia arriba, alejándose de cero).
pub fn exchange_target_amount(
    from_amount: Decimal,
    fx_rate: Decimal,
    target_scale: u32,
) -> Result<Decimal, AppError> {
    let raw = from_amount
        .checked_mul(fx_rate)
        .ok_or_else(|| AppError::invalid_field("fx_rate", "the converted amount is too large"))?;
    let amount = raw
        .round_dp_with_strategy(target_scale, RoundingStrategy::MidpointAwayFromZero)
        .normalize();
    if amount <= Decimal::ZERO {
        return Err(AppError::invalid_field(
            "from_amount",
            "the converted amount rounds to zero in the target currency",
        ));
    }
    if amount >= MAX_AMOUNT {
        return Err(AppError::invalid_field(
            "fx_rate",
            "the converted amount is too large",
        ));
    }
    Ok(amount)
}

/// Asientos de una reversión: los mismos importes con el lado contrario.
pub fn plan_reversal(original: &[Posting]) -> Vec<Posting> {
    original
        .iter()
        .map(|posting| Posting {
            side: posting.side.opposite(),
            ..posting.clone()
        })
        .collect()
}

// -------------------------------------------------------------- formateo

/// Importe como texto con exactamente `scale` decimales (por ejemplo `"12.50"`).
pub fn format_amount(amount: Decimal, scale: u32) -> String {
    let mut value = amount.round_dp(scale);
    value.rescale(scale);
    value.to_string()
}

/// Tipo de cambio como texto, sin ceros sobrantes.
pub fn format_rate(rate: Decimal) -> String {
    rate.normalize().to_string()
}

// ----------------------------------------------------------- patrimonio

/// Resultado de convertir saldos por divisa a una divisa objetivo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Conversion {
    /// Total convertido; `None` si falta algún tipo de cambio (no se adivina).
    pub total: Option<Decimal>,
    /// Divisas sin tipo de cambio explícito hacia la divisa objetivo.
    pub missing: Vec<String>,
}

/// Convierte saldos por divisa a `target` con los tipos dados (`1 divisa = rate target`).
/// La divisa objetivo vale 1. Si falta algún tipo, el total es `None` y se
/// listan las divisas sin tipo: un total parcial engañaría. Si el total no cabe
/// en un `Decimal`, también es `None` (sin divisas pendientes): mejor sin total
/// que un pánico.
pub fn convert_balances(
    balances: &BTreeMap<String, Decimal>,
    target: &str,
    rates: &BTreeMap<String, Decimal>,
) -> Conversion {
    let mut total = Some(Decimal::ZERO);
    let mut missing = Vec::new();
    for (currency, amount) in balances {
        let converted = if currency == target {
            Some(*amount)
        } else if let Some(rate) = rates.get(currency) {
            amount.checked_mul(*rate)
        } else {
            missing.push(currency.clone());
            continue;
        };
        total = total
            .zip(converted)
            .and_then(|(sum, value)| sum.checked_add(value));
    }
    Conversion {
        total: total.filter(|_| missing.is_empty()),
        missing,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use proptest::prelude::*;
    use std::str::FromStr;

    fn dec(raw: &str) -> Decimal {
        Decimal::from_str(raw).unwrap()
    }

    fn code(raw: &str) -> CurrencyCode {
        CurrencyCode::new(raw).unwrap()
    }

    #[test]
    fn max_amount_is_ten_to_the_fifteenth() {
        assert_eq!(MAX_AMOUNT, dec("1000000000000000"));
    }

    #[test]
    fn amounts_must_be_positive_and_fit_the_currency_scale() {
        assert_eq!(
            validate_amount("amount", dec("12.50"), 2).unwrap(),
            dec("12.5")
        );
        assert!(validate_amount("amount", dec("12.500"), 2).is_ok());
        assert!(validate_amount("amount", dec("12.505"), 2).is_err());
        assert!(validate_amount("amount", dec("0"), 2).is_err());
        assert!(validate_amount("amount", dec("-1"), 2).is_err());
        assert!(validate_amount("amount", dec("1000000000000000"), 2).is_err());
        assert!(validate_amount("amount", dec("3"), 0).is_ok());
    }

    #[test]
    fn tags_are_trimmed_deduplicated_and_bounded() {
        let tags = normalize_tags(&[" a ".into(), "b".into(), "a".into()]).unwrap();
        assert_eq!(tags, vec!["a".to_owned(), "b".to_owned()]);
        assert!(normalize_tags(&["  ".into()]).is_err());
        let many: Vec<String> = (0..21).map(|n| format!("t{n}")).collect();
        assert!(normalize_tags(&many).is_err());
    }

    #[test]
    fn optional_text_treats_blank_as_absent() {
        assert_eq!(
            validate_optional_text("note", Some("  "), 10).unwrap(),
            None
        );
        assert_eq!(
            validate_optional_text("note", Some(" hi "), 10).unwrap(),
            Some("hi".to_owned())
        );
        assert!(validate_optional_text("note", Some("12345678901"), 10).is_err());
    }

    #[test]
    fn cards_and_loans_are_liabilities() {
        assert_eq!(AccountKind::Card.ledger_kind(), LedgerKind::Liability);
        assert_eq!(AccountKind::Loan.ledger_kind(), LedgerKind::Liability);
        assert_eq!(AccountKind::Bank.ledger_kind(), LedgerKind::Asset);
    }

    #[test]
    fn natural_balance_follows_the_normal_side() {
        assert_eq!(LedgerKind::Asset.natural_balance(dec("10")), dec("10"));
        assert_eq!(LedgerKind::Liability.natural_balance(dec("-10")), dec("10"));
        assert_eq!(LedgerKind::Income.natural_balance(dec("-5")), dec("5"));
    }

    #[test]
    fn the_usd_to_bob_example_balances_per_currency() {
        let (usd, bob, conv_usd, conv_bob) =
            (Uuid::nil(), Uuid::max(), Uuid::now_v7(), Uuid::now_v7());
        let postings = plan_exchange(
            &ExchangeLeg {
                account: usd,
                conversion: conv_usd,
                currency: code("USD"),
                amount: dec("100"),
            },
            &ExchangeLeg {
                account: bob,
                conversion: conv_bob,
                currency: code("BOB"),
                amount: dec("690"),
            },
        );
        assert!(ensure_balanced(&postings).is_ok());
        assert!(postings.contains(&Posting::new(bob, Side::Debit, dec("690"), &code("BOB"))));
        assert!(postings.contains(&Posting::new(
            conv_bob,
            Side::Credit,
            dec("690"),
            &code("BOB")
        )));
        assert!(postings.contains(&Posting::new(
            conv_usd,
            Side::Debit,
            dec("100"),
            &code("USD")
        )));
        assert!(postings.contains(&Posting::new(usd, Side::Credit, dec("100"), &code("USD"))));
    }

    #[test]
    fn unbalanced_or_degenerate_plans_are_rejected() {
        let a = Uuid::now_v7();
        let b = Uuid::now_v7();
        let unbalanced = vec![
            Posting::new(a, Side::Debit, dec("10"), &code("USD")),
            Posting::new(b, Side::Credit, dec("9"), &code("USD")),
        ];
        assert_eq!(
            ensure_balanced(&unbalanced),
            Err(LedgerError::Unbalanced("USD".into()))
        );
        // Cuadrar en total no basta: tiene que cuadrar en cada divisa.
        let cross = vec![
            Posting::new(a, Side::Debit, dec("10"), &code("USD")),
            Posting::new(b, Side::Credit, dec("10"), &code("BOB")),
        ];
        assert!(ensure_balanced(&cross).is_err());
        assert_eq!(ensure_balanced(&unbalanced[..1]), Err(LedgerError::TooFew));
    }

    #[test]
    fn exchange_amount_rounds_to_the_target_scale() {
        assert_eq!(
            exchange_target_amount(dec("100"), dec("6.96"), 2).unwrap(),
            dec("696")
        );
        assert_eq!(
            exchange_target_amount(dec("33.33"), dec("6.96"), 2).unwrap(),
            dec("231.98")
        );
        assert!(exchange_target_amount(dec("0.01"), dec("0.0001"), 2).is_err());
    }

    #[test]
    fn budget_windows_cover_the_period_containing_the_instant() {
        let at = Utc.with_ymd_and_hms(2026, 12, 2, 15, 30, 0).unwrap(); // miércoles
        let (start, end) = BudgetPeriod::Weekly.window(at, Tz::UTC);
        assert_eq!(start, Utc.with_ymd_and_hms(2026, 11, 30, 0, 0, 0).unwrap());
        assert_eq!(end, Utc.with_ymd_and_hms(2026, 12, 7, 0, 0, 0).unwrap());
        let (start, end) = BudgetPeriod::Monthly.window(at, Tz::UTC);
        assert_eq!(start, Utc.with_ymd_and_hms(2026, 12, 1, 0, 0, 0).unwrap());
        assert_eq!(end, Utc.with_ymd_and_hms(2027, 1, 1, 0, 0, 0).unwrap());
        let (start, end) = BudgetPeriod::Yearly.window(at, Tz::UTC);
        assert_eq!(start, Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap());
        assert_eq!(end, Utc.with_ymd_and_hms(2027, 1, 1, 0, 0, 0).unwrap());
    }

    #[test]
    fn budget_windows_follow_the_workspace_time_zone() {
        // 23:30 del 31 de enero en Bolivia: 03:30 UTC del 1 de febrero.
        let at = Utc.with_ymd_and_hms(2026, 2, 1, 3, 30, 0).unwrap();
        let (start, end) = BudgetPeriod::Monthly.window(at, Tz::America__La_Paz);
        assert_eq!(start, Utc.with_ymd_and_hms(2026, 1, 1, 4, 0, 0).unwrap());
        assert_eq!(end, Utc.with_ymd_and_hms(2026, 2, 1, 4, 0, 0).unwrap());
        let (start, _) = BudgetPeriod::Monthly.window(at, Tz::UTC);
        assert_eq!(start, Utc.with_ymd_and_hms(2026, 2, 1, 0, 0, 0).unwrap());
        // Madrid: el mes de abril empieza en horario de verano (+02).
        let at = Utc.with_ymd_and_hms(2026, 4, 15, 12, 0, 0).unwrap();
        let (start, end) = BudgetPeriod::Monthly.window(at, Tz::Europe__Madrid);
        assert_eq!(start, Utc.with_ymd_and_hms(2026, 3, 31, 22, 0, 0).unwrap());
        assert_eq!(end, Utc.with_ymd_and_hms(2026, 4, 30, 22, 0, 0).unwrap());
    }

    #[test]
    fn conversion_never_guesses_missing_rates() {
        let balances = BTreeMap::from([
            ("USD".to_owned(), dec("100")),
            ("BOB".to_owned(), dec("690")),
            ("EUR".to_owned(), dec("10")),
        ]);
        let rates = BTreeMap::from([("BOB".to_owned(), dec("0.1449"))]);
        let partial = convert_balances(&balances, "USD", &rates);
        assert_eq!(partial.total, None);
        assert_eq!(partial.missing, vec!["EUR".to_owned()]);

        let rates = BTreeMap::from([
            ("BOB".to_owned(), dec("0.1")),
            ("EUR".to_owned(), dec("1.1")),
        ]);
        let full = convert_balances(&balances, "USD", &rates);
        assert_eq!(full.total, Some(dec("180")));
        assert!(full.missing.is_empty());
    }

    #[test]
    fn amounts_are_formatted_with_the_currency_scale() {
        assert_eq!(format_amount(dec("12.5"), 2), "12.50");
        assert_eq!(format_amount(dec("12.000000000000000000"), 2), "12.00");
        assert_eq!(format_amount(dec("-3"), 0), "-3");
        assert_eq!(format_rate(dec("6.960000000000000000")), "6.96");
    }

    // -------------------------------------------------------------- proptest

    /// Importe positivo con 2 decimales.
    fn amount() -> impl Strategy<Value = Decimal> {
        (1i64..10_000_000).prop_map(|cents| Decimal::new(cents, 2))
    }

    /// Tipo de cambio positivo con hasta 6 decimales.
    fn rate() -> impl Strategy<Value = Decimal> {
        (1i64..100_000_000).prop_map(|micros| Decimal::new(micros, 6))
    }

    proptest! {
        #[test]
        fn simple_plans_always_balance(value in amount()) {
            let postings = plan_simple(Uuid::now_v7(), Uuid::now_v7(), value, &code("USD"));
            prop_assert!(ensure_balanced(&postings).is_ok());
        }

        #[test]
        fn exchanges_balance_per_currency_and_follow_the_rate(from in amount(), fx in rate()) {
            if let Ok(to_amount) = exchange_target_amount(from, fx, 2) {
                let legs = (
                    ExchangeLeg { account: Uuid::now_v7(), conversion: Uuid::now_v7(), currency: code("USD"), amount: from },
                    ExchangeLeg { account: Uuid::now_v7(), conversion: Uuid::now_v7(), currency: code("BOB"), amount: to_amount },
                );
                let postings = plan_exchange(&legs.0, &legs.1);
                prop_assert!(ensure_balanced(&postings).is_ok());
                // El destino es el origen por el tipo, con error de redondeo de media unidad mínima.
                prop_assert!((to_amount - from * fx).abs() <= Decimal::new(5, 3));
            }
        }

        #[test]
        fn a_reversal_cancels_every_account(value in amount(), fx in rate()) {
            let mut postings = plan_simple(Uuid::now_v7(), Uuid::now_v7(), value, &code("USD"));
            if let Ok(to_amount) = exchange_target_amount(value, fx, 2) {
                postings.extend(plan_exchange(
                    &ExchangeLeg { account: Uuid::now_v7(), conversion: Uuid::now_v7(), currency: code("USD"), amount: value },
                    &ExchangeLeg { account: Uuid::now_v7(), conversion: Uuid::now_v7(), currency: code("BOB"), amount: to_amount },
                ));
            }
            let reversal = plan_reversal(&postings);
            prop_assert!(ensure_balanced(&reversal).is_ok());
            let mut per_account: BTreeMap<Uuid, Decimal> = BTreeMap::new();
            for posting in postings.iter().chain(&reversal) {
                *per_account.entry(posting.account).or_default() += posting.side.signed(posting.amount);
            }
            prop_assert!(per_account.values().all(Decimal::is_zero));
        }
    }

    #[test]
    fn conversion_overflow_yields_no_total_instead_of_panicking() {
        let balances = BTreeMap::from([("AAA".to_owned(), Decimal::from(100_000_000_000_000_i64))]);
        let rates = BTreeMap::from([("AAA".to_owned(), Decimal::from(1_000_000_000_000_000_i64))]);
        let converted = convert_balances(&balances, "USD", &rates);
        assert_eq!(converted.total, None);
        assert!(converted.missing.is_empty());
    }
}

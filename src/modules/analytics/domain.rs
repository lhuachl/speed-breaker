//! Reglas puras de Analytics: la ventana de fechas de un informe y la economía
//! de un proyecto (ingresos, gastos, neto por divisa, horas valoradas a la
//! tarifa y neto por hora). Sin acceso a base de datos (ADR 0011).
//!
//! Regla de oro: **nunca se suman importes de divisas distintas**. Cada divisa
//! tiene su propia línea y el valor de las horas va aparte, en la divisa de la
//! tarifa.

use std::collections::BTreeMap;

use chrono::{DateTime, Days, NaiveDate, Utc};
use rust_decimal::Decimal;

use crate::shared::errors::AppError;
use crate::shared::time::{Tz, local_date};

/// Días máximos de la ventana de horas: el límite de la fachada
/// `time_tracking::application::hours_by_project`.
pub const HOURS_WINDOW_DAYS: u64 = 366;

/// Segundos por hora, para pasar de segundos exactos a horas sin redondear antes de tiempo.
const SECONDS_PER_HOUR: i64 = 3600;

// ------------------------------------------------------------------ ventana

/// Rango de fechas de un informe de economía. Los días son días locales en la
/// zona horaria del workspace (ADR 0012).
///
/// - Las **transacciones** se filtran por `occurred_at`: desde el inicio del día
///   local `from` (incluido) hasta el inicio del día siguiente a `to`
///   (excluido). Un extremo ausente queda abierto; sin ninguno, todo el
///   histórico.
/// - Las **horas** se cuentan por día local en `[hours_from, hours_to]`, como
///   mucho [`HOURS_WINDOW_DAYS`] días. Sin `to`, termina hoy (o en `from`, si
///   `from` es futuro); sin `from`, empieza 365 días antes del final.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EconomicsWindow {
    /// Primer día de las transacciones; `None` sin límite inferior.
    pub from: Option<NaiveDate>,
    /// Último día de las transacciones; `None` sin límite superior.
    pub to: Option<NaiveDate>,
    /// Primer día de las horas.
    pub hours_from: NaiveDate,
    /// Último día de las horas.
    pub hours_to: NaiveDate,
    /// Zona horaria en la que se cortan los días.
    pub timezone: Tz,
}

impl EconomicsWindow {
    /// Calcula la ventana a partir de los parámetros de la petición y del día
    /// actual en `timezone` (`today`, que decide quien llama: así la regla no
    /// depende del reloj). `to` anterior a `from`, o una ventana de horas de
    /// más de [`HOURS_WINDOW_DAYS`] días, es un error de validación (422).
    pub fn resolve(
        from: Option<NaiveDate>,
        to: Option<NaiveDate>,
        today: NaiveDate,
        timezone: Tz,
    ) -> Result<Self, AppError> {
        if let (Some(from), Some(to)) = (from, to)
            && to < from
        {
            return Err(AppError::invalid_field("to", "must be on or after from"));
        }
        let hours_to = to.unwrap_or_else(|| from.map_or(today, |from| from.max(today)));
        let hours_from = match from {
            Some(from) => from,
            None => hours_to
                .checked_sub_days(Days::new(HOURS_WINDOW_DAYS - 1))
                .unwrap_or(NaiveDate::MIN),
        };
        let span = (hours_to - hours_from).num_days() + 1;
        if span > HOURS_WINDOW_DAYS as i64 {
            let field = if to.is_some() { "to" } else { "from" };
            return Err(AppError::invalid_field(
                field,
                &format!(
                    "hours are counted over at most {HOURS_WINDOW_DAYS} days; pass a narrower from/to"
                ),
            ));
        }
        Ok(Self {
            from,
            to,
            hours_from,
            hours_to,
            timezone,
        })
    }

    /// `true` si una transacción que ocurrió en `at` entra en la ventana: su día
    /// local en la zona de la ventana está entre `from` y `to`.
    pub fn includes(&self, at: DateTime<Utc>) -> bool {
        let day = local_date(at, self.timezone);
        self.from.is_none_or(|from| day >= from) && self.to.is_none_or(|to| day <= to)
    }
}

// ------------------------------------------------------------------ economía

/// Lo que Analytics necesita de una transacción vinculada.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransactionFacts {
    /// `false` si se revirtió: ya no cuenta.
    pub posted: bool,
    /// Cuándo ocurrió.
    pub occurred_at: DateTime<Utc>,
    /// Ingreso por divisa.
    pub income: BTreeMap<String, Decimal>,
    /// Gasto por divisa.
    pub expense: BTreeMap<String, Decimal>,
}

/// Horas registradas en el proyecto, en segundos exactos.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HoursFacts {
    /// Todos los segundos.
    pub seconds: i64,
    /// De ellos, los facturables.
    pub billable_seconds: i64,
}

/// Tarifa por hora del proyecto.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rate {
    /// Importe por hora.
    pub amount: Decimal,
    /// Divisa de la tarifa.
    pub currency: String,
}

/// Resultado de una divisa. Los valores no están redondeados.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CurrencyLine {
    /// Divisa.
    pub currency: String,
    /// Suma de ingresos.
    pub income: Decimal,
    /// Suma de gastos.
    pub expense: Decimal,
    /// `income - expense`.
    pub net: Decimal,
    /// `net / horas`; `None` si no hay horas.
    pub net_per_hour: Option<Decimal>,
}

/// Valor de las horas a la tarifa del proyecto, en la divisa de la tarifa.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaborValue {
    /// Divisa de la tarifa.
    pub currency: String,
    /// Todas las horas × tarifa.
    pub total: Decimal,
    /// Horas facturables × tarifa.
    pub billable: Decimal,
}

/// Economía de un proyecto en una ventana.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Economics {
    /// Una línea por divisa con movimientos, en orden alfabético.
    pub lines: Vec<CurrencyLine>,
    /// Transacciones vigentes dentro de la ventana que se sumaron.
    pub counted: usize,
    /// Transacciones de la ventana excluidas porque se revirtieron.
    pub reversed: usize,
    /// Valor de las horas; `None` si el proyecto no tiene tarifa.
    pub labor: Option<LaborValue>,
}

/// Calcula la economía de un proyecto:
///
/// - por divisa, `income` y `expense` suman las transacciones **vigentes**
///   (`posted`) de la ventana, y `net = income - expense`; las revertidas no
///   cuentan, así revertir una transacción vinculada la quita sin duplicar nada;
/// - `net_per_hour = net / horas` (todas las horas, no solo las facturables),
///   o `None` si no hay horas;
/// - `labor = horas × tarifa`, en la divisa de la tarifa, separado de las
///   líneas: aunque coincida la divisa, no se mezcla con el neto.
pub fn compute(
    transactions: &[TransactionFacts],
    window: &EconomicsWindow,
    hours: HoursFacts,
    rate: Option<&Rate>,
) -> Economics {
    let mut totals: BTreeMap<String, (Decimal, Decimal)> = BTreeMap::new();
    let mut counted = 0;
    let mut reversed = 0;
    for transaction in transactions
        .iter()
        .filter(|transaction| window.includes(transaction.occurred_at))
    {
        if !transaction.posted {
            reversed += 1;
            continue;
        }
        counted += 1;
        for (currency, amount) in &transaction.income {
            totals.entry(currency.clone()).or_default().0 += amount;
        }
        for (currency, amount) in &transaction.expense {
            totals.entry(currency.clone()).or_default().1 += amount;
        }
    }

    let lines = totals
        .into_iter()
        .map(|(currency, (income, expense))| {
            let net = income - expense;
            CurrencyLine {
                net_per_hour: per_hour(net, hours.seconds),
                currency,
                income,
                expense,
                net,
            }
        })
        .collect();

    let labor = rate.map(|rate| LaborValue {
        currency: rate.currency.clone(),
        total: valued(rate.amount, hours.seconds),
        billable: valued(rate.amount, hours.billable_seconds),
    });

    Economics {
        lines,
        counted,
        reversed,
        labor,
    }
}

/// `amount / horas`, partiendo de segundos exactos; `None` sin horas.
fn per_hour(amount: Decimal, seconds: i64) -> Option<Decimal> {
    if seconds <= 0 {
        return None;
    }
    amount
        .checked_mul(Decimal::from(SECONDS_PER_HOUR))
        .and_then(|scaled| scaled.checked_div(Decimal::from(seconds)))
}

/// `tarifa × horas`, partiendo de segundos exactos.
fn valued(rate: Decimal, seconds: i64) -> Decimal {
    rate.checked_mul(Decimal::from(seconds))
        .and_then(|total| total.checked_div(Decimal::from(SECONDS_PER_HOUR)))
        .unwrap_or(Decimal::MAX)
}

/// Horas con dos decimales a partir de segundos (como el resumen de Time Tracking).
pub fn hours(seconds: i64) -> Decimal {
    let mut hours = (Decimal::from(seconds) / Decimal::from(SECONDS_PER_HOUR)).round_dp(2);
    hours.rescale(2);
    hours
}

/// Importe redondeado a los decimales de su divisa (redondeo bancario, como Finance).
pub fn round_to_scale(amount: Decimal, scale: u32) -> Decimal {
    let mut value = amount.round_dp(scale);
    value.rescale(scale);
    value
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use chrono::TimeZone;

    use super::*;

    fn dec(raw: &str) -> Decimal {
        Decimal::from_str(raw).unwrap()
    }

    fn day(raw: &str) -> NaiveDate {
        NaiveDate::parse_from_str(raw, "%Y-%m-%d").unwrap()
    }

    fn at(raw: &str) -> DateTime<Utc> {
        Utc.from_utc_datetime(
            &chrono::NaiveDateTime::parse_from_str(raw, "%Y-%m-%d %H:%M:%S").unwrap(),
        )
    }

    fn tx(
        posted: bool,
        when: &str,
        income: &[(&str, &str)],
        expense: &[(&str, &str)],
    ) -> TransactionFacts {
        let map = |pairs: &[(&str, &str)]| {
            pairs
                .iter()
                .map(|(currency, amount)| ((*currency).to_owned(), dec(amount)))
                .collect()
        };
        TransactionFacts {
            posted,
            occurred_at: at(when),
            income: map(income),
            expense: map(expense),
        }
    }

    fn all_time() -> EconomicsWindow {
        EconomicsWindow::resolve(None, None, day("2026-12-03"), Tz::UTC).unwrap()
    }

    fn rate(amount: &str, currency: &str) -> Rate {
        Rate {
            amount: dec(amount),
            currency: currency.to_owned(),
        }
    }

    #[test]
    fn net_is_income_minus_expense_per_currency_without_mixing_currencies() {
        let transactions = [
            tx(true, "2026-01-10 10:00:00", &[("USD", "1000")], &[]),
            tx(true, "2026-01-11 10:00:00", &[], &[("USD", "250.50")]),
            tx(true, "2026-01-12 10:00:00", &[("EUR", "300")], &[]),
            tx(true, "2026-01-13 10:00:00", &[], &[("BOB", "70")]),
        ];
        let result = compute(&transactions, &all_time(), HoursFacts::default(), None);
        assert_eq!(result.counted, 4);
        let by_currency: BTreeMap<_, _> = result
            .lines
            .iter()
            .map(|line| (line.currency.as_str(), line))
            .collect();
        assert_eq!(by_currency.len(), 3, "one line per currency, never summed");
        assert_eq!(by_currency["USD"].income, dec("1000"));
        assert_eq!(by_currency["USD"].expense, dec("250.50"));
        assert_eq!(by_currency["USD"].net, dec("749.50"));
        assert_eq!(by_currency["EUR"].net, dec("300"));
        assert_eq!(by_currency["BOB"].net, dec("-70"));
        assert!(result.labor.is_none());
    }

    #[test]
    fn reversed_transactions_do_not_count() {
        let transactions = [
            tx(true, "2026-02-01 09:00:00", &[("USD", "500")], &[]),
            tx(false, "2026-02-02 09:00:00", &[("USD", "200")], &[]),
        ];
        let result = compute(&transactions, &all_time(), HoursFacts::default(), None);
        assert_eq!(result.counted, 1);
        assert_eq!(result.reversed, 1);
        assert_eq!(result.lines.len(), 1);
        assert_eq!(result.lines[0].income, dec("500"));
    }

    #[test]
    fn a_project_whose_only_transaction_was_reversed_has_no_lines() {
        let transactions = [tx(false, "2026-02-02 09:00:00", &[], &[("USD", "80")])];
        let result = compute(&transactions, &all_time(), HoursFacts::default(), None);
        assert!(result.lines.is_empty());
        assert_eq!(result.reversed, 1);
    }

    #[test]
    fn hours_are_valued_at_the_rate_in_the_rate_currency() {
        let hours = HoursFacts {
            seconds: 9000,          // 2,5 h
            billable_seconds: 5400, // 1,5 h
        };
        let result = compute(&[], &all_time(), hours, Some(&rate("40", "EUR")));
        let labor = result.labor.unwrap();
        assert_eq!(labor.currency, "EUR");
        assert_eq!(labor.total, dec("100"));
        assert_eq!(labor.billable, dec("60"));
        assert!(result.lines.is_empty(), "labor value is not a ledger line");
    }

    #[test]
    fn labor_value_keeps_exact_seconds() {
        // 1 minuto a 60/h es 1, aunque 0,0166 h redondeada a 0,02 daría 1,20.
        let hours = HoursFacts {
            seconds: 60,
            billable_seconds: 0,
        };
        let labor = compute(&[], &all_time(), hours, Some(&rate("60", "USD")))
            .labor
            .unwrap();
        assert_eq!(labor.total, dec("1"));
        assert_eq!(labor.billable, dec("0"));
    }

    #[test]
    fn net_per_hour_divides_by_all_hours_and_is_null_without_hours() {
        let transactions = [
            tx(
                true,
                "2026-03-01 12:00:00",
                &[("USD", "900")],
                &[("USD", "300")],
            ),
            tx(true, "2026-03-01 12:00:00", &[("EUR", "10")], &[]),
        ];
        let hours = HoursFacts {
            seconds: 4 * 3600,
            billable_seconds: 3600,
        };
        let result = compute(&transactions, &all_time(), hours, None);
        let usd = result.lines.iter().find(|l| l.currency == "USD").unwrap();
        assert_eq!(usd.net_per_hour, Some(dec("150")));
        let eur = result.lines.iter().find(|l| l.currency == "EUR").unwrap();
        assert_eq!(eur.net_per_hour, Some(dec("2.5")));

        let without_hours = compute(&transactions, &all_time(), HoursFacts::default(), None);
        assert!(without_hours.lines.iter().all(|l| l.net_per_hour.is_none()));
    }

    #[test]
    fn the_window_filters_transactions_by_utc_day_inclusive() {
        let window = EconomicsWindow::resolve(
            Some(day("2026-03-01")),
            Some(day("2026-03-31")),
            day("2026-12-03"),
            Tz::UTC,
        )
        .unwrap();
        let transactions = [
            tx(true, "2026-02-28 23:59:59", &[("USD", "1")], &[]),
            tx(true, "2026-03-01 00:00:00", &[("USD", "10")], &[]),
            tx(true, "2026-03-31 23:59:59", &[("USD", "100")], &[]),
            tx(true, "2026-04-01 00:00:00", &[("USD", "1000")], &[]),
        ];
        let result = compute(&transactions, &window, HoursFacts::default(), None);
        assert_eq!(result.counted, 2);
        assert_eq!(result.lines[0].income, dec("110"));
    }

    #[test]
    fn the_window_filters_transactions_by_local_day() {
        let window = EconomicsWindow::resolve(
            Some(day("2026-01-01")),
            Some(day("2026-01-31")),
            day("2026-12-03"),
            Tz::America__La_Paz,
        )
        .unwrap();
        // 23:30 del 31 de enero en Bolivia (03:30 UTC del 1 de febrero) es enero.
        let transactions = [
            tx(true, "2026-01-01 03:59:59", &[("USD", "1")], &[]),
            tx(true, "2026-01-01 04:00:00", &[("USD", "10")], &[]),
            tx(true, "2026-02-01 03:30:00", &[("USD", "100")], &[]),
            tx(true, "2026-02-01 04:00:00", &[("USD", "1000")], &[]),
        ];
        let result = compute(&transactions, &window, HoursFacts::default(), None);
        assert_eq!(result.counted, 2);
        assert_eq!(result.lines[0].income, dec("110"));
    }

    #[test]
    fn default_window_is_all_time_for_transactions_and_the_last_366_days_for_hours() {
        let today = day("2026-12-03");
        let window = EconomicsWindow::resolve(None, None, today, Tz::UTC).unwrap();
        assert_eq!(window.from, None);
        assert_eq!(window.to, None);
        assert_eq!(window.hours_to, today);
        assert_eq!(window.hours_from, day("2025-12-03"));
        assert_eq!((window.hours_to - window.hours_from).num_days() + 1, 366);
        assert!(window.includes(at("1990-01-01 00:00:00")));
        assert!(window.includes(at("2030-01-01 00:00:00")));
    }

    #[test]
    fn partial_windows_derive_the_hours_window() {
        let today = day("2026-12-03");
        let only_to =
            EconomicsWindow::resolve(None, Some(day("2026-06-30")), today, Tz::UTC).unwrap();
        assert_eq!(only_to.hours_to, day("2026-06-30"));
        assert_eq!(only_to.hours_from, day("2025-06-30"));

        let only_from =
            EconomicsWindow::resolve(Some(day("2026-06-01")), None, today, Tz::UTC).unwrap();
        assert_eq!(only_from.hours_from, day("2026-06-01"));
        assert_eq!(only_from.hours_to, today);

        let future_from =
            EconomicsWindow::resolve(Some(day("2027-01-01")), None, today, Tz::UTC).unwrap();
        assert_eq!(future_from.hours_from, day("2027-01-01"));
        assert_eq!(future_from.hours_to, day("2027-01-01"));
    }

    #[test]
    fn invalid_windows_are_rejected() {
        let today = day("2026-12-03");
        assert!(
            EconomicsWindow::resolve(
                Some(day("2026-03-02")),
                Some(day("2026-03-01")),
                today,
                Tz::UTC
            )
            .is_err()
        );
        // 367 días.
        assert!(
            EconomicsWindow::resolve(
                Some(day("2025-01-01")),
                Some(day("2026-01-02")),
                today,
                Tz::UTC
            )
            .is_err()
        );
        // Desde hace dos años hasta hoy.
        assert!(EconomicsWindow::resolve(Some(day("2024-12-01")), None, today, Tz::UTC).is_err());
        // Exactamente 366 días.
        assert!(
            EconomicsWindow::resolve(
                Some(day("2024-01-01")),
                Some(day("2024-12-31")),
                today,
                Tz::UTC
            )
            .is_ok()
        );
    }

    #[test]
    fn rounding_follows_the_currency_scale() {
        assert_eq!(round_to_scale(dec("33.3333333"), 2).to_string(), "33.33");
        assert_eq!(round_to_scale(dec("100"), 2).to_string(), "100.00");
        assert_eq!(round_to_scale(dec("0.125"), 2).to_string(), "0.12");
        assert_eq!(hours(5400).to_string(), "1.50");
    }
}

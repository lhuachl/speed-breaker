//! Días locales de un workspace convertidos a instantes UTC (ADR 0012).
//!
//! Los informes reciben días (`NaiveDate`) que se interpretan en la zona horaria
//! del workspace. Un día local `d` cubre el intervalo `[inicio de d, inicio de
//! d + 1)`, donde el inicio es la medianoche local pasada a UTC:
//!
//! - si la medianoche no existe (salto de horario de verano, por ejemplo en
//!   `America/Santiago`), el día empieza en el primer instante válido posterior;
//! - si la medianoche es ambigua (la hora se repite), se toma la más temprana.
//!
//! Así los días son contiguos, no se solapan y cubren todos los instantes.

use std::fmt;

use chrono::{DateTime, Days, Months, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc};
use serde::{Deserialize, Deserializer, de};

/// Zona horaria IANA, reexportada para que los módulos no dependan del crate.
pub use chrono_tz::Tz;

/// Zona horaria IANA a partir de su nombre (`America/La_Paz`, `UTC`…).
/// `None` si el nombre no existe en la base de datos de zonas.
pub fn parse_timezone(raw: &str) -> Option<Tz> {
    raw.parse::<Tz>().ok()
}

/// Primer instante (UTC) del día local `day` en `tz`.
pub fn local_day_start(day: NaiveDate, tz: Tz) -> DateTime<Utc> {
    first_instant_at_or_after(day.and_time(NaiveTime::MIN), tz)
}

/// Intervalo `[inicio de from, inicio de to + 1)` en UTC que cubre los días
/// locales `from..=to` completos. Si `to` es el último día representable, el
/// fin es el final de ese día.
pub fn local_days_to_utc(from: NaiveDate, to: NaiveDate, tz: Tz) -> (DateTime<Utc>, DateTime<Utc>) {
    (local_day_start(from, tz), local_day_end(to, tz))
}

/// Fin exclusivo (UTC) del día local `day`: el inicio del día siguiente.
pub fn local_day_end(day: NaiveDate, tz: Tz) -> DateTime<Utc> {
    match day.checked_add_days(Days::new(1)) {
        Some(next) => local_day_start(next, tz),
        None => first_instant_at_or_after(NaiveDateTime::MAX, tz),
    }
}

/// Día local de un instante en `tz`.
pub fn local_date(at: DateTime<Utc>, tz: Tz) -> NaiveDate {
    at.with_timezone(&tz).date_naive()
}

/// Primer instante cuya hora local en `tz` es `local` o posterior.
fn first_instant_at_or_after(local: NaiveDateTime, tz: Tz) -> DateTime<Utc> {
    match tz.from_local_datetime(&local) {
        chrono::LocalResult::Single(at) => at.with_timezone(&Utc),
        chrono::LocalResult::Ambiguous(first, second) => {
            first.with_timezone(&Utc).min(second.with_timezone(&Utc))
        }
        chrono::LocalResult::None => first_instant_after_gap(local, tz),
    }
}

/// `local` cae en un salto de reloj: busca, al segundo, el primer instante cuya
/// hora local ya es `local` o posterior (el momento del salto). Los desfases
/// reales están dentro de ±16 h, así que el instante buscado está en esa ventana.
fn first_instant_after_gap(local: NaiveDateTime, tz: Tz) -> DateTime<Utc> {
    const WINDOW_SECONDS: i64 = 16 * 3600;
    let target = local.and_utc().timestamp();
    let local_at = |seconds: i64| {
        DateTime::from_timestamp(seconds, 0)
            .map(|at| at.with_timezone(&tz).naive_local().and_utc().timestamp())
    };
    // Invariante: la hora local de `low` es anterior a `local`; la de `high`, no.
    let mut low = target - WINDOW_SECONDS;
    let mut high = target + WINDOW_SECONDS;
    while high - low > 1 {
        let mid = low + (high - low) / 2;
        match local_at(mid) {
            Some(seconds) if seconds >= target => high = mid,
            _ => low = mid,
        }
    }
    DateTime::from_timestamp(high, 0).unwrap_or(DateTime::<Utc>::MAX_UTC)
}

/// Mes del calendario (`YYYY-MM`), interpretado en la zona del workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct YearMonth(NaiveDate);

impl YearMonth {
    /// `None` si no es un mes `YYYY-MM` válido.
    pub fn parse(raw: &str) -> Option<Self> {
        let (year, month) = raw.split_once('-')?;
        let digits = |text: &str| text.bytes().all(|b| b.is_ascii_digit());
        if year.len() != 4 || month.len() != 2 || !digits(year) || !digits(month) {
            return None;
        }
        NaiveDate::from_ymd_opt(year.parse().ok()?, month.parse().ok()?, 1).map(Self)
    }

    /// Mes siguiente; `None` fuera del rango representable.
    pub fn next(self) -> Option<Self> {
        self.0.checked_add_months(Months::new(1)).map(Self)
    }

    /// Meses de `self` a `last`, ambos incluidos; vacío si `last` es anterior.
    /// Corta en `max + 1` elementos para que quien llama detecte el exceso.
    pub fn through(self, last: Self, max: usize) -> Vec<Self> {
        std::iter::successors(Some(self), |month| month.next())
            .take_while(|month| *month <= last)
            .take(max + 1)
            .collect()
    }

    /// Primer instante (UTC) del mes en `tz`.
    pub fn start(self, tz: Tz) -> DateTime<Utc> {
        local_day_start(self.0, tz)
    }
}

impl fmt::Display for YearMonth {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0.format("%Y-%m"))
    }
}

impl<'de> Deserialize<'de> for YearMonth {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(deserializer)?;
        Self::parse(&raw).ok_or_else(|| de::Error::custom("expected a YYYY-MM month"))
    }
}

/// Límite de un rango que admite un instante exacto o un día local.
///
/// - `2026-01-31T23:30:00-04:00` (RFC 3339): ese instante.
/// - `2026-01-31`: un día en la zona horaria del workspace. Como inicio, la
///   medianoche local de ese día; como fin, el día entero queda incluido.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DateOrInstant {
    /// Día local del workspace.
    Date(NaiveDate),
    /// Instante exacto.
    Instant(DateTime<Utc>),
}

impl DateOrInstant {
    /// Instante de inicio (incluido) de un rango que empieza aquí.
    pub fn start(self, tz: Tz) -> DateTime<Utc> {
        match self {
            Self::Date(day) => local_day_start(day, tz),
            Self::Instant(at) => at,
        }
    }

    /// Instante de fin (excluido) de un rango que termina aquí: un día cuenta
    /// entero; un instante es el límite exacto.
    pub fn end(self, tz: Tz) -> DateTime<Utc> {
        match self {
            Self::Date(day) => local_day_end(day, tz),
            Self::Instant(at) => at,
        }
    }

    fn parse(raw: &str) -> Option<Self> {
        if let Ok(at) = DateTime::parse_from_rfc3339(raw) {
            return Some(Self::Instant(at.with_timezone(&Utc)));
        }
        NaiveDate::parse_from_str(raw, "%Y-%m-%d")
            .ok()
            .map(Self::Date)
    }
}

impl<'de> Deserialize<'de> for DateOrInstant {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Visitor;
        impl de::Visitor<'_> for Visitor {
            type Value = DateOrInstant;

            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("an RFC 3339 instant or a YYYY-MM-DD date")
            }

            fn visit_str<E: de::Error>(self, raw: &str) -> Result<Self::Value, E> {
                DateOrInstant::parse(raw)
                    .ok_or_else(|| E::invalid_value(de::Unexpected::Str(raw), &self))
            }
        }
        deserializer.deserialize_str(Visitor)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(raw: &str) -> NaiveDate {
        NaiveDate::parse_from_str(raw, "%Y-%m-%d").unwrap()
    }

    fn utc(raw: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(raw)
            .unwrap()
            .with_timezone(&Utc)
    }

    fn tz(name: &str) -> Tz {
        parse_timezone(name).unwrap()
    }

    #[test]
    fn months_are_strict_and_cross_years() {
        let month = |raw: &str| YearMonth::parse(raw);
        for bad in [
            "2026-13",
            "2026-00",
            "2026-1",
            "26-01",
            "2026-01-01",
            "+026-01",
            "",
        ] {
            assert_eq!(month(bad), None, "{bad}");
        }
        let months = month("2026-11")
            .unwrap()
            .through(month("2027-02").unwrap(), 24);
        let names: Vec<String> = months.iter().map(ToString::to_string).collect();
        assert_eq!(names, ["2026-11", "2026-12", "2027-01", "2027-02"]);
        assert!(
            month("2026-02")
                .unwrap()
                .through(month("2026-01").unwrap(), 24)
                .is_empty()
        );
        assert_eq!(
            month("2026-01")
                .unwrap()
                .through(month("9999-12").unwrap(), 24)
                .len(),
            25
        );
        assert_eq!(
            month("2026-02").unwrap().start(tz("America/La_Paz")),
            utc("2026-02-01T04:00:00Z")
        );
    }

    #[test]
    fn names_are_validated_against_the_iana_database() {
        assert_eq!(parse_timezone("America/La_Paz"), Some(Tz::America__La_Paz));
        assert_eq!(parse_timezone("UTC"), Some(Tz::UTC));
        assert_eq!(parse_timezone("Mars/Olympus_Mons"), None);
        assert_eq!(parse_timezone(""), None);
    }

    #[test]
    fn utc_days_start_at_utc_midnight() {
        let (start, end) = local_days_to_utc(day("2026-01-01"), day("2026-01-31"), Tz::UTC);
        assert_eq!(start, utc("2026-01-01T00:00:00Z"));
        assert_eq!(end, utc("2026-02-01T00:00:00Z"));
    }

    #[test]
    fn la_paz_days_are_shifted_four_hours() {
        let la_paz = tz("America/La_Paz");
        let (start, end) = local_days_to_utc(day("2026-01-01"), day("2026-01-31"), la_paz);
        assert_eq!(start, utc("2026-01-01T04:00:00Z"));
        assert_eq!(end, utc("2026-02-01T04:00:00Z"));
        // 21:00 del 31 de enero en Bolivia sigue siendo enero.
        let late = utc("2026-01-31T23:30:00-04:00");
        assert!(late >= start && late < end);
        assert_eq!(local_date(late, la_paz), day("2026-01-31"));
        assert_eq!(local_date(late, Tz::UTC), day("2026-02-01"));
    }

    #[test]
    fn a_missing_midnight_starts_the_day_at_the_jump() {
        // Chile adelanta el reloj a las 00:00 del 6 de septiembre de 2026:
        // la medianoche no existe y el día empieza a la 01:00 (-03).
        let santiago = tz("America/Santiago");
        assert_eq!(
            local_day_start(day("2026-09-06"), santiago),
            utc("2026-09-06T04:00:00Z")
        );
        assert_eq!(
            local_day_end(day("2026-09-05"), santiago),
            local_day_start(day("2026-09-06"), santiago)
        );
        // El día del salto dura 23 horas.
        assert_eq!(
            local_day_end(day("2026-09-06"), santiago)
                - local_day_start(day("2026-09-06"), santiago),
            chrono::Duration::hours(23)
        );
    }

    #[test]
    fn a_repeated_hour_takes_the_earliest_midnight() {
        // Chile atrasa el reloj a las 24:00 del 4 de abril de 2026: las 23:00
        // del 4 se repiten, la medianoche del 5 es única.
        let santiago = tz("America/Santiago");
        assert_eq!(
            local_day_start(day("2026-04-05"), santiago),
            utc("2026-04-05T04:00:00Z")
        );
        assert_eq!(
            local_day_end(day("2026-04-04"), santiago)
                - local_day_start(day("2026-04-04"), santiago),
            chrono::Duration::hours(25)
        );
    }

    #[test]
    fn ambiguous_local_times_resolve_to_the_earliest_instant() {
        // En Madrid, las 02:30 del 25 de octubre de 2026 ocurren dos veces.
        let madrid = tz("Europe/Madrid");
        let local = day("2026-10-25").and_hms_opt(2, 30, 0).unwrap();
        assert_eq!(
            first_instant_at_or_after(local, madrid),
            utc("2026-10-25T00:30:00Z")
        );
        // Y las 02:30 del 29 de marzo no existen: se salta a las 03:00 (+02).
        let local = day("2026-03-29").and_hms_opt(2, 30, 0).unwrap();
        assert_eq!(
            first_instant_at_or_after(local, madrid),
            utc("2026-03-29T01:00:00Z")
        );
        // Los días de Madrid empiezan a medianoche local, con verano o sin él.
        assert_eq!(
            local_day_start(day("2026-07-01"), madrid),
            utc("2026-06-30T22:00:00Z")
        );
        assert_eq!(
            local_day_start(day("2026-12-01"), madrid),
            utc("2026-11-30T23:00:00Z")
        );
    }

    #[test]
    fn ranges_accept_dates_or_instants() {
        let la_paz = tz("America/La_Paz");
        let date = DateOrInstant::parse("2026-01-31").unwrap();
        assert_eq!(date, DateOrInstant::Date(day("2026-01-31")));
        assert_eq!(date.start(la_paz), utc("2026-01-31T04:00:00Z"));
        assert_eq!(date.end(la_paz), utc("2026-02-01T04:00:00Z"));

        let instant = DateOrInstant::parse("2026-01-31T23:30:00-04:00").unwrap();
        assert_eq!(instant.start(la_paz), utc("2026-02-01T03:30:00Z"));
        assert_eq!(instant.end(Tz::UTC), utc("2026-02-01T03:30:00Z"));

        assert_eq!(DateOrInstant::parse("31/01/2026"), None);
        let parsed: DateOrInstant = serde_json::from_str("\"2026-01-31\"").unwrap();
        assert_eq!(parsed, date);
        assert!(serde_json::from_str::<DateOrInstant>("\"tomorrow\"").is_err());
    }
}

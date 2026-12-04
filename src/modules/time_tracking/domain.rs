//! Reglas puras del registro de tiempo: intervalos válidos, visibilidad de las
//! entradas, rangos de fechas y agregación del resumen. Sin acceso a base de datos.
//!
//! Los días son días locales en la zona horaria del workspace (ADR 0012).

use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use uuid::Uuid;

use crate::shared::errors::AppError;
use crate::shared::time::{Tz, local_day_end, local_day_start};

/// Longitud máxima de la nota de una entrada.
pub const NOTE_MAX: usize = 2000;
/// Días como máximo en un resumen, para acotar el coste de la consulta.
pub const SUMMARY_MAX_DAYS: u64 = 366;

/// Nota opcional de hasta [`NOTE_MAX`] caracteres. Vacía equivale a no tener.
pub fn validate_note(raw: Option<String>) -> Result<Option<String>, AppError> {
    match raw {
        None => Ok(None),
        Some(text) if text.trim().is_empty() => Ok(None),
        Some(text) if text.chars().count() > NOTE_MAX => Err(AppError::invalid_field(
            "note",
            &format!("must have at most {NOTE_MAX} characters"),
        )),
        Some(text) => Ok(Some(text.trim().to_owned())),
    }
}

/// Intervalo de una entrada. Una entrada cerrada exige `stopped_at > started_at`;
/// una en marcha no puede empezar en el futuro.
pub fn validate_interval(
    started_at: DateTime<Utc>,
    stopped_at: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> Result<(), AppError> {
    match stopped_at {
        Some(stopped) if stopped <= started_at => Err(AppError::invalid_field(
            "stopped_at",
            "must be after started_at",
        )),
        None if started_at > now => Err(AppError::invalid_field(
            "started_at",
            "a running timer cannot start in the future",
        )),
        _ => Ok(()),
    }
}

/// Duración en segundos completos. Una entrada en marcha cuenta hasta `now`.
pub fn duration_seconds(
    started_at: DateTime<Utc>,
    stopped_at: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> i64 {
    (stopped_at.unwrap_or(now) - started_at)
        .num_seconds()
        .max(0)
}

/// Qué entradas puede ver un actor dentro de un workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Visibility {
    /// Solo las de este usuario.
    Own(Uuid),
    /// Las de todos los miembros (admin u owner).
    All,
}

impl Visibility {
    /// Admin u owner ven todas; el resto, solo las suyas. Una API key sin rol
    /// de admin no tiene usuario propio y no ve ninguna.
    pub fn for_actor(is_admin: bool, user_id: Option<Uuid>) -> Result<Self, AppError> {
        match (is_admin, user_id) {
            (true, _) => Ok(Self::All),
            (false, Some(user_id)) => Ok(Self::Own(user_id)),
            (false, None) => Err(AppError::Forbidden),
        }
    }

    /// Filtro de usuario efectivo para un listado. Pedir las de otro usuario sin
    /// ser admin es `Forbidden`.
    pub fn user_filter(self, requested: Option<Uuid>) -> Result<Option<Uuid>, AppError> {
        match (self, requested) {
            (Self::All, requested) => Ok(requested),
            (Self::Own(own), None) => Ok(Some(own)),
            (Self::Own(own), Some(requested)) if requested == own => Ok(Some(own)),
            (Self::Own(_), Some(_)) => Err(AppError::Forbidden),
        }
    }

    /// `true` si la entrada de `owner` es visible.
    pub fn can_see(self, owner: Uuid) -> bool {
        match self {
            Self::All => true,
            Self::Own(own) => own == owner,
        }
    }
}

/// Rango de días locales cerrado `[from, to]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DateRange {
    /// Primer día incluido.
    pub from: NaiveDate,
    /// Último día incluido.
    pub to: NaiveDate,
}

impl DateRange {
    /// Valida que `from <= to` y, si se indica, que no supere `max_days` días.
    pub fn new(from: NaiveDate, to: NaiveDate, max_days: Option<u64>) -> Result<Self, AppError> {
        if to < from {
            return Err(AppError::invalid_field("to", "must be on or after from"));
        }
        let days = (to - from).num_days() as u64 + 1;
        if let Some(max) = max_days
            && days > max
        {
            return Err(AppError::invalid_field(
                "to",
                &format!("the range must span at most {max} days"),
            ));
        }
        Ok(Self { from, to })
    }

    /// Inicio del rango: el primer instante de `from` en `tz`.
    pub fn start(&self, tz: Tz) -> DateTime<Utc> {
        local_day_start(self.from, tz)
    }

    /// Fin exclusivo del rango: el primer instante del día siguiente a `to` en `tz`.
    pub fn end_exclusive(&self, tz: Tz) -> DateTime<Utc> {
        local_day_end(self.to, tz)
    }

    /// Cada día del rango con sus límites `[inicio, fin)` en UTC. Un día con
    /// cambio de hora dura 23 o 25 horas.
    pub fn local_days(&self, tz: Tz) -> Vec<LocalDay> {
        self.from
            .iter_days()
            .take_while(|day| *day <= self.to)
            .map(|date| LocalDay {
                date,
                start: local_day_start(date, tz),
                end: local_day_end(date, tz),
            })
            .collect()
    }
}

/// Un día local y el intervalo `[start, end)` que ocupa en UTC.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalDay {
    /// Día local.
    pub date: NaiveDate,
    /// Primer instante del día.
    pub start: DateTime<Utc>,
    /// Primer instante del día siguiente.
    pub end: DateTime<Utc>,
}

/// Límites `(desde, antes de)` de un listado por `started_at`; cada uno es opcional.
pub type StartedBounds = (Option<DateTime<Utc>>, Option<DateTime<Utc>>);

/// Límites opcionales de un listado por `started_at`: desde el inicio del día
/// local `from` hasta el inicio del día siguiente a `to`, en la zona `tz`.
pub fn started_bounds(
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    tz: Tz,
) -> Result<StartedBounds, AppError> {
    if let (Some(from), Some(to)) = (from, to) {
        DateRange::new(from, to, None)?;
    }
    let start = from.map(|day| local_day_start(day, tz));
    let end = to.map(|day| local_day_end(day, tz));
    Ok((start, end))
}

/// Segundos de un proyecto (o sin proyecto) en un día, ya recortados al día.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DaySlice {
    /// Día local del workspace.
    pub date: NaiveDate,
    /// Proyecto; `None` para el tiempo sin proyecto.
    pub project_id: Option<Uuid>,
    /// Segundos registrados.
    pub seconds: i64,
    /// De ellos, segundos facturables.
    pub billable_seconds: i64,
}

/// Totales de un proyecto (o del tiempo sin proyecto) en el rango.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProjectTotal {
    /// Proyecto; `None` para el tiempo sin proyecto.
    pub project_id: Option<Uuid>,
    /// Segundos registrados.
    pub seconds: i64,
    /// De ellos, segundos facturables.
    pub billable_seconds: i64,
}

/// Agrega los cortes por día en totales por proyecto, en orden estable
/// (primero el tiempo sin proyecto, luego por id).
pub fn totals_by_project(slices: &[DaySlice]) -> Vec<ProjectTotal> {
    let mut totals: BTreeMap<Option<Uuid>, (i64, i64)> = BTreeMap::new();
    for slice in slices {
        let entry = totals.entry(slice.project_id).or_default();
        entry.0 += slice.seconds;
        entry.1 += slice.billable_seconds;
    }
    totals
        .into_iter()
        .map(|(project_id, (seconds, billable_seconds))| ProjectTotal {
            project_id,
            seconds,
            billable_seconds,
        })
        .collect()
}

/// Segundos expresados en horas, redondeadas a dos decimales fijos.
pub fn hours(seconds: i64) -> Decimal {
    let mut hours = (Decimal::from(seconds) / Decimal::from(3600)).round_dp(2);
    hours.rescale(2);
    hours
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn at(hour: u32, minute: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 3, hour, minute, 0).unwrap()
    }

    fn day(d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, d).unwrap()
    }

    #[test]
    fn closed_entries_need_a_positive_duration() {
        assert!(validate_interval(at(9, 0), Some(at(10, 0)), at(12, 0)).is_ok());
        assert!(validate_interval(at(9, 0), Some(at(9, 0)), at(12, 0)).is_err());
        assert!(validate_interval(at(10, 0), Some(at(9, 0)), at(12, 0)).is_err());
    }

    #[test]
    fn running_entries_cannot_start_in_the_future() {
        assert!(validate_interval(at(9, 0), None, at(12, 0)).is_ok());
        assert!(validate_interval(at(13, 0), None, at(12, 0)).is_err());
    }

    #[test]
    fn duration_counts_running_entries_until_now() {
        assert_eq!(duration_seconds(at(9, 0), Some(at(9, 30)), at(12, 0)), 1800);
        assert_eq!(duration_seconds(at(11, 0), None, at(12, 0)), 3600);
    }

    #[test]
    fn notes_are_trimmed_and_bounded() {
        assert_eq!(
            validate_note(Some("  hola ".into())).unwrap().unwrap(),
            "hola"
        );
        assert_eq!(validate_note(Some("   ".into())).unwrap(), None);
        assert!(validate_note(Some("x".repeat(NOTE_MAX + 1))).is_err());
    }

    #[test]
    fn non_admins_only_see_their_own_entries() {
        let me = Uuid::now_v7();
        let other = Uuid::now_v7();
        let own = Visibility::for_actor(false, Some(me)).unwrap();
        assert_eq!(own.user_filter(None).unwrap(), Some(me));
        assert_eq!(own.user_filter(Some(me)).unwrap(), Some(me));
        assert!(own.user_filter(Some(other)).is_err());
        assert!(own.can_see(me));
        assert!(!own.can_see(other));
    }

    #[test]
    fn admins_see_everything_and_keys_without_admin_see_nothing() {
        let other = Uuid::now_v7();
        let all = Visibility::for_actor(true, None).unwrap();
        assert_eq!(all.user_filter(None).unwrap(), None);
        assert_eq!(all.user_filter(Some(other)).unwrap(), Some(other));
        assert!(all.can_see(other));
        assert!(Visibility::for_actor(false, None).is_err());
    }

    #[test]
    fn date_ranges_are_ordered_and_bounded() {
        let range = DateRange::new(day(1), day(3), Some(7)).unwrap();
        assert_eq!(
            range.start(Tz::UTC),
            Utc.with_ymd_and_hms(2026, 12, 1, 0, 0, 0).unwrap()
        );
        assert_eq!(
            range.end_exclusive(Tz::UTC),
            Utc.with_ymd_and_hms(2026, 12, 4, 0, 0, 0).unwrap()
        );
        assert_eq!(
            range.start(Tz::America__La_Paz),
            Utc.with_ymd_and_hms(2026, 12, 1, 4, 0, 0).unwrap()
        );
        assert!(DateRange::new(day(3), day(1), None).is_err());
        assert!(DateRange::new(day(1), day(8), Some(7)).is_err());
        assert!(DateRange::new(day(1), day(7), Some(7)).is_ok());
    }

    #[test]
    fn started_bounds_cover_whole_days() {
        let (start, end) = started_bounds(Some(day(2)), Some(day(2)), Tz::UTC).unwrap();
        assert_eq!(
            start,
            Some(Utc.with_ymd_and_hms(2026, 12, 2, 0, 0, 0).unwrap())
        );
        assert_eq!(
            end,
            Some(Utc.with_ymd_and_hms(2026, 12, 3, 0, 0, 0).unwrap())
        );
        assert_eq!(started_bounds(None, None, Tz::UTC).unwrap(), (None, None));
        assert!(started_bounds(Some(day(3)), Some(day(2)), Tz::UTC).is_err());
    }

    #[test]
    fn started_bounds_follow_the_workspace_time_zone() {
        let (start, end) = started_bounds(Some(day(2)), Some(day(2)), Tz::America__La_Paz).unwrap();
        assert_eq!(
            start,
            Some(Utc.with_ymd_and_hms(2026, 12, 2, 4, 0, 0).unwrap())
        );
        assert_eq!(
            end,
            Some(Utc.with_ymd_and_hms(2026, 12, 3, 4, 0, 0).unwrap())
        );
    }

    #[test]
    fn local_days_are_contiguous_across_daylight_saving_changes() {
        // Madrid pasa a horario de verano el 29 de marzo de 2026.
        let range = DateRange::new(
            NaiveDate::from_ymd_opt(2026, 3, 28).unwrap(),
            NaiveDate::from_ymd_opt(2026, 3, 30).unwrap(),
            None,
        )
        .unwrap();
        let days = range.local_days(Tz::Europe__Madrid);
        assert_eq!(days.len(), 3);
        assert_eq!(
            days[0].start,
            Utc.with_ymd_and_hms(2026, 3, 27, 23, 0, 0).unwrap()
        );
        assert_eq!(
            days[1].start,
            Utc.with_ymd_and_hms(2026, 3, 28, 23, 0, 0).unwrap()
        );
        assert_eq!(days[1].end - days[1].start, chrono::Duration::hours(23));
        assert_eq!(
            days[2].start,
            Utc.with_ymd_and_hms(2026, 3, 29, 22, 0, 0).unwrap()
        );
        for pair in days.windows(2) {
            assert_eq!(pair[0].end, pair[1].start);
        }
        assert_eq!(days[2].end, range.end_exclusive(Tz::Europe__Madrid));
    }

    #[test]
    fn totals_add_up_per_project() {
        let project = Uuid::now_v7();
        let slices = [
            DaySlice {
                date: day(1),
                project_id: Some(project),
                seconds: 3600,
                billable_seconds: 3600,
            },
            DaySlice {
                date: day(2),
                project_id: Some(project),
                seconds: 1800,
                billable_seconds: 0,
            },
            DaySlice {
                date: day(2),
                project_id: None,
                seconds: 600,
                billable_seconds: 0,
            },
        ];
        assert_eq!(
            totals_by_project(&slices),
            vec![
                ProjectTotal {
                    project_id: None,
                    seconds: 600,
                    billable_seconds: 0
                },
                ProjectTotal {
                    project_id: Some(project),
                    seconds: 5400,
                    billable_seconds: 3600
                },
            ]
        );
    }

    #[test]
    fn hours_are_rounded_to_two_decimals() {
        assert_eq!(hours(5400).to_string(), "1.50");
        assert_eq!(hours(1).to_string(), "0.00");
        assert_eq!(hours(1000).to_string(), "0.28");
    }
}

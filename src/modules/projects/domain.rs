//! Reglas puras de proyectos y tareas: estados, prioridades, validaciones,
//! `completed_at`, ciclos de subtareas y orden. Sin acceso a base de datos.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer, Serialize, de};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::shared::errors::AppError;
use crate::shared::money::CurrencyCode;

/// Longitud máxima de una descripción en markdown.
pub const DESCRIPTION_MAX: usize = 100_000;
/// Hueco entre posiciones consecutivas: permite intercalar tareas sin renumerar.
pub const POSITION_GAP: i64 = 1024;

macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($(#[$vmeta:meta])* $variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
        #[serde(rename_all = "snake_case")]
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
    /// Estado de un proyecto.
    ProjectStatus {
        /// En curso.
        Active => "active",
        /// En pausa.
        OnHold => "on_hold",
        /// Terminado.
        Completed => "completed",
        /// Archivado: fuera de las vistas habituales, pero conservado.
        Archived => "archived",
    }
}

text_enum! {
    /// Estado de una tarea. Solo `done` lleva `completed_at`.
    TaskStatus {
        /// Pendiente.
        Todo => "todo",
        /// En curso.
        InProgress => "in_progress",
        /// Terminada.
        Done => "done",
        /// Descartada; no cuenta como terminada.
        Cancelled => "cancelled",
    }
}

text_enum! {
    /// Prioridad de una tarea.
    TaskPriority {
        /// Baja.
        Low => "low",
        /// Media (valor por defecto).
        Medium => "medium",
        /// Alta.
        High => "high",
        /// Urgente.
        Urgent => "urgent",
    }
}

/// Valor guardado en la base que no corresponde a ningún estado conocido.
pub fn corrupt(what: &str) -> AppError {
    AppError::internal(std::io::Error::other(format!("unknown {what} in database")))
}

fn bounded_text(field: &str, raw: &str, max: usize) -> Result<String, AppError> {
    let text = raw.trim();
    if (1..=max).contains(&text.chars().count()) {
        Ok(text.to_owned())
    } else {
        Err(AppError::invalid_field(
            field,
            &format!("must have between 1 and {max} characters"),
        ))
    }
}

/// Nombre de proyecto de 1 a 200 caracteres, sin espacios en los extremos.
pub fn validate_project_name(raw: &str) -> Result<String, AppError> {
    bounded_text("name", raw, 200)
}

/// Título de tarea de 1 a 500 caracteres, sin espacios en los extremos.
pub fn validate_task_title(raw: &str) -> Result<String, AppError> {
    bounded_text("title", raw, 500)
}

/// Descripción en markdown. Se guarda tal cual; una cadena vacía equivale a no tener.
pub fn validate_description(raw: Option<String>) -> Result<Option<String>, AppError> {
    match raw {
        None => Ok(None),
        Some(text) if text.trim().is_empty() => Ok(None),
        Some(text) if text.chars().count() > DESCRIPTION_MAX => Err(AppError::invalid_field(
            "description",
            &format!("must have at most {DESCRIPTION_MAX} characters"),
        )),
        Some(text) => Ok(Some(text)),
    }
}

/// Color `#rrggbb`; se normaliza a minúsculas.
pub fn validate_color(raw: &str) -> Result<String, AppError> {
    let color = raw.trim().to_ascii_lowercase();
    let valid = color.len() == 7
        && color.starts_with('#')
        && color[1..].chars().all(|c| c.is_ascii_hexdigit());
    if valid {
        Ok(color)
    } else {
        Err(AppError::invalid_field(
            "color",
            "must be a hex color such as #3b82f6",
        ))
    }
}

/// Icono: un emoji o un nombre corto, de 1 a 64 caracteres.
pub fn validate_icon(raw: &str) -> Result<String, AppError> {
    bounded_text("icon", raw, 64)
}

/// La fecha límite no puede ser anterior a la de inicio.
pub fn validate_dates(start: Option<NaiveDate>, due: Option<NaiveDate>) -> Result<(), AppError> {
    match (start, due) {
        (Some(start), Some(due)) if due < start => Err(AppError::invalid_field(
            "due_date",
            "must be on or after start_date",
        )),
        _ => Ok(()),
    }
}

/// Mayor importe que cabe en `NUMERIC(38, 18)`: 20 dígitos enteros.
fn rate_fits_column(amount: Decimal) -> bool {
    amount < Decimal::from(10u64.pow(19)) * Decimal::TEN && amount.scale() <= 18
}

/// Tarifa por hora: importe no negativo que cabe en la columna y divisa válida.
pub fn validate_hourly_rate(
    amount: Decimal,
    currency: &CurrencyCode,
) -> Result<(Decimal, CurrencyCode), AppError> {
    if amount.is_sign_negative() && !amount.is_zero() {
        return Err(AppError::invalid_field(
            "hourly_rate.amount",
            "must not be negative",
        ));
    }
    if !rate_fits_column(amount) {
        return Err(AppError::invalid_field(
            "hourly_rate.amount",
            "must have at most 20 integer digits and 18 decimals",
        ));
    }
    Ok((amount.normalize(), currency.clone()))
}

/// `completed_at` tras un cambio de estado. Al entrar en `done` se fija a `now`;
/// si ya estaba en `done` se conserva la fecha original; cualquier otro estado lo borra.
pub fn completed_at_after(
    new_status: TaskStatus,
    previous: Option<(TaskStatus, Option<DateTime<Utc>>)>,
    now: DateTime<Utc>,
) -> Option<DateTime<Utc>> {
    match (new_status, previous) {
        (TaskStatus::Done, Some((TaskStatus::Done, Some(at)))) => Some(at),
        (TaskStatus::Done, _) => Some(now),
        _ => None,
    }
}

/// `true` si colgar `task_id` de un padre cuya cadena de ancestros (el propio
/// padre incluido) es `parent_chain` formaría un ciclo.
pub fn creates_cycle(task_id: Uuid, parent_chain: &[Uuid]) -> bool {
    parent_chain.contains(&task_id)
}

/// Posición para añadir una tarea al final de sus hermanas.
pub fn next_position(current_max: Option<i64>) -> i64 {
    current_max.map_or(POSITION_GAP, |max| max.saturating_add(POSITION_GAP))
}

/// Orden de los listados de proyectos.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProjectSort {
    /// Más recientes primero (`-created_at`, por defecto).
    NewestFirst,
    /// Más antiguos primero (`created_at`).
    OldestFirst,
}

impl ProjectSort {
    /// `None` aplica el orden por defecto.
    pub fn parse(raw: Option<&str>) -> Result<Self, AppError> {
        match raw {
            None | Some("-created_at") => Ok(Self::NewestFirst),
            Some("created_at") => Ok(Self::OldestFirst),
            Some(_) => Err(AppError::invalid_field(
                "sort",
                "must be created_at or -created_at",
            )),
        }
    }
}

/// Orden de los listados de tareas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskSort {
    /// Por `position` y luego por id (por defecto).
    Position,
    /// Más antiguas primero (`created_at`).
    OldestFirst,
    /// Más recientes primero (`-created_at`).
    NewestFirst,
}

impl TaskSort {
    /// `None` aplica el orden por defecto.
    pub fn parse(raw: Option<&str>) -> Result<Self, AppError> {
        match raw {
            None | Some("position") => Ok(Self::Position),
            Some("created_at") => Ok(Self::OldestFirst),
            Some("-created_at") => Ok(Self::NewestFirst),
            Some(_) => Err(AppError::invalid_field(
                "sort",
                "must be position, created_at or -created_at",
            )),
        }
    }
}

/// Límite de fecha del listado de tareas del workspace: un día ISO 8601 o
/// `today`, el día local del workspace (ADR 0012).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DayBound {
    /// El día local del workspace en el momento de la petición.
    Today,
    /// Un día concreto.
    Date(NaiveDate),
}

impl DayBound {
    /// `None` si no es `today` ni una fecha `YYYY-MM-DD`.
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "today" => Some(Self::Today),
            _ => raw.parse().ok().map(Self::Date),
        }
    }

    /// Día que representa, sabiendo cuál es hoy.
    pub fn resolve(self, today: NaiveDate) -> NaiveDate {
        match self {
            Self::Today => today,
            Self::Date(day) => day,
        }
    }
}

impl<'de> Deserialize<'de> for DayBound {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(deserializer)?;
        Self::parse(&raw).ok_or_else(|| de::Error::custom("expected `today` or a YYYY-MM-DD date"))
    }
}

/// Selecciones predefinidas del listado de tareas del workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TaskAgenda {
    /// La agenda del día local del workspace: tareas en curso, tareas por hacer
    /// que vencen hoy o antes, y tareas hechas que vencían hoy o se cerraron
    /// hoy. Nunca las canceladas.
    Today,
}

/// Cursor opaco de los listados ordenados por `(position, id)`. El cursor común
/// (`shared::pagination::Cursor`) solo sirve para órdenes por fecha.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PositionCursor {
    /// Posición de la última fila vista.
    pub position: i64,
    /// Id de la última fila vista; desempata.
    pub id: Uuid,
}

impl PositionCursor {
    /// Codifica el cursor como texto base64url.
    pub fn encode(&self) -> String {
        URL_SAFE_NO_PAD.encode(format!("pos|{}|{}", self.position, self.id))
    }

    /// Decodifica un cursor; un texto manipulado es `VALIDATION_FAILED`.
    pub fn decode(token: &str) -> Result<Self, AppError> {
        let invalid = || AppError::invalid_field("cursor", "malformed cursor");
        let bytes = URL_SAFE_NO_PAD.decode(token).map_err(|_| invalid())?;
        let text = String::from_utf8(bytes).map_err(|_| invalid())?;
        let mut parts = text.split('|');
        let (Some("pos"), Some(position), Some(id), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(invalid());
        };
        Ok(Self {
            position: position.parse().map_err(|_| invalid())?,
            id: Uuid::parse_str(id).map_err(|_| invalid())?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use std::str::FromStr;

    fn at(hour: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 3, hour, 0, 0).unwrap()
    }

    #[test]
    fn enums_roundtrip_through_text() {
        for status in [
            ProjectStatus::Active,
            ProjectStatus::OnHold,
            ProjectStatus::Completed,
            ProjectStatus::Archived,
        ] {
            assert_eq!(ProjectStatus::parse(status.as_str()), Some(status));
        }
        for status in [
            TaskStatus::Todo,
            TaskStatus::InProgress,
            TaskStatus::Done,
            TaskStatus::Cancelled,
        ] {
            assert_eq!(TaskStatus::parse(status.as_str()), Some(status));
        }
        for priority in [
            TaskPriority::Low,
            TaskPriority::Medium,
            TaskPriority::High,
            TaskPriority::Urgent,
        ] {
            assert_eq!(TaskPriority::parse(priority.as_str()), Some(priority));
        }
        assert_eq!(TaskStatus::parse("finished"), None);
        assert_eq!(
            serde_json::to_string(&ProjectStatus::OnHold).unwrap(),
            "\"on_hold\""
        );
    }

    #[test]
    fn entering_done_sets_completed_at() {
        assert_eq!(
            completed_at_after(TaskStatus::Done, Some((TaskStatus::Todo, None)), at(9)),
            Some(at(9))
        );
        assert_eq!(
            completed_at_after(TaskStatus::Done, None, at(9)),
            Some(at(9))
        );
    }

    #[test]
    fn staying_done_keeps_the_original_completion() {
        assert_eq!(
            completed_at_after(
                TaskStatus::Done,
                Some((TaskStatus::Done, Some(at(8)))),
                at(9)
            ),
            Some(at(8))
        );
    }

    #[test]
    fn leaving_done_clears_completed_at() {
        for status in [
            TaskStatus::Todo,
            TaskStatus::InProgress,
            TaskStatus::Cancelled,
        ] {
            assert_eq!(
                completed_at_after(status, Some((TaskStatus::Done, Some(at(8)))), at(9)),
                None
            );
        }
    }

    #[test]
    fn cycles_are_detected_through_the_parent_chain() {
        let (a, b, c) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        // a -> b -> c: colgar `a` de `c` cierra el ciclo.
        assert!(creates_cycle(a, &[c, b, a]));
        // Colgarse de sí misma también es un ciclo.
        assert!(creates_cycle(a, &[a]));
        assert!(!creates_cycle(a, &[c, b]));
    }

    #[test]
    fn positions_leave_gaps_and_never_overflow() {
        assert_eq!(next_position(None), POSITION_GAP);
        assert_eq!(next_position(Some(2048)), 2048 + POSITION_GAP);
        assert_eq!(next_position(Some(i64::MAX)), i64::MAX);
    }

    #[test]
    fn dates_must_be_ordered() {
        let d = |day| NaiveDate::from_ymd_opt(2026, 12, day).unwrap();
        assert!(validate_dates(Some(d(1)), Some(d(1))).is_ok());
        assert!(validate_dates(Some(d(2)), Some(d(1))).is_err());
        assert!(validate_dates(None, Some(d(1))).is_ok());
    }

    #[test]
    fn texts_are_trimmed_and_bounded() {
        assert_eq!(validate_project_name("  Web  ").unwrap(), "Web");
        assert!(validate_project_name("   ").is_err());
        assert!(validate_project_name(&"x".repeat(201)).is_err());
        assert!(validate_task_title(&"x".repeat(500)).is_ok());
        assert_eq!(validate_description(Some("  ".into())).unwrap(), None);
        assert!(validate_description(Some("x".repeat(DESCRIPTION_MAX + 1))).is_err());
    }

    #[test]
    fn colors_are_hex_and_lowercase() {
        assert_eq!(validate_color("#3B82F6").unwrap(), "#3b82f6");
        for bad in ["3b82f6", "#3b82f", "#zzzzzz", "red"] {
            assert!(validate_color(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn hourly_rates_must_fit_and_not_be_negative() {
        let usd = CurrencyCode::new("USD").unwrap();
        let (amount, _) = validate_hourly_rate(Decimal::from_str("45.50").unwrap(), &usd).unwrap();
        assert_eq!(amount.to_string(), "45.5");
        assert!(validate_hourly_rate(Decimal::from_str("-1").unwrap(), &usd).is_err());
        assert!(
            validate_hourly_rate(Decimal::from_str("100000000000000000000").unwrap(), &usd)
                .is_err()
        );
        assert!(validate_hourly_rate(Decimal::from_str("0").unwrap(), &usd).is_ok());
    }

    #[test]
    fn sorts_parse_or_fail_validation() {
        assert_eq!(ProjectSort::parse(None).unwrap(), ProjectSort::NewestFirst);
        assert_eq!(
            ProjectSort::parse(Some("created_at")).unwrap(),
            ProjectSort::OldestFirst
        );
        assert!(ProjectSort::parse(Some("name")).is_err());
        assert_eq!(TaskSort::parse(None).unwrap(), TaskSort::Position);
        assert_eq!(
            TaskSort::parse(Some("-created_at")).unwrap(),
            TaskSort::NewestFirst
        );
        assert!(TaskSort::parse(Some("priority")).is_err());
    }

    #[test]
    fn position_cursor_roundtrips_and_rejects_garbage() {
        let cursor = PositionCursor {
            position: -42,
            id: Uuid::now_v7(),
        };
        assert_eq!(PositionCursor::decode(&cursor.encode()).unwrap(), cursor);
        assert!(PositionCursor::decode("nope").is_err());
        let foreign = URL_SAFE_NO_PAD.encode("2026-01-01T00:00:00Z|x");
        assert!(PositionCursor::decode(&foreign).is_err());
    }
}

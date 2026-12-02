//! Paginación por cursor opaco. El cursor codifica (created_at, id) para que
//! el orden sea estable aunque se inserten filas nuevas.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::shared::errors::AppError;

/// Tamaño de página por defecto.
pub const DEFAULT_LIMIT: u32 = 25;
/// Tamaño de página máximo.
pub const MAX_LIMIT: u32 = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
/// Tamaño de página validado (1 a `MAX_LIMIT`).
pub struct Limit(u32);

impl Limit {
    /// `None` aplica el valor por defecto. Fuera de 1..=MAX_LIMIT es un error.
    pub fn parse(raw: Option<u32>) -> Result<Self, AppError> {
        match raw.unwrap_or(DEFAULT_LIMIT) {
            n @ 1..=MAX_LIMIT => Ok(Self(n)),
            _ => Err(AppError::invalid_field(
                "limit",
                &format!("must be between 1 and {MAX_LIMIT}"),
            )),
        }
    }

    /// Valor numérico del límite.
    pub fn get(self) -> u32 {
        self.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
/// Posición en una colección ordenada por `(created_at, id)`.
pub struct Cursor {
    /// Marca de tiempo de la última fila vista.
    pub created_at: DateTime<Utc>,
    /// Id de la última fila vista; desempata.
    pub id: Uuid,
}

impl Cursor {
    /// Codifica el cursor como texto opaco base64url.
    pub fn encode(&self) -> String {
        let raw = format!("{}|{}", self.created_at.to_rfc3339(), self.id);
        URL_SAFE_NO_PAD.encode(raw)
    }

    /// Decodifica un cursor; un texto manipulado es `VALIDATION_FAILED`.
    pub fn decode(token: &str) -> Result<Self, AppError> {
        let invalid = || AppError::invalid_field("cursor", "malformed cursor");
        let bytes = URL_SAFE_NO_PAD.decode(token).map_err(|_| invalid())?;
        let text = String::from_utf8(bytes).map_err(|_| invalid())?;
        let (ts, id) = text.split_once('|').ok_or_else(invalid)?;
        Ok(Self {
            created_at: DateTime::parse_from_rfc3339(ts)
                .map_err(|_| invalid())?
                .with_timezone(&Utc),
            id: Uuid::parse_str(id).map_err(|_| invalid())?,
        })
    }
}

/// Parámetros de paginación de cualquier colección: `?limit=&cursor=`.
#[derive(Debug, Default, Clone, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PageQuery {
    /// Número máximo de elementos por página (1 a 100, 25 por defecto).
    pub limit: Option<u32>,
    /// Cursor opaco devuelto como `next_cursor` por la página anterior.
    pub cursor: Option<String>,
}

/// Petición de página ya validada.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PageRequest {
    /// Tamaño de página.
    pub limit: Limit,
    /// Última posición vista; `None` para la primera página.
    pub after: Option<Cursor>,
}

impl PageQuery {
    /// Valida `limit` y decodifica `cursor`. Cualquier fallo es `VALIDATION_FAILED`.
    pub fn parse(&self) -> Result<PageRequest, AppError> {
        Ok(PageRequest {
            limit: Limit::parse(self.limit)?,
            after: self.cursor.as_deref().map(Cursor::decode).transpose()?,
        })
    }
}

impl PageRequest {
    /// Primera página con el tamaño por defecto.
    pub fn first() -> Self {
        Self {
            limit: Limit(DEFAULT_LIMIT),
            after: None,
        }
    }

    /// Filas a pedir a la base: una más que el límite, para saber si hay otra página.
    pub fn fetch_limit(&self) -> i64 {
        i64::from(self.limit.get()) + 1
    }

    /// `created_at` del cursor, para la condición keyset del SQL.
    pub fn after_created_at(&self) -> Option<DateTime<Utc>> {
        self.after.map(|cursor| cursor.created_at)
    }

    /// `id` del cursor, desempate de la condición keyset.
    pub fn after_id(&self) -> Option<Uuid> {
        self.after.map(|cursor| cursor.id)
    }
}

/// Recorta las filas pedidas con [`PageRequest::fetch_limit`] y calcula el cursor
/// siguiente a partir de la última fila conservada. `key` debe devolver la misma
/// pareja `(created_at, id)` que ordena la consulta.
pub fn split_page<R>(
    mut rows: Vec<R>,
    limit: Limit,
    key: impl Fn(&R) -> Cursor,
) -> (Vec<R>, Option<String>) {
    let limit = limit.get() as usize;
    if rows.len() > limit {
        rows.truncate(limit);
        let next = rows.last().map(|row| key(row).encode());
        (rows, next)
    } else {
        (rows, None)
    }
}

/// Página de una colección. `next_cursor` es `null` en la última página.
#[derive(Debug, Serialize, ToSchema)]
pub struct Page<T> {
    /// Elementos de esta página, en orden estable.
    pub data: Vec<T>,
    /// Cursor para pedir la página siguiente, o `null` si no hay más.
    pub next_cursor: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn limit_defaults_and_bounds() {
        assert_eq!(Limit::parse(None).unwrap().get(), DEFAULT_LIMIT);
        assert_eq!(Limit::parse(Some(MAX_LIMIT)).unwrap().get(), MAX_LIMIT);
        assert!(Limit::parse(Some(0)).is_err());
        assert!(Limit::parse(Some(MAX_LIMIT + 1)).is_err());
    }

    #[test]
    fn cursor_roundtrips() {
        let cursor = Cursor {
            created_at: Utc.with_ymd_and_hms(2026, 11, 23, 12, 0, 0).unwrap(),
            id: Uuid::now_v7(),
        };
        assert_eq!(Cursor::decode(&cursor.encode()).unwrap(), cursor);
    }

    #[test]
    fn cursor_keeps_microsecond_precision() {
        let cursor = Cursor {
            created_at: Utc.with_ymd_and_hms(2026, 1, 2, 3, 4, 5).unwrap()
                + chrono::Duration::microseconds(123_456),
            id: Uuid::now_v7(),
        };
        assert_eq!(Cursor::decode(&cursor.encode()).unwrap(), cursor);
    }

    fn cursor_for(n: i64) -> Cursor {
        Cursor {
            created_at: Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap()
                + chrono::Duration::seconds(n),
            id: Uuid::nil(),
        }
    }

    #[test]
    fn split_page_without_extra_row_has_no_next_cursor() {
        let limit = Limit::parse(Some(3)).unwrap();
        let (rows, next) = split_page(vec![1, 2, 3], limit, |n| cursor_for(*n));
        assert_eq!(rows, vec![1, 2, 3]);
        assert_eq!(next, None);
    }

    #[test]
    fn split_page_with_extra_row_points_at_the_last_kept_row() {
        let limit = Limit::parse(Some(2)).unwrap();
        let (rows, next) = split_page(vec![1, 2, 3], limit, |n| cursor_for(*n));
        assert_eq!(rows, vec![1, 2]);
        assert_eq!(Cursor::decode(&next.unwrap()).unwrap(), cursor_for(2));
    }

    #[test]
    fn page_query_rejects_bad_cursor_and_limit() {
        let bad_cursor = PageQuery {
            limit: None,
            cursor: Some("nope".into()),
        };
        assert!(bad_cursor.parse().is_err());
        let bad_limit = PageQuery {
            limit: Some(0),
            cursor: None,
        };
        assert!(bad_limit.parse().is_err());
        assert_eq!(PageQuery::default().parse().unwrap(), PageRequest::first());
    }

    #[test]
    fn garbage_cursor_is_a_validation_error() {
        assert!(matches!(
            Cursor::decode("!!!not-base64"),
            Err(AppError::Validation { .. })
        ));
    }
}

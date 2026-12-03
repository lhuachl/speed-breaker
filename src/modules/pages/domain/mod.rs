//! Reglas puras del módulo pages: árbol de páginas, validaciones, bloques e
//! índice fraccionario. Sin acceso a base de datos ni a red.

pub mod blocks;
pub mod fractional_index;

use uuid::Uuid;

use crate::shared::errors::AppError;

/// Tipo de entidad con el que las páginas participan en enlaces y menciones.
pub const PAGE_ENTITY_TYPE: &str = "page";
/// Máximo de caracteres de un título.
pub const MAX_TITLE_CHARS: usize = 200;
/// Máximo de caracteres de un icono (emoji o nombre corto).
pub const MAX_ICON_CHARS: usize = 32;
/// Máximo de caracteres de una consulta de búsqueda.
pub const MAX_QUERY_CHARS: usize = 200;

/// Título de 0 a [`MAX_TITLE_CHARS`] caracteres, sin espacios en los extremos.
/// Un título vacío es válido: la página aún no tiene nombre.
pub fn validate_title(raw: &str) -> Result<String, AppError> {
    let title = raw.trim();
    if title.chars().count() <= MAX_TITLE_CHARS {
        Ok(title.to_owned())
    } else {
        Err(AppError::invalid_field(
            "title",
            &format!("must have at most {MAX_TITLE_CHARS} characters"),
        ))
    }
}

/// Icono opcional de 1 a [`MAX_ICON_CHARS`] caracteres. Una cadena vacía lo quita.
pub fn validate_icon(raw: Option<&str>) -> Result<Option<String>, AppError> {
    match raw.map(str::trim) {
        None | Some("") => Ok(None),
        Some(icon) if icon.chars().count() <= MAX_ICON_CHARS => Ok(Some(icon.to_owned())),
        Some(_) => Err(AppError::invalid_field(
            "icon",
            &format!("must have at most {MAX_ICON_CHARS} characters"),
        )),
    }
}

/// Nombre de tipo de entidad: `^[a-z][a-z0-9_]{0,39}$`, como `page` o `project`.
pub fn validate_entity_type(field: &str, raw: &str) -> Result<String, AppError> {
    let mut chars = raw.chars();
    let valid = raw.len() <= 40
        && chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    if valid {
        Ok(raw.to_owned())
    } else {
        Err(AppError::invalid_field(
            field,
            "must be an entity type such as `page` or `project`",
        ))
    }
}

/// `true` si colgar `page_id` de `new_parent` crea un ciclo. `parent_chain` son
/// los ancestros de `new_parent` (de su padre hacia la raíz).
pub fn creates_cycle(page_id: Uuid, new_parent: Uuid, parent_chain: &[Uuid]) -> bool {
    new_parent == page_id || parent_chain.contains(&page_id)
}

/// Consulta de búsqueda: de 1 a [`MAX_QUERY_CHARS`] caracteres útiles.
pub fn validate_search_query(raw: &str) -> Result<String, AppError> {
    let query = raw.trim();
    let len = query.chars().count();
    if (1..=MAX_QUERY_CHARS).contains(&len) {
        Ok(query.to_owned())
    } else {
        Err(AppError::invalid_field(
            "q",
            &format!("must have between 1 and {MAX_QUERY_CHARS} characters"),
        ))
    }
}

/// Máximo de resultados de búsqueda por petición.
pub const MAX_SEARCH_LIMIT: u32 = 50;
/// Resultados de búsqueda por defecto.
pub const DEFAULT_SEARCH_LIMIT: u32 = 20;

/// Límite de resultados de búsqueda: 1 a [`MAX_SEARCH_LIMIT`], [`DEFAULT_SEARCH_LIMIT`] por defecto.
pub fn search_limit(raw: Option<u32>) -> Result<u32, AppError> {
    match raw.unwrap_or(DEFAULT_SEARCH_LIMIT) {
        n @ 1..=MAX_SEARCH_LIMIT => Ok(n),
        _ => Err(AppError::invalid_field(
            "limit",
            &format!("must be between 1 and {MAX_SEARCH_LIMIT}"),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_are_trimmed_and_bounded() {
        assert_eq!(validate_title("  Notas  ").unwrap(), "Notas");
        assert_eq!(validate_title("").unwrap(), "");
        assert!(validate_title(&"a".repeat(MAX_TITLE_CHARS)).is_ok());
        assert!(validate_title(&"a".repeat(MAX_TITLE_CHARS + 1)).is_err());
    }

    #[test]
    fn icons_are_optional_and_bounded() {
        assert_eq!(validate_icon(None).unwrap(), None);
        assert_eq!(validate_icon(Some(" ")).unwrap(), None);
        assert_eq!(validate_icon(Some("📒")).unwrap(), Some("📒".to_owned()));
        assert!(validate_icon(Some(&"x".repeat(MAX_ICON_CHARS + 1))).is_err());
    }

    #[test]
    fn entity_types_are_snake_case_identifiers() {
        for ok in ["page", "project", "finance_transaction", "a1"] {
            assert!(validate_entity_type("t", ok).is_ok(), "{ok}");
        }
        for bad in ["", "Page", "1page", "pa-ge", "page ", &"a".repeat(41)] {
            assert!(validate_entity_type("t", bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn cycles_are_detected() {
        let (a, b, c) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(3));
        // a -> b -> c (c es raíz). Mover c bajo a crea un ciclo.
        assert!(creates_cycle(c, a, &[b, c]));
        assert!(creates_cycle(a, a, &[]));
        assert!(!creates_cycle(a, c, &[]));
        assert!(!creates_cycle(b, c, &[]));
    }

    #[test]
    fn search_inputs_are_bounded() {
        assert!(validate_search_query("  ").is_err());
        assert_eq!(validate_search_query(" plan ").unwrap(), "plan");
        assert!(validate_search_query(&"q".repeat(MAX_QUERY_CHARS + 1)).is_err());
        assert_eq!(search_limit(None).unwrap(), DEFAULT_SEARCH_LIMIT);
        assert!(search_limit(Some(0)).is_err());
        assert!(search_limit(Some(MAX_SEARCH_LIMIT + 1)).is_err());
    }
}

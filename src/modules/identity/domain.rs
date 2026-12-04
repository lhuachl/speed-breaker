//! Reglas puras del dominio de identidad: roles, validaciones y decisiones de
//! vinculación. Sin acceso a base de datos ni a red.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::shared::errors::AppError;
use crate::shared::time::parse_timezone;

/// Roles de workspace, de menor a mayor privilegio. El orden del `enum` define
/// la jerarquía: un actor solo puede asignar roles iguales o inferiores al suyo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Solo lectura.
    Viewer,
    /// Lectura y escritura de recursos.
    Editor,
    /// Gestiona miembros, invitaciones y API keys.
    Admin,
    /// Propietario; no se modifica ni se quita por la API.
    Owner,
}

impl Role {
    /// Nombre del rol en la API y en la base de datos.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Viewer => "viewer",
            Self::Editor => "editor",
            Self::Admin => "admin",
            Self::Owner => "owner",
        }
    }

    /// Rol a partir de su nombre; `None` si no existe.
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "viewer" => Some(Self::Viewer),
            "editor" => Some(Self::Editor),
            "admin" => Some(Self::Admin),
            "owner" => Some(Self::Owner),
            _ => None,
        }
    }

    /// `true` si este rol cumple el mínimo requerido.
    pub fn satisfies(self, required: Role) -> bool {
        self >= required
    }
}

/// Roles que se pueden asignar mediante invitación o API key. `owner` no es
/// asignable en el MVP: la propiedad no se transfiere por la API todavía.
pub fn assignable(role: Role) -> Result<Role, AppError> {
    match role {
        Role::Owner => Err(AppError::invalid_field(
            "role",
            "owner cannot be assigned; use admin, editor or viewer",
        )),
        other => Ok(other),
    }
}

/// Normaliza y valida un email: minúsculas, sin espacios y forma `local@dominio.tld`.
pub fn normalize_email(raw: &str) -> Result<String, AppError> {
    let email = raw.trim().to_lowercase();
    let invalid = || AppError::invalid_field("email", "must be a valid email address");

    if email.len() > 254 || email.chars().any(char::is_whitespace) {
        return Err(invalid());
    }
    let (local, domain) = email.split_once('@').ok_or_else(invalid)?;
    let domain_ok = domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !domain.contains("..");
    if local.is_empty() || !domain_ok || domain.contains('@') {
        return Err(invalid());
    }
    Ok(email)
}

/// Exige entre 12 y 128 caracteres.
pub fn validate_password(raw: &str) -> Result<(), AppError> {
    let len = raw.chars().count();
    if (12..=128).contains(&len) {
        Ok(())
    } else {
        Err(AppError::invalid_field(
            "password",
            "must have between 12 and 128 characters",
        ))
    }
}

/// Nombre visible de 1 a 80 caracteres, sin espacios en los extremos.
pub fn validate_display_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    if (1..=80).contains(&name.chars().count()) {
        Ok(name.to_owned())
    } else {
        Err(AppError::invalid_field(
            "display_name",
            "must have between 1 and 80 characters",
        ))
    }
}

/// Límite de la columna `api_keys.name` (CHECK de 80 caracteres).
pub fn validate_api_key_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    if (1..=80).contains(&name.chars().count()) {
        Ok(name.to_owned())
    } else {
        Err(AppError::invalid_field(
            "name",
            "must have between 1 and 80 characters",
        ))
    }
}

/// Nombre de workspace de 1 a 120 caracteres.
pub fn validate_workspace_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    if (1..=120).contains(&name.chars().count()) {
        Ok(name.to_owned())
    } else {
        Err(AppError::invalid_field(
            "name",
            "must have between 1 and 120 characters",
        ))
    }
}

/// Zona horaria IANA existente (`Europe/Madrid`, `America/La_Paz`, `UTC`…),
/// validada contra la base de datos de zonas de `chrono-tz`. Devuelve el nombre
/// canónico.
pub fn validate_timezone(raw: &str) -> Result<String, AppError> {
    parse_timezone(raw.trim())
        .map(|tz| tz.name().to_owned())
        .ok_or_else(|| {
            AppError::invalid_field(
                "timezone",
                "must be an IANA time zone name such as Europe/Madrid",
            )
        })
}

/// Resultado de cruzar una identidad de Google con los usuarios existentes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GoogleLink {
    /// Ya existe una identidad de Google para ese `sub`: se inicia sesión.
    SignIn,
    /// Existe un usuario con ese email y Google lo confirma: se enlaza la identidad.
    LinkExistingUser,
    /// No existe nadie con ese email: se crea un usuario nuevo.
    CreateUser,
    /// Google no confirma el email: nunca se enlaza ni se crea por esa vía.
    RejectUnverifiedEmail,
}

/// Regla de vinculación de cuentas Google. Nunca se enlaza por email sin verificar,
/// porque permitiría apropiarse de una cuenta ajena con un email no confirmado.
pub fn decide_google_link(
    identity_exists: bool,
    email_owner_exists: bool,
    email_verified: bool,
) -> GoogleLink {
    if identity_exists {
        GoogleLink::SignIn
    } else if !email_verified {
        GoogleLink::RejectUnverifiedEmail
    } else if email_owner_exists {
        GoogleLink::LinkExistingUser
    } else {
        GoogleLink::CreateUser
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_are_ordered_by_privilege() {
        assert!(Role::Owner.satisfies(Role::Admin));
        assert!(Role::Admin.satisfies(Role::Editor));
        assert!(Role::Editor.satisfies(Role::Viewer));
        assert!(!Role::Viewer.satisfies(Role::Editor));
        assert!(!Role::Editor.satisfies(Role::Admin));
    }

    #[test]
    fn role_strings_roundtrip() {
        for role in [Role::Viewer, Role::Editor, Role::Admin, Role::Owner] {
            assert_eq!(Role::parse(role.as_str()), Some(role));
        }
        assert_eq!(Role::parse("superuser"), None);
    }

    #[test]
    fn owner_is_not_assignable() {
        assert!(assignable(Role::Owner).is_err());
        assert_eq!(assignable(Role::Editor).unwrap(), Role::Editor);
    }

    #[test]
    fn emails_are_normalized() {
        assert_eq!(
            normalize_email("  Ana@Example.COM ").unwrap(),
            "ana@example.com"
        );
    }

    #[test]
    fn malformed_emails_are_rejected() {
        for bad in [
            "",
            "ana",
            "@example.com",
            "ana@",
            "ana@example",
            "a b@x.com",
            "a@@x.com",
            "a@.x.com",
            "a@x..com",
        ] {
            assert!(normalize_email(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn password_length_is_enforced() {
        assert!(validate_password("short").is_err());
        assert!(validate_password("long enough pass").is_ok());
    }

    #[test]
    fn api_key_names_respect_the_database_limit() {
        assert!(validate_api_key_name(&"a".repeat(80)).is_ok());
        assert!(validate_api_key_name(&"a".repeat(81)).is_err());
        assert!(validate_api_key_name("   ").is_err());
    }

    #[test]
    fn timezones_must_exist_in_the_iana_database() {
        assert_eq!(validate_timezone("Europe/Madrid").unwrap(), "Europe/Madrid");
        assert_eq!(
            validate_timezone(" America/La_Paz ").unwrap(),
            "America/La_Paz"
        );
        assert!(validate_timezone("Europe Madrid; drop").is_err());
        assert!(validate_timezone("Mars/Olympus_Mons").is_err());
    }

    #[test]
    fn unverified_google_email_never_links_or_creates() {
        assert_eq!(
            decide_google_link(false, true, false),
            GoogleLink::RejectUnverifiedEmail
        );
        assert_eq!(
            decide_google_link(false, false, false),
            GoogleLink::RejectUnverifiedEmail
        );
    }

    #[test]
    fn verified_google_email_links_or_creates() {
        assert_eq!(
            decide_google_link(false, true, true),
            GoogleLink::LinkExistingUser
        );
        assert_eq!(
            decide_google_link(false, false, true),
            GoogleLink::CreateUser
        );
    }

    #[test]
    fn known_identity_always_signs_in() {
        assert_eq!(decide_google_link(true, true, false), GoogleLink::SignIn);
    }
}

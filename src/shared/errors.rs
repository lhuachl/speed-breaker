//! Errores de aplicación. Cada variante se traduce a un código estable de la
//! API y a un estado HTTP. La representación JSON vive en `api::response`.

use serde_json::{Map, Value, json};

/// Error de dominio o de infraestructura que puede llegar a un cliente.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("the requested resource does not exist")]
    /// El recurso no existe o el actor no puede verlo (404).
    NotFound,

    #[error("the HTTP method is not supported for this resource")]
    /// Método HTTP no soportado en esta ruta (405).
    MethodNotAllowed,

    #[error("the request is invalid")]
    /// Entrada inválida (422).
    Validation {
        /// Detalle por campo, por ejemplo `{"fields": {"email": "..."}}`.
        details: Value,
    },

    #[error("authentication is required")]
    /// Falta autenticación o no es válida (401).
    Unauthenticated,

    #[error("the operation is not allowed")]
    /// Autenticado, pero sin permiso para la operación (403).
    Forbidden,

    #[error("the email address has not been verified yet")]
    /// Credenciales correctas de una cuenta sin confirmar su correo (403).
    EmailNotVerified,

    #[error("the verification link is invalid or has expired")]
    /// Token de verificación desconocido, caducado o ya usado (422). No se
    /// distingue entre los tres casos.
    VerificationTokenInvalid,

    #[error("the resource is in a conflicting state")]
    /// El recurso está en un estado incompatible con la operación (409).
    Conflict {
        /// Mensaje para el cliente.
        message: String,
    },

    #[error("the resource is in a conflicting state")]
    /// Conflicto (409) con datos estructurados para el cliente, por ejemplo el
    /// id del recurso que lo provoca.
    ConflictWith {
        /// Mensaje para el cliente.
        message: String,
        /// Objeto JSON que viaja en `details`.
        details: Value,
    },

    #[error("the idempotency key was already used with a different request")]
    /// La `Idempotency-Key` ya se usó con otra petición (422).
    IdempotencyKeyReused,

    #[error("the request took too long")]
    /// La petición superó el tiempo máximo (408).
    Timeout,

    #[error("too many requests; retry later")]
    /// Demasiadas peticiones (429).
    RateLimited {
        /// Segundos hasta poder reintentar; también va en `Retry-After`.
        retry_after_secs: u64,
    },

    #[error("a required dependency is unavailable")]
    /// Una dependencia no está disponible (503).
    Unavailable {
        /// Dependencia afectada, por ejemplo `database` o `mail`.
        dependency: &'static str,
    },

    #[error("internal error")]
    /// Fallo interno (500). La causa se registra en logs y Sentry, nunca se envía al cliente.
    Internal {
        #[source]
        /// Causa original.
        source: Box<dyn std::error::Error + Send + Sync>,
    },
}

/// Código estable que el cliente puede usar para decidir qué hacer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCode {
    /// `RESOURCE_NOT_FOUND` (404).
    ResourceNotFound,
    /// `METHOD_NOT_ALLOWED` (405).
    MethodNotAllowed,
    /// `VALIDATION_FAILED` (422).
    ValidationFailed,
    /// `UNAUTHENTICATED` (401).
    Unauthenticated,
    /// `FORBIDDEN` (403).
    Forbidden,
    /// `CONFLICT` (409).
    Conflict,
    /// `EMAIL_NOT_VERIFIED` (403).
    EmailNotVerified,
    /// `VERIFICATION_TOKEN_INVALID` (422).
    VerificationTokenInvalid,
    /// `IDEMPOTENCY_KEY_REUSED` (422).
    IdempotencyKeyReused,
    /// `REQUEST_TIMEOUT` (408).
    RequestTimeout,
    /// `RATE_LIMITED` (429).
    RateLimited,
    /// `SERVICE_UNAVAILABLE` (503).
    ServiceUnavailable,
    /// `INTERNAL_ERROR` (500).
    InternalError,
}

impl ErrorCode {
    /// Código tal como aparece en la API.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ResourceNotFound => "RESOURCE_NOT_FOUND",
            Self::MethodNotAllowed => "METHOD_NOT_ALLOWED",
            Self::ValidationFailed => "VALIDATION_FAILED",
            Self::Unauthenticated => "UNAUTHENTICATED",
            Self::Forbidden => "FORBIDDEN",
            Self::Conflict => "CONFLICT",
            Self::EmailNotVerified => "EMAIL_NOT_VERIFIED",
            Self::VerificationTokenInvalid => "VERIFICATION_TOKEN_INVALID",
            Self::IdempotencyKeyReused => "IDEMPOTENCY_KEY_REUSED",
            Self::RequestTimeout => "REQUEST_TIMEOUT",
            Self::RateLimited => "RATE_LIMITED",
            Self::ServiceUnavailable => "SERVICE_UNAVAILABLE",
            Self::InternalError => "INTERNAL_ERROR",
        }
    }
}

impl AppError {
    /// Código estable de este error.
    pub fn code(&self) -> ErrorCode {
        match self {
            Self::NotFound => ErrorCode::ResourceNotFound,
            Self::MethodNotAllowed => ErrorCode::MethodNotAllowed,
            Self::Validation { .. } => ErrorCode::ValidationFailed,
            Self::Unauthenticated => ErrorCode::Unauthenticated,
            Self::Forbidden => ErrorCode::Forbidden,
            Self::EmailNotVerified => ErrorCode::EmailNotVerified,
            Self::VerificationTokenInvalid => ErrorCode::VerificationTokenInvalid,
            Self::Conflict { .. } | Self::ConflictWith { .. } => ErrorCode::Conflict,
            Self::IdempotencyKeyReused => ErrorCode::IdempotencyKeyReused,
            Self::Timeout => ErrorCode::RequestTimeout,
            Self::RateLimited { .. } => ErrorCode::RateLimited,
            Self::Unavailable { .. } => ErrorCode::ServiceUnavailable,
            Self::Internal { .. } => ErrorCode::InternalError,
        }
    }

    /// Mensaje seguro para el cliente. Nunca expone detalles internos.
    pub fn public_message(&self) -> String {
        match self {
            Self::Conflict { message } | Self::ConflictWith { message, .. } => message.clone(),
            Self::Internal { .. } => "An unexpected error occurred.".to_owned(),
            other => other.to_string(),
        }
    }

    /// Detalles estructurados para el cliente (siempre un objeto JSON).
    pub fn details(&self) -> Value {
        match self {
            Self::Validation { details } | Self::ConflictWith { details, .. } => details.clone(),
            Self::Unavailable { dependency } => json!({ "dependency": dependency }),
            Self::RateLimited { retry_after_secs } => {
                json!({ "retry_after_seconds": retry_after_secs })
            }
            _ => Value::Object(Map::new()),
        }
    }

    /// Atajo para un error de validación sobre un único campo.
    pub fn invalid_field(field: &str, reason: &str) -> Self {
        Self::Validation {
            details: json!({ "fields": { field: reason } }),
        }
    }

    /// Atajo para un conflicto (409) con detalles estructurados.
    pub fn conflict_with(message: &str, details: Value) -> Self {
        Self::ConflictWith {
            message: message.to_owned(),
            details,
        }
    }

    /// Envuelve cualquier error como fallo interno.
    pub fn internal<E>(source: E) -> Self
    where
        E: std::error::Error + Send + Sync + 'static,
    {
        Self::Internal {
            source: Box::new(source),
        }
    }
}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        match err {
            // Una consulta que espera una fila y no la encuentra es un 404, no un fallo.
            sqlx::Error::RowNotFound => Self::NotFound,
            // PostgreSQL no admite el carácter NUL en text ni en jsonb (22021 y
            // 22P05): es una entrada inválida del cliente, no un fallo del servidor.
            sqlx::Error::Database(db)
                if matches!(db.code().as_deref(), Some("22021" | "22P05")) =>
            {
                Self::invalid_field("body", "text must not contain NUL characters")
            }
            other => Self::internal(other),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_row_is_a_not_found_not_an_internal_error() {
        let err = AppError::from(sqlx::Error::RowNotFound);
        assert!(matches!(err, AppError::NotFound));
    }

    #[test]
    fn conflict_with_details_keeps_code_message_and_details() {
        let err = AppError::conflict_with("busy", json!({ "id": "x" }));
        assert_eq!(err.code(), ErrorCode::Conflict);
        assert_eq!(err.public_message(), "busy");
        assert_eq!(err.details(), json!({ "id": "x" }));
    }

    #[test]
    fn database_failures_stay_internal() {
        let err = AppError::from(sqlx::Error::PoolTimedOut);
        assert!(matches!(err, AppError::Internal { .. }));
    }
}

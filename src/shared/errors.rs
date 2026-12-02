//! Errores de aplicación. Cada variante se traduce a un código estable de la
//! API y a un estado HTTP. La representación JSON vive en `api::response`.

use serde_json::{Map, Value, json};

/// Error de dominio o de infraestructura que puede llegar a un cliente.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("the requested resource does not exist")]
    NotFound,

    #[error("the HTTP method is not supported for this resource")]
    MethodNotAllowed,

    #[error("the request is invalid")]
    Validation { details: Value },

    #[error("authentication is required")]
    Unauthenticated,

    #[error("the operation is not allowed")]
    Forbidden,

    #[error("the resource is in a conflicting state")]
    Conflict { message: String },

    #[error("the idempotency key was already used with a different request")]
    IdempotencyKeyReused,

    #[error("the request took too long")]
    Timeout,

    #[error("too many requests; retry later")]
    RateLimited { retry_after_secs: u64 },

    #[error("a required dependency is unavailable")]
    Unavailable { dependency: &'static str },

    #[error("internal error")]
    Internal {
        #[source]
        source: Box<dyn std::error::Error + Send + Sync>,
    },
}

/// Código estable que el cliente puede usar para decidir qué hacer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCode {
    ResourceNotFound,
    MethodNotAllowed,
    ValidationFailed,
    Unauthenticated,
    Forbidden,
    Conflict,
    IdempotencyKeyReused,
    RequestTimeout,
    RateLimited,
    ServiceUnavailable,
    InternalError,
}

impl ErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ResourceNotFound => "RESOURCE_NOT_FOUND",
            Self::MethodNotAllowed => "METHOD_NOT_ALLOWED",
            Self::ValidationFailed => "VALIDATION_FAILED",
            Self::Unauthenticated => "UNAUTHENTICATED",
            Self::Forbidden => "FORBIDDEN",
            Self::Conflict => "CONFLICT",
            Self::IdempotencyKeyReused => "IDEMPOTENCY_KEY_REUSED",
            Self::RequestTimeout => "REQUEST_TIMEOUT",
            Self::RateLimited => "RATE_LIMITED",
            Self::ServiceUnavailable => "SERVICE_UNAVAILABLE",
            Self::InternalError => "INTERNAL_ERROR",
        }
    }
}

impl AppError {
    pub fn code(&self) -> ErrorCode {
        match self {
            Self::NotFound => ErrorCode::ResourceNotFound,
            Self::MethodNotAllowed => ErrorCode::MethodNotAllowed,
            Self::Validation { .. } => ErrorCode::ValidationFailed,
            Self::Unauthenticated => ErrorCode::Unauthenticated,
            Self::Forbidden => ErrorCode::Forbidden,
            Self::Conflict { .. } => ErrorCode::Conflict,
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
            Self::Conflict { message } => message.clone(),
            Self::Internal { .. } => "An unexpected error occurred.".to_owned(),
            other => other.to_string(),
        }
    }

    /// Detalles estructurados para el cliente (siempre un objeto JSON).
    pub fn details(&self) -> Value {
        match self {
            Self::Validation { details } => details.clone(),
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
    fn database_failures_stay_internal() {
        let err = AppError::from(sqlx::Error::PoolTimedOut);
        assert!(matches!(err, AppError::Internal { .. }));
    }
}

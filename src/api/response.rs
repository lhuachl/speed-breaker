//! Traducción de `AppError` a la respuesta HTTP con el esquema de error común:
//! `{"error": {"code", "message", "details", "request_id"}}`.

use axum::{
    Json,
    http::{HeaderValue, StatusCode, header::RETRY_AFTER},
    response::{IntoResponse, Response},
};
use serde::Serialize;
use serde_json::Value;

use crate::api::middleware::request_context::current_request_id;
use crate::shared::errors::{AppError, ErrorCode};

#[derive(Debug, Serialize)]
/// Cuerpo de toda respuesta de error: `{"error": {...}}`.
pub struct ErrorEnvelope {
    /// Detalle del error.
    pub error: ErrorBody,
}

#[derive(Debug, Serialize)]
/// Detalle de un error de la API.
pub struct ErrorBody {
    /// Código estable, por ejemplo `RESOURCE_NOT_FOUND`.
    pub code: &'static str,
    /// Mensaje legible, sin detalles internos.
    pub message: String,
    /// Datos adicionales; siempre un objeto JSON.
    pub details: Value,
    /// Identificador de la petición, igual que la cabecera `x-request-id`.
    pub request_id: String,
}

/// Estado HTTP que corresponde a cada código de error.
pub fn status_for(code: ErrorCode) -> StatusCode {
    match code {
        ErrorCode::ResourceNotFound => StatusCode::NOT_FOUND,
        ErrorCode::MethodNotAllowed => StatusCode::METHOD_NOT_ALLOWED,
        ErrorCode::ValidationFailed => StatusCode::UNPROCESSABLE_ENTITY,
        ErrorCode::Unauthenticated => StatusCode::UNAUTHORIZED,
        ErrorCode::Forbidden => StatusCode::FORBIDDEN,
        ErrorCode::Conflict => StatusCode::CONFLICT,
        ErrorCode::EmailNotVerified => StatusCode::FORBIDDEN,
        ErrorCode::VerificationTokenInvalid => StatusCode::UNPROCESSABLE_ENTITY,
        ErrorCode::IdempotencyKeyReused => StatusCode::UNPROCESSABLE_ENTITY,
        ErrorCode::RequestTimeout => StatusCode::REQUEST_TIMEOUT,
        ErrorCode::RateLimited => StatusCode::TOO_MANY_REQUESTS,
        ErrorCode::ServiceUnavailable => StatusCode::SERVICE_UNAVAILABLE,
        ErrorCode::InternalError => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let code = self.code();
        let retry_after = match &self {
            AppError::RateLimited { retry_after_secs } => Some(*retry_after_secs),
            _ => None,
        };

        if let AppError::Internal { source } = &self {
            tracing::error!(error = %source, "internal error");
        }

        let body = ErrorEnvelope {
            error: ErrorBody {
                code: code.as_str(),
                message: self.public_message(),
                details: self.details(),
                request_id: current_request_id(),
            },
        };

        let mut response = (status_for(code), Json(body)).into_response();
        if let Some(secs) = retry_after {
            response
                .headers_mut()
                .insert(RETRY_AFTER, HeaderValue::from(secs));
        }
        response
    }
}

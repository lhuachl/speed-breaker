//! Traducción de `AppError` a la respuesta HTTP con el esquema de error común:
//! `{"error": {"code", "message", "details", "request_id"}}`.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use serde_json::Value;

use crate::api::middleware::request_context::current_request_id;
use crate::shared::errors::{AppError, ErrorCode};

#[derive(Debug, Serialize)]
pub struct ErrorEnvelope {
    pub error: ErrorBody,
}

#[derive(Debug, Serialize)]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
    pub details: Value,
    pub request_id: String,
}

pub fn status_for(code: ErrorCode) -> StatusCode {
    match code {
        ErrorCode::ResourceNotFound => StatusCode::NOT_FOUND,
        ErrorCode::MethodNotAllowed => StatusCode::METHOD_NOT_ALLOWED,
        ErrorCode::ValidationFailed => StatusCode::UNPROCESSABLE_ENTITY,
        ErrorCode::Unauthenticated => StatusCode::UNAUTHORIZED,
        ErrorCode::Forbidden => StatusCode::FORBIDDEN,
        ErrorCode::Conflict => StatusCode::CONFLICT,
        ErrorCode::IdempotencyKeyReused => StatusCode::UNPROCESSABLE_ENTITY,
        ErrorCode::RequestTimeout => StatusCode::REQUEST_TIMEOUT,
        ErrorCode::ServiceUnavailable => StatusCode::SERVICE_UNAVAILABLE,
        ErrorCode::InternalError => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let code = self.code();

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

        (status_for(code), Json(body)).into_response()
    }
}

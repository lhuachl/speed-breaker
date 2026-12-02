//! `Idempotency-Key` para operaciones que no deben repetirse (ADR 0009).
//!
//! La clave se reclama **dentro de la transacción de negocio**:
//!
//! 1. [`claim`] inserta la clave con `ON CONFLICT DO NOTHING`. Si otra petición
//!    con la misma clave está en curso, PostgreSQL espera a que confirme o
//!    deshaga, así que dos peticiones concurrentes nunca ejecutan la operación
//!    dos veces.
//! 2. El caso de uso hace su trabajo en la misma transacción.
//! 3. [`store`] guarda la respuesta y la transacción se confirma. Si algo falla,
//!    el rollback también libera la clave y el cliente puede reintentar.
//!
//! Repetir la clave con el mismo cuerpo devuelve la respuesta guardada; con otro
//! cuerpo o en otra ruta devuelve 422 (`IDEMPOTENCY_KEY_REUSED`).

use axum::{
    Json,
    extract::{FromRequestParts, OptionalFromRequestParts},
    http::{HeaderName, StatusCode, request::Parts},
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use std::sync::Arc;

use crate::infrastructure::jobs::{self, JobHandler};
use crate::shared::errors::AppError;

/// Cabecera HTTP de la clave.
pub const HEADER: HeaderName = HeaderName::from_static("idempotency-key");

/// Tiempo que se conservan las respuestas antes de la purga.
pub const RETENTION: chrono::Duration = chrono::Duration::hours(24);

/// Clave validada: de 1 a 255 caracteres ASCII visibles.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IdempotencyKey(String);

impl IdempotencyKey {
    /// Valida el texto de la cabecera.
    pub fn parse(raw: &str) -> Result<Self, AppError> {
        let valid = (1..=255).contains(&raw.len()) && raw.bytes().all(|b| b.is_ascii_graphic());
        if valid {
            Ok(Self(raw.to_owned()))
        } else {
            Err(AppError::invalid_field(
                "Idempotency-Key",
                "must be 1 to 255 visible ASCII characters",
            ))
        }
    }

    /// Clave como texto.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

fn header_value(parts: &Parts) -> Result<Option<IdempotencyKey>, AppError> {
    match parts.headers.get(HEADER) {
        None => Ok(None),
        Some(value) => {
            let raw = value.to_str().map_err(|_| {
                AppError::invalid_field("Idempotency-Key", "must be visible ASCII characters")
            })?;
            IdempotencyKey::parse(raw).map(Some)
        }
    }
}

/// Como extractor exige la cabecera; `Option<IdempotencyKey>` la hace opcional.
impl<S: Send + Sync> FromRequestParts<S> for IdempotencyKey {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        header_value(parts)?.ok_or_else(|| {
            AppError::invalid_field("Idempotency-Key", "header is required for this operation")
        })
    }
}

impl<S: Send + Sync> OptionalFromRequestParts<S> for IdempotencyKey {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> Result<Option<Self>, Self::Rejection> {
        header_value(parts)
    }
}

/// Huella de una petición: SHA-256 del ámbito (por ejemplo
/// `"POST /finance/transactions"`) y del cuerpo serializado. Incluir el ámbito
/// hace que reutilizar una clave en otra ruta también sea un conflicto.
pub fn fingerprint(scope: &str, request: &impl Serialize) -> Result<String, AppError> {
    let body = serde_json::to_vec(request).map_err(AppError::internal)?;
    let mut hasher = Sha256::new();
    hasher.update(scope.as_bytes());
    hasher.update([0u8]);
    hasher.update(&body);
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

/// Respuesta guardada de una ejecución anterior.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredResponse {
    /// Código HTTP original (siempre 2xx).
    pub status: StatusCode,
    /// Cuerpo JSON original.
    pub body: Value,
}

/// Resultado de [`claim`].
#[derive(Debug)]
pub enum Claim {
    /// La clave es nueva: la operación debe ejecutarse y llamar a [`store`].
    Acquired,
    /// La clave ya se usó con la misma petición: se devuelve lo guardado.
    Replay(StoredResponse),
}

/// Resultado de un caso de uso idempotente.
#[derive(Debug)]
pub enum Idempotent<T> {
    /// Ejecución nueva.
    Fresh(T),
    /// Repetición de una ejecución anterior.
    Replay(StoredResponse),
}

impl<T> Idempotent<T> {
    /// Respuesta HTTP: `status` y `T` en una ejecución nueva, o la respuesta
    /// original en una repetición.
    pub fn into_response_with(self, status: StatusCode) -> Response
    where
        T: Serialize,
    {
        match self {
            Self::Fresh(value) => (status, Json(value)).into_response(),
            Self::Replay(stored) => (stored.status, Json(stored.body)).into_response(),
        }
    }
}

/// Reclama la clave dentro de la transacción `conn`. Si la clave existe con otra
/// huella devuelve [`AppError::IdempotencyKeyReused`].
///
/// La fila se inserta con una respuesta provisional que [`store`] sustituye antes
/// del commit; nadie la ve antes porque solo existe dentro de la transacción.
pub async fn claim(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    key: &IdempotencyKey,
    fingerprint: &str,
) -> Result<Claim, AppError> {
    let inserted = sqlx::query(
        "INSERT INTO idempotency_keys
             (workspace_id, key, fingerprint, response_status, response_body)
         VALUES ($1, $2, $3, 200, 'null'::jsonb)
         ON CONFLICT (workspace_id, key) DO NOTHING",
    )
    .bind(workspace_id)
    .bind(key.as_str())
    .bind(fingerprint)
    .execute(&mut *conn)
    .await?
    .rows_affected();
    if inserted == 1 {
        return Ok(Claim::Acquired);
    }

    let (stored_fingerprint, status, body): (String, i16, Value) = sqlx::query_as(
        "SELECT fingerprint, response_status, response_body
           FROM idempotency_keys
          WHERE workspace_id = $1 AND key = $2",
    )
    .bind(workspace_id)
    .bind(key.as_str())
    .fetch_one(&mut *conn)
    .await?;

    if stored_fingerprint != fingerprint {
        return Err(AppError::IdempotencyKeyReused);
    }
    let status = u16::try_from(status)
        .ok()
        .and_then(|code| StatusCode::from_u16(code).ok())
        .ok_or_else(|| AppError::internal(std::io::Error::other("invalid stored status")))?;
    Ok(Claim::Replay(StoredResponse { status, body }))
}

/// Guarda la respuesta de una clave reclamada con [`claim`], en la misma transacción.
pub async fn store(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    key: &IdempotencyKey,
    status: StatusCode,
    response: &impl Serialize,
) -> Result<(), AppError> {
    let body = serde_json::to_value(response).map_err(AppError::internal)?;
    sqlx::query(
        "UPDATE idempotency_keys
            SET response_status = $3, response_body = $4
          WHERE workspace_id = $1 AND key = $2",
    )
    .bind(workspace_id)
    .bind(key.as_str())
    .bind(i16::try_from(status.as_u16()).map_err(AppError::internal)?)
    .bind(body)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Borra las respuestas creadas antes de `cutoff`. Devuelve cuántas borró.
pub async fn purge_older_than(db: &PgPool, cutoff: DateTime<Utc>) -> sqlx::Result<u64> {
    let result = sqlx::query("DELETE FROM idempotency_keys WHERE created_at < $1")
        .bind(cutoff)
        .execute(db)
        .await?;
    Ok(result.rows_affected())
}

/// Tipo del job que purga las respuestas vencidas.
pub const PURGE_JOB: &str = "idempotency.purge";

/// Handler de [`PURGE_JOB`]: borra lo anterior a [`RETENTION`] y programa la
/// siguiente pasada dentro de una hora.
pub fn purge_handler() -> JobHandler {
    Arc::new(|db, _payload| {
        Box::pin(async move {
            let now = Utc::now();
            let purged = purge_older_than(&db, now - RETENTION)
                .await
                .map_err(|err| err.to_string())?;
            tracing::info!(purged, "expired idempotency keys purged");
            jobs::schedule_once(&db, PURGE_JOB, now + chrono::Duration::hours(1))
                .await
                .map_err(|err| err.to_string())?;
            Ok(())
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keys_must_be_short_visible_ascii() {
        assert!(IdempotencyKey::parse("8e4c0b3a-retry-1").is_ok());
        assert!(IdempotencyKey::parse(&"k".repeat(255)).is_ok());
        assert!(IdempotencyKey::parse("").is_err());
        assert!(IdempotencyKey::parse(&"k".repeat(256)).is_err());
        assert!(IdempotencyKey::parse("with space").is_err());
        assert!(IdempotencyKey::parse("ñandú").is_err());
    }

    #[test]
    fn fingerprint_depends_on_scope_and_body() {
        let body = json!({ "amount": "10.00" });
        let a = fingerprint("POST /a", &body).unwrap();
        assert_eq!(a, fingerprint("POST /a", &body).unwrap());
        assert_ne!(a, fingerprint("POST /b", &body).unwrap());
        assert_ne!(
            a,
            fingerprint("POST /a", &json!({ "amount": "10.01" })).unwrap()
        );
        assert_eq!(a.len(), 64);
    }

    #[test]
    fn replays_return_the_original_status_and_body() {
        let replay: Idempotent<Value> = Idempotent::Replay(StoredResponse {
            status: StatusCode::CREATED,
            body: json!({ "id": 1 }),
        });
        assert_eq!(
            replay.into_response_with(StatusCode::OK).status(),
            StatusCode::CREATED
        );
    }
}

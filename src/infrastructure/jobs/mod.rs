//! Cola de trabajos en segundo plano sobre PostgreSQL (ADR 0004).
//!
//! - Un job se encola con [`enqueue`], opcionalmente en la misma transacción que
//!   el cambio de dominio que lo origina.
//! - El [`Worker`] reclama jobs con `FOR UPDATE SKIP LOCKED`: dos workers nunca
//!   toman el mismo job.
//! - Un fallo reprograma el job con backoff exponencial hasta `max_attempts`;
//!   después queda en `failed` con su último error.
//! - Un job que quedó en `running` porque el proceso cayó vuelve a `pending`
//!   pasado [`STALE_AFTER`].

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{FromRow, PgExecutor, PgPool};
use tokio::sync::watch;
use uuid::Uuid;

use crate::shared::ids::new_id;

/// Intentos por defecto antes de marcar un job como `failed`.
pub const DEFAULT_MAX_ATTEMPTS: i32 = 5;
/// Un job en `running` más tiempo que esto se considera abandonado.
pub const STALE_AFTER: Duration = Duration::from_secs(15 * 60);
/// Tiempo máximo de ejecución de un job antes de darlo por fallido.
pub const JOB_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Los jobs terminados con éxito se borran pasado este tiempo.
pub const SUCCEEDED_RETENTION: Duration = Duration::from_secs(7 * 24 * 3600);
/// Espera entre consultas cuando la cola está vacía.
pub const POLL_INTERVAL: Duration = Duration::from_secs(2);
/// Cada cuánto el worker ejecuta su mantenimiento (recuperar y limpiar).
pub const MAINTENANCE_INTERVAL: Duration = Duration::from_secs(60);

/// Un job reclamado por el worker.
#[derive(Debug, Clone, FromRow)]
pub struct Job {
    /// Identificador del job.
    pub id: Uuid,
    /// Tipo de job; selecciona el handler.
    pub kind: String,
    /// Datos del job.
    pub payload: Value,
    /// Intentos realizados, incluido el actual.
    pub attempts: i32,
    /// Intentos permitidos.
    pub max_attempts: i32,
}

/// Petición de encolado.
#[derive(Debug, Clone)]
pub struct NewJob<'a> {
    /// Tipo de job.
    pub kind: &'a str,
    /// Datos del job.
    pub payload: Value,
    /// Momento a partir del cual se puede ejecutar.
    pub run_at: DateTime<Utc>,
    /// Si existe un job pendiente con la misma clave, no se encola otro.
    pub dedupe_key: Option<&'a str>,
}

/// Encola un job. Devuelve `None` si ya había uno pendiente con la misma
/// `dedupe_key`.
pub async fn enqueue(exec: impl PgExecutor<'_>, job: NewJob<'_>) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO jobs (id, kind, payload, run_at, dedupe_key, max_attempts)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL DO NOTHING
         RETURNING id",
    )
    .bind(new_id())
    .bind(job.kind)
    .bind(job.payload)
    .bind(job.run_at)
    .bind(job.dedupe_key)
    .bind(DEFAULT_MAX_ATTEMPTS)
    .fetch_optional(exec)
    .await
}

/// Programa una tarea periódica: un solo job pendiente de `kind` a la vez.
pub async fn schedule_once(
    exec: impl PgExecutor<'_>,
    kind: &str,
    run_at: DateTime<Utc>,
) -> sqlx::Result<Option<Uuid>> {
    enqueue(
        exec,
        NewJob {
            kind,
            payload: Value::Object(Default::default()),
            run_at,
            dedupe_key: Some(kind),
        },
    )
    .await
}

/// Reclama el siguiente job listo (`run_at <= now`) y lo marca `running`.
/// `SKIP LOCKED` hace que los workers concurrentes tomen jobs distintos.
pub async fn claim_next(pool: &PgPool, now: DateTime<Utc>) -> sqlx::Result<Option<Job>> {
    sqlx::query_as::<_, Job>(
        "UPDATE jobs
         SET status = 'running', locked_at = $1, attempts = attempts + 1, updated_at = $1
         WHERE id = (
             SELECT id FROM jobs
             WHERE status = 'pending' AND run_at <= $1
             ORDER BY run_at, id
             FOR UPDATE SKIP LOCKED
             LIMIT 1
         )
         RETURNING id, kind, payload, attempts, max_attempts",
    )
    .bind(now)
    .fetch_optional(pool)
    .await
}

/// Marca un job como terminado con éxito.
pub async fn complete(pool: &PgPool, id: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE jobs SET status = 'succeeded', locked_at = NULL, last_error = NULL, updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .execute(pool)
    .await
    .map(|_| ())
}

/// Registra un fallo. Si quedan intentos, el job vuelve a `pending` para
/// `retry_at`; si no, queda en `failed`.
pub async fn fail(
    pool: &PgPool,
    id: Uuid,
    error: &str,
    retry_at: DateTime<Utc>,
) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE jobs
         SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END,
             run_at = $2, locked_at = NULL, last_error = $3, updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(retry_at)
    .bind(truncate(error, 2000))
    .execute(pool)
    .await
    .map(|_| ())
}

/// Falla un job sin más reintentos (por ejemplo, un `kind` sin handler).
pub async fn fail_permanently(pool: &PgPool, id: Uuid, error: &str) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE jobs SET status = 'failed', locked_at = NULL, last_error = $2, updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(truncate(error, 2000))
    .execute(pool)
    .await
    .map(|_| ())
}

/// Devuelve a `pending` los jobs abandonados en `running` antes de `locked_before`.
pub async fn recover_stale(pool: &PgPool, locked_before: DateTime<Utc>) -> sqlx::Result<u64> {
    sqlx::query(
        "UPDATE jobs SET status = 'pending', locked_at = NULL, updated_at = now()
         WHERE status = 'running' AND locked_at < $1",
    )
    .bind(locked_before)
    .execute(pool)
    .await
    .map(|r| r.rows_affected())
}

/// Borra los jobs terminados con éxito antes de `finished_before`.
pub async fn delete_succeeded(pool: &PgPool, finished_before: DateTime<Utc>) -> sqlx::Result<u64> {
    sqlx::query("DELETE FROM jobs WHERE status = 'succeeded' AND updated_at < $1")
        .bind(finished_before)
        .execute(pool)
        .await
        .map(|r| r.rows_affected())
}

/// Espera antes del siguiente intento: 10 s, 20 s, 40 s… con un máximo de 1 h.
pub fn backoff(attempts: i32) -> Duration {
    let exponent = attempts.clamp(1, 20) as u32 - 1;
    Duration::from_secs(10u64.saturating_mul(1u64 << exponent)).min(Duration::from_secs(3600))
}

fn truncate(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
}

fn chrono_duration(duration: Duration) -> chrono::Duration {
    chrono::Duration::from_std(duration).unwrap_or(chrono::Duration::MAX)
}

// ------------------------------------------------------------------ worker

/// Futuro devuelto por un handler. El error es un mensaje que se guarda en el job.
pub type JobFuture = Pin<Box<dyn Future<Output = Result<(), String>> + Send>>;

/// Función que procesa un tipo de job.
pub type JobHandler = Arc<dyn Fn(PgPool, Value) -> JobFuture + Send + Sync>;

/// Resultado de una vuelta del worker.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// No había jobs listos.
    Idle,
    /// El job terminó con éxito.
    Succeeded(Uuid),
    /// El job falló y se reprogramó o quedó en `failed`.
    Failed(Uuid),
}

/// Worker que procesa la cola en un bucle hasta recibir la señal de parada.
pub struct Worker {
    db: PgPool,
    handlers: HashMap<String, JobHandler>,
}

impl Worker {
    /// Worker sin handlers.
    pub fn new(db: PgPool) -> Self {
        Self {
            db,
            handlers: HashMap::new(),
        }
    }

    /// Registra el handler de un tipo de job.
    pub fn register(mut self, kind: &str, handler: JobHandler) -> Self {
        self.handlers.insert(kind.to_owned(), handler);
        self
    }

    /// Reclama y procesa como mucho un job. Los pánicos y los timeouts del
    /// handler cuentan como fallos, no tumban el worker.
    pub async fn run_once(&self, now: DateTime<Utc>) -> sqlx::Result<Outcome> {
        let Some(job) = claim_next(&self.db, now).await? else {
            return Ok(Outcome::Idle);
        };

        let Some(handler) = self.handlers.get(&job.kind).cloned() else {
            tracing::error!(job_id = %job.id, kind = %job.kind, "no handler registered for job kind");
            fail_permanently(&self.db, job.id, "no handler registered for this job kind").await?;
            return Ok(Outcome::Failed(job.id));
        };

        let task = tokio::spawn(handler(self.db.clone(), job.payload.clone()));
        let result = match tokio::time::timeout(JOB_TIMEOUT, task).await {
            Ok(Ok(result)) => result,
            Ok(Err(join_error)) => Err(format!("job panicked: {join_error}")),
            Err(_) => Err("job timed out".to_owned()),
        };

        match result {
            Ok(()) => {
                complete(&self.db, job.id).await?;
                tracing::info!(job_id = %job.id, kind = %job.kind, "job succeeded");
                Ok(Outcome::Succeeded(job.id))
            }
            Err(error) => {
                let retry_at = now + chrono_duration(backoff(job.attempts));
                fail(&self.db, job.id, &error, retry_at).await?;
                tracing::warn!(
                    job_id = %job.id,
                    kind = %job.kind,
                    attempt = job.attempts,
                    max_attempts = job.max_attempts,
                    error = %error,
                    "job failed"
                );
                Ok(Outcome::Failed(job.id))
            }
        }
    }

    /// Recupera jobs abandonados y borra los terminados antiguos.
    pub async fn maintenance(&self, now: DateTime<Utc>) -> sqlx::Result<()> {
        let recovered = recover_stale(&self.db, now - chrono_duration(STALE_AFTER)).await?;
        let deleted =
            delete_succeeded(&self.db, now - chrono_duration(SUCCEEDED_RETENTION)).await?;
        if recovered > 0 || deleted > 0 {
            tracing::info!(recovered, deleted, "job queue maintenance");
        }
        Ok(())
    }

    /// Bucle principal. Termina al recibir `true` por `shutdown`, después de
    /// acabar el job en curso.
    pub async fn run(self, mut shutdown: watch::Receiver<bool>) {
        tracing::info!(handlers = self.handlers.len(), "job worker started");
        let mut last_maintenance: Option<std::time::Instant> = None;

        while !*shutdown.borrow() {
            if last_maintenance.is_none_or(|at| at.elapsed() >= MAINTENANCE_INTERVAL) {
                if let Err(err) = self.maintenance(Utc::now()).await {
                    tracing::warn!(error = %err, "job queue maintenance failed");
                }
                last_maintenance = Some(std::time::Instant::now());
            }

            let idle = match self.run_once(Utc::now()).await {
                Ok(Outcome::Idle) => true,
                Ok(_) => false,
                Err(err) => {
                    tracing::warn!(error = %err, "job queue unavailable");
                    true
                }
            };

            if idle {
                tokio::select! {
                    _ = tokio::time::sleep(POLL_INTERVAL) => {},
                    _ = shutdown.changed() => {},
                }
            }
        }
        tracing::info!("job worker stopped");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_doubles_and_is_capped_at_one_hour() {
        assert_eq!(backoff(1), Duration::from_secs(10));
        assert_eq!(backoff(2), Duration::from_secs(20));
        assert_eq!(backoff(3), Duration::from_secs(40));
        assert_eq!(backoff(20), Duration::from_secs(3600));
        assert_eq!(backoff(0), Duration::from_secs(10));
        assert_eq!(backoff(-3), Duration::from_secs(10));
    }

    #[test]
    fn long_errors_are_truncated_on_char_boundaries() {
        let long = "é".repeat(5000);
        assert_eq!(truncate(&long, 2000).chars().count(), 2000);
    }
}

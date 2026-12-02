//! Jobs en segundo plano del módulo identity.

use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;

use serde_json::Value;
use uuid::Uuid;

use crate::infrastructure::jobs::{self, JobHandler};
use crate::infrastructure::mail::Mailer;
use crate::modules::identity::application;

pub use crate::modules::identity::application::SEND_INVITATION_JOB as SEND_INVITATION;

/// Tipo del job que purga estados OAuth y sesiones vencidas.
pub const PURGE_EXPIRED: &str = "identity.purge_expired";
/// Intervalo entre purgas.
pub const PURGE_INTERVAL: Duration = Duration::from_secs(3600);

/// Handler de [`PURGE_EXPIRED`]. Al terminar programa la siguiente pasada, así
/// la tarea se mantiene sola sin un cron externo.
pub fn purge_expired_handler() -> JobHandler {
    Arc::new(|db, _payload| {
        Box::pin(async move {
            let now = Utc::now();
            let report = application::purge_expired(&db, now)
                .await
                .map_err(|err| format!("{err:?}"))?;
            tracing::info!(
                oauth_states = report.oauth_states,
                sessions = report.sessions,
                "expired identity data purged"
            );

            let interval = chrono::Duration::from_std(PURGE_INTERVAL)
                .unwrap_or_else(|_| chrono::Duration::hours(1));
            jobs::schedule_once(&db, PURGE_EXPIRED, now + interval)
                .await
                .map_err(|err| err.to_string())?;
            Ok(())
        })
    })
}

/// Handler de [`SEND_INVITATION`]. Genera el token en el momento del envío, así
/// nunca se guarda en claro ni en la cola. Si el SMTP falla, el job se reintenta
/// con un token nuevo y el anterior deja de valer.
pub fn send_invitation_handler(mailer: Mailer, app_base_url: String) -> JobHandler {
    Arc::new(move |db, payload: Value| {
        let mailer = mailer.clone();
        let app_base_url = app_base_url.clone();
        Box::pin(async move {
            let invitation_id = payload
                .get("invitation_id")
                .and_then(Value::as_str)
                .and_then(|raw| Uuid::parse_str(raw).ok())
                .ok_or_else(|| "payload without a valid invitation_id".to_owned())?;

            let email = application::prepare_invitation_email(
                &db,
                invitation_id,
                &app_base_url,
                Utc::now(),
            )
            .await
            .map_err(|err| format!("{err:?}"))?;
            let Some(email) = email else {
                tracing::info!(%invitation_id, "invitation no longer pending; email skipped");
                return Ok(());
            };

            mailer.send(&email).await.map_err(|err| err.to_string())?;
            tracing::info!(%invitation_id, "invitation email sent");
            Ok(())
        })
    })
}

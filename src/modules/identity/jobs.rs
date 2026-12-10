//! Jobs en segundo plano del módulo identity.

use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;

use serde_json::Value;
use uuid::Uuid;

use crate::infrastructure::jobs::{self, JobHandler};
use crate::infrastructure::mail::Mailer;
use crate::modules::identity::application;

pub use crate::modules::identity::application::RESEND_VERIFICATION_JOB as RESEND_VERIFICATION;
pub use crate::modules::identity::application::SEND_INVITATION_JOB as SEND_INVITATION;
pub use crate::modules::identity::application::SEND_REGISTRATION_NOTICE_JOB as SEND_REGISTRATION_NOTICE;
pub use crate::modules::identity::application::SEND_VERIFICATION_JOB as SEND_VERIFICATION;

/// Tipo del job que purga estados OAuth, sesiones y enlaces de verificación vencidos.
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
                email_verifications = report.email_verifications,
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

/// Handler de [`SEND_VERIFICATION`]. Como en las invitaciones, el token se genera
/// al enviar: nunca está en claro en la base de datos ni en la cola.
pub fn send_verification_handler(mailer: Mailer, app_base_url: String) -> JobHandler {
    Arc::new(move |db, payload: Value| {
        let mailer = mailer.clone();
        let app_base_url = app_base_url.clone();
        Box::pin(async move {
            let verification_id = payload_id(&payload, "verification_id")?;
            let email = application::prepare_verification_email(
                &db,
                verification_id,
                &app_base_url,
                Utc::now(),
            )
            .await
            .map_err(|err| format!("{err:?}"))?;
            let Some(email) = email else {
                tracing::info!(%verification_id, "verification no longer pending; email skipped");
                return Ok(());
            };

            mailer.send(&email).await.map_err(|err| err.to_string())?;
            tracing::info!(%verification_id, "verification email sent");
            Ok(())
        })
    })
}

/// Handler de [`SEND_REGISTRATION_NOTICE`]: avisa al dueño de una cuenta de que
/// alguien intentó registrarse con su email.
pub fn send_registration_notice_handler(mailer: Mailer, app_base_url: String) -> JobHandler {
    Arc::new(move |db, payload: Value| {
        let mailer = mailer.clone();
        let app_base_url = app_base_url.clone();
        Box::pin(async move {
            let user_id = payload_id(&payload, "user_id")?;
            let email = application::prepare_registration_notice(&db, user_id, &app_base_url)
                .await
                .map_err(|err| format!("{err:?}"))?;
            let Some(email) = email else {
                return Ok(());
            };

            mailer.send(&email).await.map_err(|err| err.to_string())?;
            tracing::info!(%user_id, "registration notice sent");
            Ok(())
        })
    })
}

/// Handler de [`RESEND_VERIFICATION`]: si la cuenta existe y sigue sin
/// verificar, crea un enlace nuevo y lo envía; en otro caso no hace nada.
pub fn resend_verification_handler(mailer: Mailer, app_base_url: String) -> JobHandler {
    Arc::new(move |db, payload: Value| {
        let mailer = mailer.clone();
        let app_base_url = app_base_url.clone();
        Box::pin(async move {
            let address = payload
                .get("email")
                .and_then(Value::as_str)
                .ok_or_else(|| "payload without a valid email".to_owned())?;
            let Some(verification_id) = application::reissue_verification(&db, address)
                .await
                .map_err(|err| format!("{err:?}"))?
            else {
                return Ok(());
            };
            let Some(email) = application::prepare_verification_email(
                &db,
                verification_id,
                &app_base_url,
                Utc::now(),
            )
            .await
            .map_err(|err| format!("{err:?}"))?
            else {
                return Ok(());
            };

            mailer.send(&email).await.map_err(|err| err.to_string())?;
            tracing::info!(%verification_id, "verification email sent again");
            Ok(())
        })
    })
}

fn payload_id(payload: &Value, key: &str) -> Result<Uuid, String> {
    payload
        .get(key)
        .and_then(Value::as_str)
        .and_then(|raw| Uuid::parse_str(raw).ok())
        .ok_or_else(|| format!("payload without a valid {key}"))
}

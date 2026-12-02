//! Jobs en segundo plano del módulo identity.

use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;

use crate::infrastructure::jobs::{self, JobHandler};
use crate::modules::identity::application;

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

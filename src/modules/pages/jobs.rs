//! Jobs en segundo plano del módulo pages.

use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;

use crate::infrastructure::jobs::{self, JobHandler};
use crate::modules::pages::application::{self, LinkTargets};

/// Tipo del job que borra enlaces huérfanos y adjunciones a entidades desaparecidas.
pub const CLEANUP_LINKS: &str = "pages.cleanup_links";
/// Intervalo entre limpiezas.
pub const CLEANUP_INTERVAL: Duration = Duration::from_secs(3600);

/// Handler de [`CLEANUP_LINKS`]. Usa el mismo registro de [`LinkTargets`] que la
/// API y, al terminar, programa la siguiente pasada.
pub fn cleanup_links_handler(targets: LinkTargets) -> JobHandler {
    Arc::new(move |db, _payload| {
        let targets = targets.clone();
        Box::pin(async move {
            let now = Utc::now();
            let report = application::cleanup_orphans(&db, &targets)
                .await
                .map_err(|err| format!("{err:?}"))?;
            tracing::info!(
                links = report.links,
                attachments = report.attachments,
                "orphan page links cleaned"
            );

            let interval = chrono::Duration::from_std(CLEANUP_INTERVAL)
                .unwrap_or_else(|_| chrono::Duration::hours(1));
            jobs::schedule_once(&db, CLEANUP_LINKS, now + interval)
                .await
                .map_err(|err| err.to_string())?;
            Ok(())
        })
    })
}

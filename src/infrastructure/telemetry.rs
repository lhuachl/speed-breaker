//! Telemetría: integración con Sentry (ADR 0008).
//!
//! - Se activa solo si hay `SENTRY_DSN`; sin él no se envía nada.
//! - Los eventos `ERROR` de `tracing` y los pánicos se envían como eventos; los
//!   `WARN`/`INFO` viajan como breadcrumbs del evento siguiente.
//! - Cada petición HTTP tiene su propio `Hub` con el tag `request_id`, así que un
//!   evento de Sentry lleva el mismo id que los logs (ver `request_context`).
//! - `send_default_pii` está desactivado: no se envían cuerpos, cabeceras
//!   `Authorization` ni direcciones IP.

use std::borrow::Cow;

use sentry::integrations::tracing::{BreadcrumbLayer, ErrorLayer, SpanLayer};
use tracing::{Level, Subscriber};
use tracing_subscriber::Layer;
use tracing_subscriber::filter::{LevelFilter, filter_fn};
use tracing_subscriber::registry::LookupSpan;

use crate::config::SentryConfig;

/// Inicia el cliente de Sentry. Devuelve la guarda que vacía la cola de eventos
/// al soltarse: debe vivir hasta el final de `main`. `None` si no hay DSN.
pub fn init_sentry(config: Option<&SentryConfig>) -> Option<sentry::ClientInitGuard> {
    let config = config?;
    let mut options = sentry::ClientOptions::new()
        .traces_sample_rate(config.traces_sample_rate)
        .send_default_pii(false)
        .attach_stacktrace(true);
    options.release = sentry::release_name!();
    options.environment = Some(Cow::Owned(config.environment.clone()));

    let guard = sentry::init((config.dsn.as_str(), options));
    guard.is_enabled().then_some(guard)
}

/// Capas de `tracing` que alimentan Sentry:
/// - `ERROR` → evento de error;
/// - `WARN`/`INFO` → breadcrumbs adjuntos al siguiente error;
/// - spans `INFO` → trazas de rendimiento, según `SENTRY_TRACES_SAMPLE_RATE`.
///
/// Sin cliente de Sentry iniciado, no hacen nada.
pub fn sentry_layers<S>() -> impl Layer<S>
where
    S: Subscriber + for<'span> LookupSpan<'span>,
{
    SpanLayer::new()
        .with_filter(LevelFilter::INFO)
        .and_then(BreadcrumbLayer::new().with_filter(filter_fn(|meta| {
            matches!(*meta.level(), Level::WARN | Level::INFO)
        })))
        .and_then(ErrorLayer::new().with_filter(LevelFilter::ERROR))
}

//! Arranque de la aplicación: logging, base de datos, migraciones y servidor HTTP.

use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;

use chrono::Utc;
use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing_subscriber::{EnvFilter, fmt, layer::SubscriberExt, util::SubscriberInitExt};

use crate::api::{routes::build_router, state::AppState};
use crate::config::Config;
use crate::infrastructure::database;
use crate::infrastructure::idempotency;
use crate::infrastructure::jobs::{self, Worker};
use crate::infrastructure::mail::Mailer;
use crate::infrastructure::telemetry;
use crate::integration::link_targets;
use crate::modules::identity::google::GoogleOauth;
use crate::modules::identity::jobs as identity_jobs;
use crate::modules::pages::jobs as pages_jobs;

/// Error de arranque de la aplicación.
pub type BootError = Box<dyn Error + Send + Sync>;

/// Configura los logs (JSON en producción, compactos en desarrollo) y las capas de Sentry.
pub fn init_tracing(config: &Config) {
    let filter = EnvFilter::try_new(&config.log_filter).unwrap_or_else(|_| EnvFilter::new("info"));
    // La capa de Sentry no hace nada si no hay cliente (sin SENTRY_DSN).
    let registry = tracing_subscriber::registry()
        .with(filter)
        .with(telemetry::sentry_layers());

    if config.is_production() {
        registry.with(fmt::layer().json()).init();
    } else {
        registry.with(fmt::layer().compact()).init();
    }
}

/// Arranca la aplicación: migraciones, worker de jobs y servidor HTTP hasta recibir SIGINT o SIGTERM.
pub async fn run(config: Config) -> Result<(), BootError> {
    let pool = database::connect(&config.database_url, config.database_max_connections).await?;
    database::migrate(&pool).await?;
    tracing::info!("database migrations applied");

    // Tareas periódicas: una sola pendiente por tipo gracias a la deduplicación.
    jobs::schedule_once(&pool, identity_jobs::PURGE_EXPIRED, Utc::now()).await?;
    jobs::schedule_once(&pool, idempotency::PURGE_JOB, Utc::now()).await?;
    jobs::schedule_once(&pool, pages_jobs::CLEANUP_LINKS, Utc::now()).await?;
    let mailer = Mailer::from_config(config.mail.as_ref())?;
    if !mailer.is_enabled() {
        tracing::warn!(
            "outgoing mail is not configured; registration and invitations are disabled"
        );
    }
    // Entidades enlazables desde páginas: `page` y los adaptadores de la capa
    // de integración (proyectos, tareas, transacciones y cuentas).
    let link_targets = link_targets();
    let worker = Worker::new(pool.clone())
        .register(idempotency::PURGE_JOB, idempotency::purge_handler())
        .register(
            identity_jobs::PURGE_EXPIRED,
            identity_jobs::purge_expired_handler(),
        )
        .register(
            identity_jobs::SEND_INVITATION,
            identity_jobs::send_invitation_handler(mailer.clone(), config.app_base_url.clone()),
        )
        .register(
            identity_jobs::SEND_VERIFICATION,
            identity_jobs::send_verification_handler(mailer.clone(), config.app_base_url.clone()),
        )
        .register(
            identity_jobs::RESEND_VERIFICATION,
            identity_jobs::resend_verification_handler(mailer.clone(), config.app_base_url.clone()),
        )
        .register(
            identity_jobs::SEND_REGISTRATION_NOTICE,
            identity_jobs::send_registration_notice_handler(
                mailer.clone(),
                config.app_base_url.clone(),
            ),
        )
        .register(
            pages_jobs::CLEANUP_LINKS,
            pages_jobs::cleanup_links_handler(link_targets.clone()),
        );
    let (stop_jobs, jobs_stop_signal) = watch::channel(false);
    let worker_task = tokio::spawn(worker.run(jobs_stop_signal));

    let google = match config.auth.google.clone() {
        Some(google_config) => Some(Arc::new(GoogleOauth::new(google_config)?)),
        None => {
            tracing::info!("google sign-in is not configured");
            None
        }
    };

    let state = AppState::new(pool, config.auth.clone(), &config.rate_limit)
        .with_google(google)
        .with_mailer(mailer)
        .with_link_targets(link_targets);
    let app = build_router(state);

    let listener = TcpListener::bind(config.bind_address()).await?;
    tracing::info!(address = %config.bind_address(), "speed-breaker listening");

    // La dirección del peer alimenta el rate limiting por IP.
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;

    // El worker termina el job en curso y se detiene.
    let _ = stop_jobs.send(true);
    if let Err(err) = worker_task.await {
        tracing::warn!(error = %err, "job worker ended abnormally");
    }

    tracing::info!("speed-breaker stopped");
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

/// Sonda de salud para el `HEALTHCHECK` de Docker: hace `GET /health` contra
/// `addr` con la biblioteca estándar (la imagen no lleva curl) y devuelve `true`
/// solo si la respuesta es 200.
pub fn probe_health(addr: &str, timeout: std::time::Duration) -> bool {
    use std::io::{Read, Write};
    use std::net::{TcpStream, ToSocketAddrs};

    let Some(target) = addr
        .to_socket_addrs()
        .ok()
        .and_then(|mut addrs| addrs.next())
    else {
        return false;
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&target, timeout) else {
        return false;
    };
    if stream.set_read_timeout(Some(timeout)).is_err()
        || stream.set_write_timeout(Some(timeout)).is_err()
    {
        return false;
    }
    let request = "GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n";
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut status_line = [0u8; 12];
    stream.read_exact(&mut status_line).is_ok() && status_line.ends_with(b" 200")
}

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
use crate::infrastructure::jobs::{self, Worker};
use crate::infrastructure::mail::Mailer;
use crate::infrastructure::telemetry;
use crate::modules::identity::google::GoogleOauth;
use crate::modules::identity::jobs as identity_jobs;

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
    let mailer = Mailer::from_config(config.mail.as_ref())?;
    if !mailer.is_enabled() {
        tracing::warn!("outgoing mail is not configured; invitations are disabled");
    }
    let worker = Worker::new(pool.clone())
        .register(
            identity_jobs::PURGE_EXPIRED,
            identity_jobs::purge_expired_handler(),
        )
        .register(
            identity_jobs::SEND_INVITATION,
            identity_jobs::send_invitation_handler(mailer.clone(), config.app_base_url.clone()),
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
        .with_mailer(mailer);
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

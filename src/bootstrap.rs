//! Arranque de la aplicación: logging, base de datos, migraciones y servidor HTTP.

use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;

use tokio::net::TcpListener;
use tracing_subscriber::{EnvFilter, fmt, layer::SubscriberExt, util::SubscriberInitExt};

use crate::api::{routes::build_router, state::AppState};
use crate::config::Config;
use crate::infrastructure::database;
use crate::modules::identity::google::GoogleOauth;

pub type BootError = Box<dyn Error + Send + Sync>;

pub fn init_tracing(config: &Config) {
    let filter = EnvFilter::try_new(&config.log_filter).unwrap_or_else(|_| EnvFilter::new("info"));
    let registry = tracing_subscriber::registry().with(filter);

    if config.is_production() {
        registry.with(fmt::layer().json()).init();
    } else {
        registry.with(fmt::layer().compact()).init();
    }
}

pub async fn run(config: Config) -> Result<(), BootError> {
    let pool = database::connect(&config.database_url, config.database_max_connections).await?;
    database::migrate(&pool).await?;
    tracing::info!("database migrations applied");

    let google = match config.auth.google.clone() {
        Some(google_config) => Some(Arc::new(GoogleOauth::new(google_config)?)),
        None => {
            tracing::info!("google sign-in is not configured");
            None
        }
    };

    let state = AppState::new(pool, config.auth.clone(), &config.rate_limit).with_google(google);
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

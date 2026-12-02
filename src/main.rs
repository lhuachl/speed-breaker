use speed_breaker::{bootstrap, config::Config, infrastructure::telemetry};

fn main() -> Result<(), bootstrap::BootError> {
    let _ = dotenvy::dotenv();
    let config = Config::from_env()?;

    // Sentry arranca antes del runtime para capturar también pánicos tempranos.
    // La guarda vacía la cola de eventos al terminar `main`.
    let _sentry = telemetry::init_sentry(config.sentry.as_ref());

    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?
        .block_on(async {
            bootstrap::init_tracing(&config);
            bootstrap::run(config).await
        })
}

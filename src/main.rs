use std::time::Duration;

use speed_breaker::{bootstrap, config::Config, infrastructure::telemetry};

fn main() -> Result<(), bootstrap::BootError> {
    // `speed-breaker healthcheck`: lo usa el HEALTHCHECK de la imagen Docker.
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        let port = std::env::var("APP_PORT").unwrap_or_else(|_| "8080".to_owned());
        let healthy = bootstrap::probe_health(&format!("127.0.0.1:{port}"), Duration::from_secs(2));
        std::process::exit(if healthy { 0 } else { 1 });
    }

    // `speed-breaker openapi`: imprime el contrato OpenAPI sin base de datos ni
    // configuración. Lo usa `make openapi` para generar el cliente tipado de web/.
    if std::env::args().nth(1).as_deref() == Some("openapi") {
        println!("{}", speed_breaker::api::openapi::pretty_json());
        return Ok(());
    }

    // Sin `.env` se usa el entorno tal cual; un `.env` mal escrito se rechaza,
    // porque dotenvy deja de leer en la primera línea inválida y las variables
    // siguientes desaparecerían sin aviso.
    if let Err(err) = dotenvy::dotenv()
        && !err.not_found()
    {
        return Err(format!("no se pudo leer .env: {err}").into());
    }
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

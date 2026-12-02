use speed_breaker::{bootstrap, config::Config};

#[tokio::main]
async fn main() -> Result<(), bootstrap::BootError> {
    let _ = dotenvy::dotenv();
    let config = Config::from_env()?;
    bootstrap::init_tracing(&config);
    bootstrap::run(config).await
}

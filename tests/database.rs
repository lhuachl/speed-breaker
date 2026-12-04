//! Configuración de las conexiones del pool de la aplicación.

use speed_breaker::infrastructure::database;

/// Las consultas de la API son cortas: la compilación JIT de PostgreSQL solo
/// añade latencia, así que el pool la desactiva en cada conexión.
#[tokio::test]
async fn pooled_connections_run_without_jit() {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL must be set");
    let pool = database::connect(&url, 1).await.expect("connect");
    let jit: String = sqlx::query_scalar("SHOW jit")
        .fetch_one(&pool)
        .await
        .expect("SHOW jit");
    assert_eq!(jit, "off");
}

//! Conexión y migraciones de PostgreSQL. PostgreSQL es la fuente de verdad.

use std::time::Duration;

use sqlx::{PgPool, postgres::PgPoolOptions};

/// Abre el pool de conexiones a PostgreSQL.
pub async fn connect(database_url: &str, max_connections: u32) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(5))
        .connect(database_url)
        .await
}

/// Aplica las migraciones versionadas de `migrations/` embebidas en el binario.
pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!("./migrations").run(pool).await
}

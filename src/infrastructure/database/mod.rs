//! Conexión y migraciones de PostgreSQL. PostgreSQL es la fuente de verdad.

use std::{str::FromStr, time::Duration};

use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgPoolOptions},
};

/// Abre el pool de conexiones a PostgreSQL.
///
/// Cada conexión arranca con `jit=off`: las consultas de la API son cortas y la
/// compilación JIT de PostgreSQL les añade del orden de 150 ms cuando el
/// planificador estima un coste alto (medido en el resumen de horas de un año).
pub async fn connect(database_url: &str, max_connections: u32) -> Result<PgPool, sqlx::Error> {
    let options = PgConnectOptions::from_str(database_url)?.options([("jit", "off")]);
    PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await
}

/// Aplica las migraciones versionadas de `migrations/` embebidas en el binario.
pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!("./migrations").run(pool).await
}

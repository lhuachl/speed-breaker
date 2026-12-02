use std::sync::Arc;

use sqlx::PgPool;

use crate::config::AuthConfig;
use crate::modules::identity::google::GoogleOauth;

/// Estado compartido por todos los handlers. Solo dependencias de infraestructura
/// y configuración; la lógica de negocio vive en los módulos.
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub auth: Arc<AuthConfig>,
    /// `None` si Google no está configurado: sus rutas responden 503.
    pub google: Option<Arc<GoogleOauth>>,
}

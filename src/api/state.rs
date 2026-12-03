use std::sync::Arc;

use sqlx::PgPool;

use crate::api::rate_limit::RateLimits;
use crate::config::{AuthConfig, RateLimitConfig};
use crate::infrastructure::mail::Mailer;
use crate::modules::identity::google::GoogleOauth;
use crate::modules::pages::application::LinkTargets;

/// Estado compartido por todos los handlers. Solo dependencias de infraestructura
/// y configuración; la lógica de negocio vive en los módulos.
#[derive(Clone)]
pub struct AppState {
    /// Pool de conexiones a PostgreSQL.
    pub db: PgPool,
    /// Secretos y tiempos de vida de los tokens.
    pub auth: Arc<AuthConfig>,
    /// `None` si Google no está configurado: sus rutas responden 503.
    pub google: Option<Arc<GoogleOauth>>,
    /// Límites en memoria de las rutas de autenticación (una sola instancia, ADR 0007).
    pub rate_limits: Arc<RateLimits>,
    /// Correo saliente. Desactivado por defecto.
    pub mailer: Mailer,
    /// Entidades enlazables (puerto `LinkTarget` de pages). Por defecto solo `page`.
    pub link_targets: LinkTargets,
}

impl AppState {
    /// Estado sin Google OAuth. Añadir dependencias aquí no rompe a quien lo construye.
    pub fn new(db: PgPool, auth: AuthConfig, rate_limit: &RateLimitConfig) -> Self {
        Self {
            db,
            auth: Arc::new(auth),
            google: None,
            rate_limits: Arc::new(RateLimits::new(rate_limit)),
            mailer: Mailer::Disabled,
            link_targets: LinkTargets::default(),
        }
    }

    /// Configura el correo saliente.
    pub fn with_mailer(mut self, mailer: Mailer) -> Self {
        self.mailer = mailer;
        self
    }

    /// Configura el registro de entidades enlazables que usan enlaces y menciones.
    pub fn with_link_targets(mut self, link_targets: LinkTargets) -> Self {
        self.link_targets = link_targets;
        self
    }

    /// Activa (o deja desactivado con `None`) el inicio de sesión con Google.
    pub fn with_google(mut self, google: Option<Arc<GoogleOauth>>) -> Self {
        self.google = google;
        self
    }
}

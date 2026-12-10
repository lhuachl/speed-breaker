//! Configuración tipada desde variables de entorno (ver `.env.example`).

use std::env;
use std::fmt;

#[derive(Clone, PartialEq)]
/// Configuración completa de la aplicación, leída de variables de entorno.
pub struct Config {
    /// Entorno: `development` o `production` (`APP_ENV`).
    pub app_env: String,
    /// Dirección de escucha (`APP_HOST`).
    pub host: String,
    /// Puerto de escucha (`APP_PORT`).
    pub port: u16,
    /// Conexión a PostgreSQL (`DATABASE_URL`). Nunca aparece en `Debug`.
    pub database_url: String,
    /// Tamaño máximo del pool (`DATABASE_MAX_CONNECTIONS`).
    pub database_max_connections: u32,
    /// Filtro de logs de `tracing` (`LOG_FILTER`).
    pub log_filter: String,
    /// Autenticación y tokens.
    pub auth: AuthConfig,
    /// Límites de las rutas de autenticación.
    pub rate_limit: RateLimitConfig,
    /// SMTP de salida; `None` desactiva el correo (y con él el registro y las invitaciones).
    pub mail: Option<MailConfig>,
    /// URL pública de la aplicación, base de los enlaces enviados por correo.
    pub app_base_url: String,
    /// Sentry; `None` sin `SENTRY_DSN`.
    pub sentry: Option<SentryConfig>,
}

/// Secretos fuera de `Debug`: nunca deben aparecer en logs.
#[derive(Clone, PartialEq, Eq)]
pub struct AuthConfig {
    /// Secreto de firma de los access tokens (`JWT_SECRET`).
    pub jwt_secret: String,
    /// Vida del access token, en segundos.
    pub access_ttl_seconds: i64,
    /// Vida del refresh token, en segundos.
    pub refresh_ttl_seconds: i64,
    /// Google OAuth; `None` si no está configurado (to-do).
    pub google: Option<GoogleConfig>,
}

#[derive(Clone, PartialEq, Eq)]
/// Cliente OAuth de Google (to-do: fuera de la primera versión).
pub struct GoogleConfig {
    /// Client id de Google.
    pub client_id: String,
    /// Client secret de Google.
    pub client_secret: String,
    /// URL de callback registrada en Google.
    pub redirect_uri: String,
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("app_env", &self.app_env)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("database_url", &"<redacted>")
            .field("database_max_connections", &self.database_max_connections)
            .field("log_filter", &self.log_filter)
            .field("auth", &self.auth)
            .field("rate_limit", &self.rate_limit)
            .field("mail", &self.mail)
            .field("app_base_url", &self.app_base_url)
            .field("sentry", &self.sentry)
            .finish()
    }
}

impl fmt::Debug for AuthConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthConfig")
            .field("jwt_secret", &"<redacted>")
            .field("access_ttl_seconds", &self.access_ttl_seconds)
            .field("refresh_ttl_seconds", &self.refresh_ttl_seconds)
            .field("google", &self.google.as_ref().map(|_| "<configured>"))
            .finish()
    }
}

impl fmt::Debug for GoogleConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("GoogleConfig")
            .field("client_id", &"<redacted>")
            .field("client_secret", &"<redacted>")
            .field("redirect_uri", &self.redirect_uri)
            .finish()
    }
}

/// Límites de las rutas de autenticación (ver `api::rate_limit`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RateLimitConfig {
    /// Peticiones por minuto y por IP a registro, login, refresh y aceptar invitación.
    pub auth_per_minute: u32,
    /// Intentos de login por email cada 15 minutos.
    pub login_attempts_per_email: u32,
    /// Tomar la IP del cliente de `X-Forwarded-For`. Solo debe activarse detrás
    /// de un proxy de confianza que sobrescriba esa cabecera (Caddy en producción).
    pub trust_forwarded_for: bool,
}

impl Default for RateLimitConfig {
    fn default() -> Self {
        Self {
            auth_per_minute: 20,
            login_attempts_per_email: 10,
            trust_forwarded_for: false,
        }
    }
}

/// Envío de errores a Sentry (ADR 0008).
#[derive(Clone, PartialEq)]
pub struct SentryConfig {
    /// DSN del proyecto. Nunca aparece en `Debug`.
    pub dsn: String,
    /// Entorno con el que se etiquetan los eventos (por defecto, `APP_ENV`).
    pub environment: String,
    /// Fracción de peticiones con traza de rendimiento, de 0.0 a 1.0.
    pub traces_sample_rate: f32,
}

impl fmt::Debug for SentryConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SentryConfig")
            .field("dsn", &"<redacted>")
            .field("environment", &self.environment)
            .field("traces_sample_rate", &self.traces_sample_rate)
            .finish()
    }
}

/// Seguridad de la conexión SMTP.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SmtpSecurity {
    /// Sin cifrado. Solo para desarrollo local (Mailpit).
    None,
    /// Conexión en claro que se eleva a TLS (puerto 587, OCI Email Delivery).
    StartTls,
    /// TLS desde el inicio (puerto 465).
    Tls,
}

/// Servidor SMTP de salida.
#[derive(Clone, PartialEq, Eq)]
pub struct MailConfig {
    /// Host SMTP.
    pub host: String,
    /// Puerto SMTP.
    pub port: u16,
    /// Usuario SMTP, si el servidor exige autenticación.
    pub username: Option<String>,
    /// Contraseña SMTP. Nunca aparece en `Debug`.
    pub password: Option<String>,
    /// Modo de cifrado.
    pub security: SmtpSecurity,
    /// Remitente, por ejemplo `Speed-Breaker <no-reply@ejemplo.com>`.
    pub from: String,
}

impl fmt::Debug for MailConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MailConfig")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username.as_ref().map(|_| "<set>"))
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .field("security", &self.security)
            .field("from", &self.from)
            .finish()
    }
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
/// Error al leer la configuración.
pub enum ConfigError {
    #[error("missing required environment variable {0}")]
    /// Falta una variable obligatoria.
    Missing(&'static str),
    #[error("invalid value for {name}: {reason}")]
    /// Una variable tiene un valor inválido.
    Invalid {
        /// Nombre de la variable.
        name: &'static str,
        /// Motivo del rechazo.
        reason: String,
    },
}

/// Longitud mínima del secreto de firma de los access tokens (HS256).
pub const MIN_JWT_SECRET_LEN: usize = 32;

impl Config {
    /// Lee la configuración de las variables de entorno del proceso.
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|key| env::var(key).ok())
    }

    /// Permite probar la configuración sin tocar el entorno del proceso.
    pub fn from_lookup<F>(lookup: F) -> Result<Self, ConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let get = |key: &'static str, default: &str| {
            lookup(key)
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| default.to_owned())
        };
        let required = |key: &'static str| {
            lookup(key)
                .filter(|v| !v.trim().is_empty())
                .ok_or(ConfigError::Missing(key))
        };

        let port_raw = get("APP_PORT", "8080");
        let port = port_raw.parse::<u16>().map_err(|_| ConfigError::Invalid {
            name: "APP_PORT",
            reason: format!("'{port_raw}' is not a valid port"),
        })?;

        let max_raw = get("DATABASE_MAX_CONNECTIONS", "10");
        let database_max_connections = max_raw
            .parse::<u32>()
            .ok()
            .filter(|n| (1..=200).contains(n))
            .ok_or_else(|| ConfigError::Invalid {
                name: "DATABASE_MAX_CONNECTIONS",
                reason: "must be an integer between 1 and 200".to_owned(),
            })?;

        let database_url = required("DATABASE_URL")?;

        let jwt_secret = required("JWT_SECRET")?;
        if jwt_secret.len() < MIN_JWT_SECRET_LEN {
            return Err(ConfigError::Invalid {
                name: "JWT_SECRET",
                reason: format!("must be at least {MIN_JWT_SECRET_LEN} characters"),
            });
        }

        let access_ttl_seconds = parse_seconds(
            &get("ACCESS_TOKEN_TTL_SECONDS", "900"),
            "ACCESS_TOKEN_TTL_SECONDS",
        )?;
        let refresh_ttl_seconds = parse_seconds(
            &get("REFRESH_TOKEN_TTL_SECONDS", "1209600"),
            "REFRESH_TOKEN_TTL_SECONDS",
        )?;

        // Google es opcional: sin client id, las rutas de Google responden 503.
        let google = match lookup("GOOGLE_CLIENT_ID").filter(|v| !v.trim().is_empty()) {
            None => None,
            Some(client_id) => Some(GoogleConfig {
                client_id,
                client_secret: required("GOOGLE_CLIENT_SECRET")?,
                redirect_uri: required("GOOGLE_REDIRECT_URI")?,
            }),
        };

        let rate_limit = RateLimitConfig {
            auth_per_minute: parse_positive(
                &get("RATE_LIMIT_AUTH_PER_MINUTE", "20"),
                "RATE_LIMIT_AUTH_PER_MINUTE",
            )?,
            login_attempts_per_email: parse_positive(
                &get("RATE_LIMIT_LOGIN_PER_EMAIL", "10"),
                "RATE_LIMIT_LOGIN_PER_EMAIL",
            )?,
            trust_forwarded_for: parse_bool(
                &get("TRUST_FORWARDED_FOR", "false"),
                "TRUST_FORWARDED_FOR",
            )?,
        };

        let mail = match lookup("SMTP_HOST").filter(|v| !v.trim().is_empty()) {
            None => None,
            Some(host) => {
                let port_raw = get("SMTP_PORT", "587");
                let port = port_raw.parse::<u16>().map_err(|_| ConfigError::Invalid {
                    name: "SMTP_PORT",
                    reason: format!("'{port_raw}' is not a valid port"),
                })?;
                let security = match get("SMTP_SECURITY", "starttls")
                    .to_ascii_lowercase()
                    .as_str()
                {
                    "none" => SmtpSecurity::None,
                    "starttls" => SmtpSecurity::StartTls,
                    "tls" => SmtpSecurity::Tls,
                    other => {
                        return Err(ConfigError::Invalid {
                            name: "SMTP_SECURITY",
                            reason: format!("'{other}' must be none, starttls or tls"),
                        });
                    }
                };
                Some(MailConfig {
                    host,
                    port,
                    username: lookup("SMTP_USERNAME").filter(|v| !v.trim().is_empty()),
                    password: lookup("SMTP_PASSWORD").filter(|v| !v.trim().is_empty()),
                    security,
                    from: required("MAIL_FROM")?,
                })
            }
        };
        let app_env = get("APP_ENV", "development");
        let sentry = match lookup("SENTRY_DSN").filter(|v| !v.trim().is_empty()) {
            None => None,
            Some(dsn) => {
                let raw_rate = get("SENTRY_TRACES_SAMPLE_RATE", "0");
                let traces_sample_rate = raw_rate
                    .parse::<f32>()
                    .ok()
                    .filter(|rate| (0.0..=1.0).contains(rate))
                    .ok_or_else(|| ConfigError::Invalid {
                        name: "SENTRY_TRACES_SAMPLE_RATE",
                        reason: format!("'{raw_rate}' must be a number between 0 and 1"),
                    })?;
                Some(SentryConfig {
                    dsn,
                    environment: get("SENTRY_ENVIRONMENT", &app_env),
                    traces_sample_rate,
                })
            }
        };
        let app_base_url = get("APP_BASE_URL", "http://localhost:8080")
            .trim_end_matches('/')
            .to_owned();

        Ok(Self {
            app_env,
            host: get("APP_HOST", "127.0.0.1"),
            port,
            database_url,
            database_max_connections,
            log_filter: get("LOG_FILTER", "info"),
            auth: AuthConfig {
                jwt_secret,
                access_ttl_seconds,
                refresh_ttl_seconds,
                google,
            },
            rate_limit,
            mail,
            app_base_url,
            sentry,
        })
    }

    /// Dirección `host:puerto` en la que escucha el servidor.
    pub fn bind_address(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }

    /// `true` si `APP_ENV` es `production`.
    pub fn is_production(&self) -> bool {
        self.app_env == "production"
    }
}

fn parse_positive(raw: &str, name: &'static str) -> Result<u32, ConfigError> {
    raw.parse::<u32>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| ConfigError::Invalid {
            name,
            reason: "must be a positive integer".to_owned(),
        })
}

fn parse_bool(raw: &str, name: &'static str) -> Result<bool, ConfigError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" => Ok(true),
        "false" | "0" | "no" => Ok(false),
        _ => Err(ConfigError::Invalid {
            name,
            reason: "must be true or false".to_owned(),
        }),
    }
}

fn parse_seconds(raw: &str, name: &'static str) -> Result<i64, ConfigError> {
    raw.parse::<i64>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| ConfigError::Invalid {
            name,
            reason: "must be a positive number of seconds".to_owned(),
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    fn lookup(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |key| map.get(key).cloned()
    }

    fn base() -> Vec<(&'static str, &'static str)> {
        vec![("DATABASE_URL", "postgres://x"), ("JWT_SECRET", SECRET)]
    }

    #[test]
    fn applies_defaults_when_only_required_values_are_set() {
        let config = Config::from_lookup(lookup(&base())).unwrap();
        assert_eq!(config.port, 8080);
        assert_eq!(config.host, "127.0.0.1");
        assert_eq!(config.database_max_connections, 10);
        assert_eq!(config.auth.access_ttl_seconds, 900);
        assert!(config.auth.google.is_none());
        assert!(!config.is_production());
    }

    #[test]
    fn rate_limits_have_safe_defaults_and_can_be_overridden() {
        let defaults = Config::from_lookup(lookup(&base())).unwrap();
        assert_eq!(defaults.rate_limit, RateLimitConfig::default());
        assert!(!defaults.rate_limit.trust_forwarded_for);

        let mut pairs = base();
        pairs.push(("RATE_LIMIT_AUTH_PER_MINUTE", "5"));
        pairs.push(("TRUST_FORWARDED_FOR", "true"));
        let custom = Config::from_lookup(lookup(&pairs)).unwrap();
        assert_eq!(custom.rate_limit.auth_per_minute, 5);
        assert!(custom.rate_limit.trust_forwarded_for);
    }

    #[test]
    fn rejects_a_zero_rate_limit_and_a_non_boolean_trust_flag() {
        let mut zero = base();
        zero.push(("RATE_LIMIT_LOGIN_PER_EMAIL", "0"));
        assert!(Config::from_lookup(lookup(&zero)).is_err());

        let mut flag = base();
        flag.push(("TRUST_FORWARDED_FOR", "maybe"));
        assert!(Config::from_lookup(lookup(&flag)).is_err());
    }

    #[test]
    fn mail_is_disabled_without_smtp_host() {
        let config = Config::from_lookup(lookup(&base())).unwrap();
        assert!(config.mail.is_none());
        assert_eq!(config.app_base_url, "http://localhost:8080");
    }

    #[test]
    fn smtp_host_requires_a_sender_and_a_valid_security_mode() {
        let mut no_from = base();
        no_from.push(("SMTP_HOST", "smtp.example.com"));
        assert_eq!(
            Config::from_lookup(lookup(&no_from)),
            Err(ConfigError::Missing("MAIL_FROM"))
        );

        let mut bad_mode = no_from.clone();
        bad_mode.push(("MAIL_FROM", "no-reply@example.com"));
        bad_mode.push(("SMTP_SECURITY", "ssl3"));
        assert!(Config::from_lookup(lookup(&bad_mode)).is_err());
    }

    #[test]
    fn smtp_password_is_never_printed() {
        let mut pairs = base();
        pairs.push(("SMTP_HOST", "smtp.example.com"));
        pairs.push(("MAIL_FROM", "no-reply@example.com"));
        pairs.push(("SMTP_PASSWORD", "smtp-super-secret"));
        pairs.push(("APP_BASE_URL", "https://app.example.com/"));
        let config = Config::from_lookup(lookup(&pairs)).unwrap();
        assert_eq!(
            config.mail.as_ref().unwrap().security,
            SmtpSecurity::StartTls
        );
        assert_eq!(config.app_base_url, "https://app.example.com");
        assert!(!format!("{config:?}").contains("smtp-super-secret"));
    }

    #[test]
    fn sentry_is_optional_and_inherits_the_environment() {
        assert!(
            Config::from_lookup(lookup(&base()))
                .unwrap()
                .sentry
                .is_none()
        );

        let mut pairs = base();
        pairs.push(("APP_ENV", "production"));
        pairs.push(("SENTRY_DSN", "https://public@o0.ingest.sentry.io/1"));
        pairs.push(("SENTRY_TRACES_SAMPLE_RATE", "0.25"));
        let config = Config::from_lookup(lookup(&pairs)).unwrap();
        let sentry = config.sentry.as_ref().unwrap();
        assert_eq!(sentry.environment, "production");
        assert_eq!(sentry.traces_sample_rate, 0.25);
        assert!(!format!("{config:?}").contains("public@o0"));
    }

    #[test]
    fn rejects_an_out_of_range_sample_rate() {
        let mut pairs = base();
        pairs.push(("SENTRY_DSN", "https://public@o0.ingest.sentry.io/1"));
        pairs.push(("SENTRY_TRACES_SAMPLE_RATE", "1.5"));
        assert!(Config::from_lookup(lookup(&pairs)).is_err());
    }

    #[test]
    fn requires_database_url() {
        assert_eq!(
            Config::from_lookup(lookup(&[("JWT_SECRET", SECRET)])),
            Err(ConfigError::Missing("DATABASE_URL"))
        );
    }

    #[test]
    fn requires_a_long_enough_jwt_secret() {
        let err = Config::from_lookup(lookup(&[
            ("DATABASE_URL", "postgres://x"),
            ("JWT_SECRET", "short"),
        ]))
        .unwrap_err();
        assert!(matches!(
            err,
            ConfigError::Invalid {
                name: "JWT_SECRET",
                ..
            }
        ));
    }

    #[test]
    fn google_requires_its_full_triplet_when_enabled() {
        let mut pairs = base();
        pairs.push(("GOOGLE_CLIENT_ID", "id"));
        assert_eq!(
            Config::from_lookup(lookup(&pairs)),
            Err(ConfigError::Missing("GOOGLE_CLIENT_SECRET"))
        );
    }

    #[test]
    fn rejects_invalid_port() {
        let mut pairs = base();
        pairs.push(("APP_PORT", "http"));
        let err = Config::from_lookup(lookup(&pairs)).unwrap_err();
        assert!(matches!(
            err,
            ConfigError::Invalid {
                name: "APP_PORT",
                ..
            }
        ));
    }

    #[test]
    fn rejects_out_of_range_pool_size() {
        let mut pairs = base();
        pairs.push(("DATABASE_MAX_CONNECTIONS", "0"));
        let err = Config::from_lookup(lookup(&pairs)).unwrap_err();
        assert!(matches!(
            err,
            ConfigError::Invalid {
                name: "DATABASE_MAX_CONNECTIONS",
                ..
            }
        ));
    }

    #[test]
    fn debug_output_never_contains_secrets() {
        let mut pairs = base();
        pairs.push(("GOOGLE_CLIENT_ID", "gid"));
        pairs.push(("GOOGLE_CLIENT_SECRET", "gsecret"));
        pairs.push(("GOOGLE_REDIRECT_URI", "http://localhost/cb"));
        let rendered = format!("{:?}", Config::from_lookup(lookup(&pairs)).unwrap());
        assert!(!rendered.contains(SECRET));
        assert!(!rendered.contains("gsecret"));
        assert!(!rendered.contains("postgres://x"));
    }
}

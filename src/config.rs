//! Configuración tipada desde variables de entorno (ver `.env.example`).

use std::env;
use std::fmt;

#[derive(Clone, PartialEq, Eq)]
pub struct Config {
    pub app_env: String,
    pub host: String,
    pub port: u16,
    pub database_url: String,
    pub database_max_connections: u32,
    pub log_filter: String,
    pub auth: AuthConfig,
}

/// Secretos fuera de `Debug`: nunca deben aparecer en logs.
#[derive(Clone, PartialEq, Eq)]
pub struct AuthConfig {
    pub jwt_secret: String,
    pub access_ttl_seconds: i64,
    pub refresh_ttl_seconds: i64,
    pub google: Option<GoogleConfig>,
}

#[derive(Clone, PartialEq, Eq)]
pub struct GoogleConfig {
    pub client_id: String,
    pub client_secret: String,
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

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("missing required environment variable {0}")]
    Missing(&'static str),
    #[error("invalid value for {name}: {reason}")]
    Invalid { name: &'static str, reason: String },
}

/// Longitud mínima del secreto de firma de los access tokens (HS256).
pub const MIN_JWT_SECRET_LEN: usize = 32;

impl Config {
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

        Ok(Self {
            app_env: get("APP_ENV", "development"),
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
        })
    }

    pub fn bind_address(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }

    pub fn is_production(&self) -> bool {
        self.app_env == "production"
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

//! Rate limiting en memoria para las rutas de autenticación.
//!
//! Speed-Breaker corre como una sola instancia (ADR 0007), así que un contador en
//! memoria es suficiente: no hace falta estado compartido entre procesos. Si algún
//! día hay varias instancias, este módulo debe pasar a PostgreSQL.
//!
//! Tres políticas:
//! - **Por IP** en registro, verificación y reenvío, login, refresh y aceptación
//!   de invitaciones: frena el abuso desde un mismo origen.
//! - **Por email** en registro y reenvío (mismo cupo y ventana que el de login,
//!   contado aparte): nadie llena de correos el buzón de otro.
//! - **Por email** en login: frena el credential stuffing aunque el atacante
//!   reparta los intentos entre muchas IP.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::{
    extract::{ConnectInfo, FromRequestParts},
    http::{HeaderMap, request::Parts},
};

use crate::api::state::AppState;
use crate::config::RateLimitConfig;
use crate::shared::errors::AppError;

/// Por encima de este número de claves se purgan las ventanas vencidas, para
/// que la memoria no crezca sin límite con IPs o emails de un solo uso.
const PURGE_THRESHOLD: usize = 10_000;

/// Ventana del límite por IP de las rutas de autenticación.
pub const AUTH_IP_WINDOW: Duration = Duration::from_secs(60);
/// Ventana del límite de intentos de login por email.
pub const LOGIN_EMAIL_WINDOW: Duration = Duration::from_secs(15 * 60);

/// Resultado de consultar un limitador.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// La petición entra y consume una unidad del cupo.
    Allowed,
    /// Cupo agotado; se podrá reintentar pasado `retry_after`.
    Limited {
        /// Tiempo hasta que se abre la siguiente ventana.
        retry_after: Duration,
    },
}

#[derive(Debug, Clone, Copy)]
struct Window {
    started: Instant,
    count: u32,
}

/// Limitador de ventana fija: como mucho `limit` peticiones por clave en cada
/// ventana de duración `window`.
#[derive(Debug)]
pub struct FixedWindowLimiter {
    limit: u32,
    window: Duration,
    entries: Mutex<HashMap<String, Window>>,
}

impl FixedWindowLimiter {
    /// Crea un limitador con `limit` peticiones por `window`.
    pub fn new(limit: u32, window: Duration) -> Self {
        Self {
            limit,
            window,
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// Consulta y consume cupo para `key` en el instante actual.
    pub fn check(&self, key: &str) -> Decision {
        self.check_at(key, Instant::now())
    }

    /// Igual que [`check`](Self::check) pero con el instante explícito, para que
    /// las pruebas controlen el tiempo sin esperar.
    pub fn check_at(&self, key: &str, now: Instant) -> Decision {
        // Un pánico con el lock tomado no debe dejar el limitador inservible.
        let mut entries = self
            .entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if entries.len() >= PURGE_THRESHOLD {
            let window = self.window;
            entries.retain(|_, w| now.saturating_duration_since(w.started) < window);
        }

        let entry = entries.entry(key.to_owned()).or_insert(Window {
            started: now,
            count: 0,
        });
        if now.saturating_duration_since(entry.started) >= self.window {
            *entry = Window {
                started: now,
                count: 0,
            };
        }

        if entry.count >= self.limit {
            let elapsed = now.saturating_duration_since(entry.started);
            return Decision::Limited {
                retry_after: self.window.saturating_sub(elapsed),
            };
        }
        entry.count += 1;
        Decision::Allowed
    }

    /// Número de claves con ventana registrada. Solo para pruebas.
    #[cfg(test)]
    fn tracked_keys(&self) -> usize {
        self.entries.lock().map(|e| e.len()).unwrap_or(0)
    }
}

/// Políticas de límite de la aplicación.
#[derive(Debug)]
pub struct RateLimits {
    auth_ip: FixedWindowLimiter,
    login_email: FixedWindowLimiter,
    mail_email: FixedWindowLimiter,
    trust_forwarded_for: bool,
}

impl RateLimits {
    /// Construye las políticas a partir de la configuración.
    pub fn new(config: &RateLimitConfig) -> Self {
        Self {
            auth_ip: FixedWindowLimiter::new(config.auth_per_minute, AUTH_IP_WINDOW),
            login_email: FixedWindowLimiter::new(
                config.login_attempts_per_email,
                LOGIN_EMAIL_WINDOW,
            ),
            mail_email: FixedWindowLimiter::new(
                config.login_attempts_per_email,
                LOGIN_EMAIL_WINDOW,
            ),
            trust_forwarded_for: config.trust_forwarded_for,
        }
    }

    /// `true` si la IP del cliente se toma de `X-Forwarded-For` (detrás del proxy).
    pub fn trust_forwarded_for(&self) -> bool {
        self.trust_forwarded_for
    }

    /// Límite por IP de las rutas de autenticación. Sin IP conocida, todas las
    /// peticiones comparten la misma clave: es la opción conservadora.
    pub fn check_auth_ip(&self, ip: Option<IpAddr>) -> Result<(), AppError> {
        let key = ip.map_or_else(|| "unknown".to_owned(), |ip| ip.to_string());
        into_result(self.auth_ip.check(&key))
    }

    /// Límite de registros y reenvíos por email. Se cuenta por el email recibido,
    /// exista o no, así que un 429 no revela nada.
    pub fn check_mail_email(&self, email: &str) -> Result<(), AppError> {
        into_result(self.mail_email.check(&email.trim().to_lowercase()))
    }

    /// Límite de intentos de login por email (normalizado en minúsculas).
    pub fn check_login_email(&self, email: &str) -> Result<(), AppError> {
        into_result(self.login_email.check(&email.trim().to_lowercase()))
    }
}

/// Convierte una decisión en resultado. `Retry-After` se redondea hacia arriba
/// a segundos enteros y nunca es 0: el cliente debe esperar al menos 1 s.
fn into_result(decision: Decision) -> Result<(), AppError> {
    match decision {
        Decision::Allowed => Ok(()),
        Decision::Limited { retry_after } => {
            let rounded_up = retry_after.as_secs() + u64::from(retry_after.subsec_nanos() > 0);
            Err(AppError::RateLimited {
                retry_after_secs: rounded_up.max(1),
            })
        }
    }
}

/// IP del cliente. Con `trust_forwarded_for`, se usa la última entrada de
/// `X-Forwarded-For`, que es la que añade el proxy de confianza (Caddy). Sin él,
/// la cabecera se ignora: si no, cualquiera saltaría el límite falsificándola.
pub fn client_ip(
    headers: &HeaderMap,
    peer: Option<SocketAddr>,
    trust_forwarded_for: bool,
) -> Option<IpAddr> {
    if trust_forwarded_for {
        let forwarded = headers
            .get("x-forwarded-for")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.rsplit(',').next())
            .and_then(|last| last.trim().parse::<IpAddr>().ok());
        if forwarded.is_some() {
            return forwarded;
        }
    }
    peer.map(|addr| addr.ip())
}

/// Extractor que aplica el límite por IP de las rutas de autenticación. Se
/// declara antes del cuerpo, así una petición limitada no llega a parsearse.
#[derive(Debug, Clone, Copy)]
pub struct AuthRateLimit;

impl FromRequestParts<AppState> for AuthRateLimit {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|info| info.0);
        let ip = client_ip(
            &parts.headers,
            peer,
            state.rate_limits.trust_forwarded_for(),
        );
        state.rate_limits.check_auth_ip(ip)?;
        Ok(AuthRateLimit)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn allows_up_to_the_limit_then_blocks() {
        let limiter = FixedWindowLimiter::new(2, Duration::from_secs(60));
        let t0 = Instant::now();
        assert_eq!(limiter.check_at("ip", t0), Decision::Allowed);
        assert_eq!(limiter.check_at("ip", t0), Decision::Allowed);
        assert!(matches!(
            limiter.check_at("ip", t0),
            Decision::Limited { .. }
        ));
    }

    #[test]
    fn keys_are_independent() {
        let limiter = FixedWindowLimiter::new(1, Duration::from_secs(60));
        let t0 = Instant::now();
        assert_eq!(limiter.check_at("a", t0), Decision::Allowed);
        assert_eq!(limiter.check_at("b", t0), Decision::Allowed);
    }

    #[test]
    fn a_new_window_restores_the_quota() {
        let limiter = FixedWindowLimiter::new(1, Duration::from_secs(60));
        let t0 = Instant::now();
        assert_eq!(limiter.check_at("ip", t0), Decision::Allowed);
        assert!(matches!(
            limiter.check_at("ip", t0 + Duration::from_secs(59)),
            Decision::Limited { .. }
        ));
        assert_eq!(
            limiter.check_at("ip", t0 + Duration::from_secs(60)),
            Decision::Allowed
        );
    }

    #[test]
    fn retry_after_counts_down_to_the_end_of_the_window() {
        let limiter = FixedWindowLimiter::new(1, Duration::from_secs(60));
        let t0 = Instant::now();
        limiter.check_at("ip", t0);
        assert_eq!(
            limiter.check_at("ip", t0 + Duration::from_secs(45)),
            Decision::Limited {
                retry_after: Duration::from_secs(15)
            }
        );
    }

    #[test]
    fn expired_windows_are_purged_under_pressure() {
        let limiter = FixedWindowLimiter::new(5, Duration::from_secs(1));
        let t0 = Instant::now();
        for i in 0..PURGE_THRESHOLD {
            limiter.check_at(&format!("ip-{i}"), t0);
        }
        assert_eq!(limiter.tracked_keys(), PURGE_THRESHOLD);
        limiter.check_at("fresh", t0 + Duration::from_secs(2));
        assert_eq!(limiter.tracked_keys(), 1);
    }

    #[test]
    fn retry_after_is_rounded_up_and_never_zero() {
        let exact = into_result(Decision::Limited {
            retry_after: Duration::from_secs(15),
        });
        assert!(matches!(
            exact,
            Err(AppError::RateLimited {
                retry_after_secs: 15
            })
        ));

        let fractional = into_result(Decision::Limited {
            retry_after: Duration::from_millis(14_200),
        });
        assert!(matches!(
            fractional,
            Err(AppError::RateLimited {
                retry_after_secs: 15
            })
        ));

        let zero = into_result(Decision::Limited {
            retry_after: Duration::ZERO,
        });
        assert!(matches!(
            zero,
            Err(AppError::RateLimited {
                retry_after_secs: 1
            })
        ));
    }

    fn headers(xff: &str) -> HeaderMap {
        let mut map = HeaderMap::new();
        map.insert("x-forwarded-for", HeaderValue::from_str(xff).unwrap());
        map
    }

    #[test]
    fn forwarded_for_is_used_only_when_trusted() {
        let peer: SocketAddr = "10.0.0.2:443".parse().unwrap();
        let spoofed = headers("203.0.113.9");
        assert_eq!(client_ip(&spoofed, Some(peer), false), Some(peer.ip()));
        assert_eq!(
            client_ip(&spoofed, Some(peer), true),
            "203.0.113.9".parse().ok()
        );
    }

    #[test]
    fn the_rightmost_forwarded_entry_wins() {
        // El cliente puede inventar entradas a la izquierda; la última la pone el proxy.
        let chain = headers("1.1.1.1, 198.51.100.7");
        assert_eq!(client_ip(&chain, None, true), "198.51.100.7".parse().ok());
    }

    #[test]
    fn garbage_forwarded_for_falls_back_to_the_peer() {
        let peer: SocketAddr = "10.0.0.2:443".parse().unwrap();
        assert_eq!(
            client_ip(&headers("not-an-ip"), Some(peer), true),
            Some(peer.ip())
        );
    }
}

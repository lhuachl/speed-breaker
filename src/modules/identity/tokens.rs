//! Tokens y secretos: JWT de acceso (HS256), refresh tokens opacos, API keys y
//! hash de contraseñas. Nada se guarda en claro: solo hashes SHA-256 o argon2.

use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::shared::errors::AppError;

const REFRESH_PREFIX: &str = "sbr_";
const API_KEY_PREFIX: &str = "sbk_";
const INVITATION_PREFIX: &str = "sbi_";
const VERIFICATION_PREFIX: &str = "sbv_";
/// Longitud fija del identificador público de una API key (hex).
const API_KEY_LOOKUP_LEN: usize = 16;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AccessClaims {
    /// Usuario autenticado.
    pub sub: Uuid,
    /// Sesión de refresh a la que pertenece; se revisa en cada petición.
    pub sid: Uuid,
    pub iat: i64,
    pub exp: i64,
}

pub fn issue_access_token(
    secret: &str,
    user_id: Uuid,
    session_id: Uuid,
    ttl_seconds: i64,
    now: i64,
) -> Result<String, AppError> {
    let claims = AccessClaims {
        sub: user_id,
        sid: session_id,
        iat: now,
        exp: now + ttl_seconds,
    };
    let key = EncodingKey::from_secret(secret.as_bytes()).map_err(AppError::internal)?;
    encode(&Header::new(Algorithm::HS256), &claims, &key).map_err(AppError::internal)
}

/// Verifica firma y expiración. Cualquier fallo es `Unauthenticated`, sin detalles.
pub fn verify_access_token(secret: &str, token: &str) -> Result<AccessClaims, AppError> {
    let key = DecodingKey::from_secret(secret.as_bytes()).map_err(AppError::internal)?;
    let validation = Validation::new(Algorithm::HS256);
    decode::<AccessClaims>(token, &key, &validation)
        .map(|data| data.claims)
        .map_err(|_| AppError::Unauthenticated)
}

/// Refresh token opaco: prefijo legible más 32 bytes aleatorios en base64url.
pub fn new_refresh_token() -> String {
    format!("{REFRESH_PREFIX}{}", random_b64::<32>())
}

pub fn new_invitation_token() -> String {
    format!("{INVITATION_PREFIX}{}", random_b64::<32>())
}

/// Token de verificación de email: prefijo legible más 32 bytes aleatorios.
pub fn new_verification_token() -> String {
    format!("{VERIFICATION_PREFIX}{}", random_b64::<32>())
}

/// SHA-256 en base64url. Los tokens tienen alta entropía, así que un hash rápido basta.
pub fn hash_token(token: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(token.as_bytes()))
}

pub struct NewApiKey {
    /// Token completo que se entrega una sola vez al cliente.
    pub token: String,
    /// Identificador público, usado para localizar la clave.
    pub lookup_prefix: String,
    pub secret_hash: String,
}

/// Formato: `sbk_<16 hex>_<secreto base64url>`.
pub fn new_api_key() -> NewApiKey {
    let mut lookup = [0u8; API_KEY_LOOKUP_LEN / 2];
    fill_random(&mut lookup);
    let lookup_prefix: String = lookup.iter().map(|b| format!("{b:02x}")).collect();
    let secret = random_b64::<32>();
    NewApiKey {
        token: format!("{API_KEY_PREFIX}{lookup_prefix}_{secret}"),
        lookup_prefix,
        secret_hash: hash_token(&secret),
    }
}

/// Separa un token de API key en (`lookup_prefix`, `secreto`). `None` si el formato no encaja.
pub fn parse_api_key(token: &str) -> Option<(String, String)> {
    let rest = token.strip_prefix(API_KEY_PREFIX)?;
    let (lookup, secret) = rest.split_at_checked(API_KEY_LOOKUP_LEN)?;
    let secret = secret.strip_prefix('_')?;
    let hex_ok = lookup.chars().all(|c| c.is_ascii_hexdigit());
    (hex_ok && !secret.is_empty()).then(|| (lookup.to_owned(), secret.to_owned()))
}

pub fn hash_password(password: &str) -> Result<String, AppError> {
    // argon2 genera el salt con el RNG del sistema y lo incrusta en el hash PHC.
    Argon2::default()
        .hash_password(password.as_bytes())
        .map(|hash| hash.to_string())
        .map_err(AppError::internal)
}

pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    PasswordHash::new(stored_hash)
        .map(|parsed| {
            Argon2::default()
                .verify_password(password.as_bytes(), &parsed)
                .is_ok()
        })
        .unwrap_or(false)
}

/// Rellena con el RNG del sistema. Un fallo del RNG del sistema es irrecuperable.
fn fill_random(buf: &mut [u8]) {
    getrandom::fill(buf).expect("system RNG failure");
}

fn random_b64<const N: usize>() -> String {
    let mut bytes = [0u8; N];
    fill_random(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn access_token_roundtrips_and_expires() {
        let user = Uuid::now_v7();
        let session = Uuid::now_v7();
        let now = chrono::Utc::now().timestamp();

        let token = issue_access_token(SECRET, user, session, 900, now).unwrap();
        let claims = verify_access_token(SECRET, &token).unwrap();
        assert_eq!((claims.sub, claims.sid), (user, session));

        let expired = issue_access_token(SECRET, user, session, 60, now - 3600).unwrap();
        assert!(matches!(
            verify_access_token(SECRET, &expired),
            Err(AppError::Unauthenticated)
        ));
    }

    #[test]
    fn access_token_with_wrong_secret_is_rejected() {
        let token = issue_access_token(
            SECRET,
            Uuid::now_v7(),
            Uuid::now_v7(),
            900,
            chrono::Utc::now().timestamp(),
        )
        .unwrap();
        assert!(verify_access_token("another-secret-that-is-long-enough!!", &token).is_err());
    }

    #[test]
    fn refresh_tokens_are_unique_and_hash_deterministically() {
        let a = new_refresh_token();
        let b = new_refresh_token();
        assert_ne!(a, b);
        assert!(a.starts_with("sbr_"));
        assert_eq!(hash_token(&a), hash_token(&a));
        assert_ne!(hash_token(&a), a);
    }

    #[test]
    fn api_key_roundtrips_through_parse() {
        let key = new_api_key();
        let (prefix, secret) = parse_api_key(&key.token).expect("well-formed key");
        assert_eq!(prefix, key.lookup_prefix);
        assert_eq!(hash_token(&secret), key.secret_hash);
    }

    #[test]
    fn malformed_api_keys_are_not_parsed() {
        for bad in [
            "sbk_",
            "sbk_zz",
            "sbk_0123456789abcdef",
            "sbk_0123456789abcdefXsecret",
            "sbr_abc",
        ] {
            assert!(parse_api_key(bad).is_none(), "{bad} should not parse");
        }
    }

    #[test]
    fn password_hash_verifies_only_the_right_password() {
        let hash = hash_password("correct horse battery").unwrap();
        assert!(verify_password("correct horse battery", &hash));
        assert!(!verify_password("wrong horse battery", &hash));
        assert!(!verify_password("anything", "not-a-phc-string"));
    }
}

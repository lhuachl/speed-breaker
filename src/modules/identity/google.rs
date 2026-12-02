//! Protocolo OpenID Connect con Google: authorization code + PKCE + nonce.
//! Solo gestiona el protocolo; la decisión de vinculación vive en `application`.

use std::time::Duration as StdDuration;

use chrono::{Duration, Utc};
use openidconnect::{
    AuthorizationCode, ClientId, ClientSecret, CsrfToken, IssuerUrl, Nonce, PkceCodeChallenge,
    PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
    core::{CoreAuthenticationFlow, CoreClient, CoreProviderMetadata},
    reqwest,
};
use sqlx::PgPool;
use tokio::sync::OnceCell;

use crate::config::GoogleConfig;
use crate::modules::identity::application::GoogleIdentity;
use crate::modules::identity::repository as repo;
use crate::shared::errors::AppError;

const GOOGLE_ISSUER: &str = "https://accounts.google.com";
/// Un intento de login debe completarse en este plazo.
const STATE_TTL_MINUTES: i64 = 10;

pub struct GoogleOauth {
    config: GoogleConfig,
    http: reqwest::Client,
    /// Metadatos del proveedor, descubiertos una sola vez. El cliente OIDC se
    /// construye por llamada: su typestate no encaja en un `OnceCell` genérico.
    metadata: OnceCell<CoreProviderMetadata>,
}

fn unavailable() -> AppError {
    AppError::Unavailable {
        dependency: "google_oauth",
    }
}

impl GoogleOauth {
    pub fn new(config: GoogleConfig) -> Result<Self, AppError> {
        // Sin redirecciones automáticas: el cliente OIDC las sigue de forma explícita.
        let http = reqwest::ClientBuilder::new()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(StdDuration::from_secs(10))
            .build()
            .map_err(AppError::internal)?;
        Ok(Self {
            config,
            http,
            metadata: OnceCell::new(),
        })
    }

    /// Descubrimiento perezoso: si Google no responde al arrancar, el servicio sigue
    /// operativo y solo fallan las rutas de Google.
    async fn metadata(&self) -> Result<CoreProviderMetadata, AppError> {
        self.metadata
            .get_or_try_init(|| async {
                let issuer =
                    IssuerUrl::new(GOOGLE_ISSUER.to_owned()).map_err(AppError::internal)?;
                CoreProviderMetadata::discover_async(issuer, &self.http)
                    .await
                    .map_err(|err| {
                        tracing::warn!(error = %err, "google discovery failed");
                        unavailable()
                    })
            })
            .await
            .cloned()
    }

    fn redirect(&self) -> Result<RedirectUrl, AppError> {
        RedirectUrl::new(self.config.redirect_uri.clone()).map_err(AppError::internal)
    }

    /// Guarda state, nonce y verificador PKCE y devuelve la URL de autorización.
    pub async fn start(&self, db: &PgPool) -> Result<String, AppError> {
        let metadata = self.metadata().await?;
        let client = CoreClient::from_provider_metadata(
            metadata,
            ClientId::new(self.config.client_id.clone()),
            Some(ClientSecret::new(self.config.client_secret.clone())),
        )
        .set_redirect_uri(self.redirect()?);
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (url, csrf, nonce) = client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                CsrfToken::new_random,
                Nonce::new_random,
            )
            .add_scope(Scope::new("openid".to_owned()))
            .add_scope(Scope::new("email".to_owned()))
            .add_scope(Scope::new("profile".to_owned()))
            .set_pkce_challenge(challenge)
            .url();

        repo::insert_oauth_state(
            db,
            csrf.secret(),
            nonce.secret(),
            verifier.secret(),
            Utc::now() + Duration::minutes(STATE_TTL_MINUTES),
        )
        .await?;
        Ok(url.to_string())
    }

    /// Consume el state (de un solo uso), canjea el código y verifica el id token.
    pub async fn finish(
        &self,
        db: &PgPool,
        code: &str,
        state: &str,
    ) -> Result<GoogleIdentity, AppError> {
        let stored = repo::take_oauth_state(db, state)
            .await?
            .ok_or(AppError::Unauthenticated)?;

        let metadata = self.metadata().await?;
        let client = CoreClient::from_provider_metadata(
            metadata,
            ClientId::new(self.config.client_id.clone()),
            Some(ClientSecret::new(self.config.client_secret.clone())),
        )
        .set_redirect_uri(self.redirect()?);
        let token_response = client
            .exchange_code(AuthorizationCode::new(code.to_owned()))
            .map_err(|_| unavailable())?
            .set_pkce_verifier(PkceCodeVerifier::new(stored.pkce_verifier))
            .request_async(&self.http)
            .await
            .map_err(|err| {
                tracing::warn!(error = %err, "google token exchange failed");
                AppError::Unauthenticated
            })?;

        let id_token = token_response.id_token().ok_or(AppError::Unauthenticated)?;
        let verifier = client.id_token_verifier();
        let claims = id_token
            .claims(&verifier, &Nonce::new(stored.nonce))
            .map_err(|_| AppError::Unauthenticated)?;

        Ok(GoogleIdentity {
            subject: claims.subject().as_str().to_owned(),
            email: claims
                .email()
                .map(|e| e.as_str().to_owned())
                .ok_or(AppError::Unauthenticated)?,
            email_verified: claims.email_verified().unwrap_or(false),
            name: claims
                .name()
                .and_then(|n| n.get(None))
                .map(|n| n.as_str().to_owned()),
        })
    }
}

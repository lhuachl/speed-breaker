//! Utilidades compartidas por las pruebas de integración: un cliente HTTP sobre
//! el router real y atajos para registrar usuarios y preparar workspaces.
#![allow(dead_code)]

use axum::{
    Router,
    body::Body,
    http::{HeaderMap, Method, Request, StatusCode, header::AUTHORIZATION},
    response::Response,
};
use chrono::Utc;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use speed_breaker::{
    api::{routes::build_router, state::AppState},
    config::{AuthConfig, RateLimitConfig},
    infrastructure::jobs::{Outcome, Worker},
    infrastructure::mail::{Mailer, OutgoingEmail},
    integration::link_targets,
    modules::identity::jobs as identity_jobs,
};
use sqlx::PgPool;
use tower::ServiceExt;

pub const PASSWORD: &str = "correct horse battery staple";

pub fn test_auth() -> AuthConfig {
    AuthConfig {
        jwt_secret: "0123456789abcdef0123456789abcdef".to_owned(),
        access_ttl_seconds: 900,
        refresh_ttl_seconds: 1_209_600,
        google: None,
    }
}

/// Router real con los límites por defecto y el registro completo de entidades
/// enlazables (como en producción). Cada llamada crea un estado nuevo, así que
/// los contadores de rate limiting no se comparten entre clientes.
pub fn app(db: PgPool) -> Router {
    app_with_limits(db, RateLimitConfig::default())
}

/// Router real con límites propios, para probar el rate limiting.
/// Base de los enlaces de los correos de prueba.
pub const TEST_BASE_URL: &str = "http://speed-breaker.test";

pub fn app_with_limits(db: PgPool, limits: RateLimitConfig) -> Router {
    // Con correo habilitado: los correos de las peticiones HTTP no se envían aquí,
    // sino cuando la prueba procesa la cola con `deliver_invitation_emails`.
    build_router(
        AppState::new(db, test_auth(), &limits)
            .with_mailer(Mailer::memory().0)
            .with_link_targets(link_targets()),
    )
}

/// Router sin correo configurado.
pub fn app_without_mail(db: PgPool) -> Router {
    build_router(
        AppState::new(db, test_auth(), &RateLimitConfig::default())
            .with_link_targets(link_targets()),
    )
}

/// Procesa los correos pendientes (invitaciones y registro) y devuelve los enviados.
pub async fn deliver_emails(db: &PgPool) -> Vec<OutgoingEmail> {
    let (mailer, outbox) = Mailer::memory();
    let base = || TEST_BASE_URL.to_owned();
    let worker = Worker::new(db.clone())
        .register(
            identity_jobs::SEND_INVITATION,
            identity_jobs::send_invitation_handler(mailer.clone(), base()),
        )
        .register(
            identity_jobs::SEND_VERIFICATION,
            identity_jobs::send_verification_handler(mailer.clone(), base()),
        )
        .register(
            identity_jobs::RESEND_VERIFICATION,
            identity_jobs::resend_verification_handler(mailer.clone(), base()),
        )
        .register(
            identity_jobs::SEND_REGISTRATION_NOTICE,
            identity_jobs::send_registration_notice_handler(mailer, base()),
        );
    while worker.run_once(Utc::now()).await.expect("job queue") != Outcome::Idle {}
    outbox.sent()
}

/// Token contenido en el enlace de un correo (invitación o verificación).
pub fn token_from(email: &OutgoingEmail) -> String {
    let start = email.text_body.find("token=").expect("link with token") + "token=".len();
    email.text_body[start..]
        .split(|c: char| c.is_whitespace() || c == '&')
        .next()
        .expect("token value")
        .to_owned()
}

async fn last_token(db: &PgPool, recipient: &str, path: &str) -> String {
    let recipient = recipient.trim().to_lowercase();
    let emails = deliver_emails(db).await;
    let email = emails
        .iter()
        .rev()
        .find(|e| e.to == recipient && e.text_body.contains(path))
        .unwrap_or_else(|| panic!("no email with {path} for {recipient}"));
    token_from(email)
}

/// Entrega los correos pendientes y devuelve el token de la última invitación a `recipient`.
pub async fn invitation_token_for(db: &PgPool, recipient: &str) -> String {
    last_token(db, recipient, "/invitations/accept?").await
}

/// Entrega los correos pendientes y devuelve el token del último enlace de
/// verificación enviado a `recipient`.
pub async fn verification_token_for(db: &PgPool, recipient: &str) -> String {
    last_token(db, recipient, "/verificar?").await
}

pub struct Client {
    app: Router,
    bearer: Option<String>,
}

impl Client {
    pub fn new(db: &PgPool) -> Self {
        Self {
            app: app(db.clone()),
            bearer: None,
        }
    }

    /// Cliente sobre un router ya construido: varias peticiones comparten estado.
    pub fn from_app(app: Router, token: Option<&str>) -> Self {
        Self {
            app,
            bearer: token.map(str::to_owned),
        }
    }

    pub fn with_token(db: &PgPool, token: &str) -> Self {
        Self {
            app: app(db.clone()),
            bearer: Some(token.to_owned()),
        }
    }

    pub async fn send(
        &self,
        method: Method,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let (status, _, value) = self.send_full(method, uri, body, &[]).await;
        (status, value)
    }

    /// Petición con cabeceras extra; devuelve también las cabeceras de la respuesta.
    pub async fn send_full(
        &self,
        method: Method,
        uri: &str,
        body: Option<Value>,
        headers: &[(&str, &str)],
    ) -> (StatusCode, HeaderMap, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        if let Some(token) = &self.bearer {
            builder = builder.header(AUTHORIZATION, format!("Bearer {token}"));
        }
        let request = match body {
            Some(json_body) => builder
                .header("content-type", "application/json")
                .body(Body::from(json_body.to_string())),
            None => builder.body(Body::empty()),
        }
        .expect("request");

        let response: Response = self.app.clone().oneshot(request).await.expect("service");
        let status = response.status();
        let response_headers = response.headers().clone();
        let bytes = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        let value = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or(Value::Null)
        };
        (status, response_headers, value)
    }

    pub async fn get(&self, uri: &str) -> (StatusCode, Value) {
        self.send(Method::GET, uri, None).await
    }

    pub async fn post(&self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.send(Method::POST, uri, Some(body)).await
    }

    pub async fn patch(&self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.send(Method::PATCH, uri, Some(body)).await
    }

    pub async fn delete(&self, uri: &str) -> (StatusCode, Value) {
        self.send(Method::DELETE, uri, None).await
    }
}

pub struct Session {
    pub access: String,
    pub refresh: String,
    pub user_id: String,
}

/// Sesión contenida en un `AuthOutcome`.
pub fn session_from(body: &Value) -> Session {
    Session {
        access: body["tokens"]["access_token"].as_str().unwrap().to_owned(),
        refresh: body["tokens"]["refresh_token"].as_str().unwrap().to_owned(),
        user_id: body["user"]["id"].as_str().unwrap().to_owned(),
    }
}

/// Registra una cuenta como lo haría una persona: pide el registro, abre el
/// enlace que llega por correo y se queda con la sesión que devuelve.
pub async fn register_with(db: &PgPool, request: Value) -> Session {
    let (status, body) = Client::new(db)
        .post("/api/v1/auth/register", request.clone())
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "register failed: {body}");

    let email = request["email"].as_str().expect("email");
    let token = verification_token_for(db, email).await;
    let (status, body) = Client::new(db)
        .post("/api/v1/auth/verify-email", json!({ "token": token }))
        .await;
    assert_eq!(status, StatusCode::OK, "verification failed: {body}");
    session_from(&body)
}

pub async fn register(db: &PgPool, email: &str) -> Session {
    register_with(
        db,
        json!({ "email": email, "password": PASSWORD, "display_name": "Test" }),
    )
    .await
}

pub async fn personal_workspace_id(db: &PgPool, session: &Session) -> String {
    let (status, body) = Client::with_token(db, &session.access)
        .get("/api/v1/workspaces")
        .await;
    assert_eq!(status, StatusCode::OK);
    body["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["kind"] == "personal")
        .expect("personal workspace")["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

pub async fn create_shared(db: &PgPool, owner: &Session, name: &str) -> String {
    let (status, body) = Client::with_token(db, &owner.access)
        .post("/api/v1/workspaces", json!({ "name": name }))
        .await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "create workspace failed: {body}"
    );
    body["id"].as_str().unwrap().to_owned()
}

/// Invita a `invitee_email` con `role` y lo hace aceptar con su sesión.
pub async fn invite_and_accept(
    db: &PgPool,
    owner: &Session,
    workspace_id: &str,
    invitee: &Session,
    invitee_email: &str,
    role: &str,
) {
    let (status, body) = Client::with_token(db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{workspace_id}/invitations"),
            json!({ "email": invitee_email, "role": role }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "invite failed: {body}");
    let token = invitation_token_for(db, invitee_email).await;

    let (status, body) = Client::with_token(db, &invitee.access)
        .post("/api/v1/invitations/accept", json!({ "token": token }))
        .await;
    assert_eq!(status, StatusCode::OK, "accept failed: {body}");
}

/// Alias de [`deliver_emails`] que usan las pruebas de invitaciones.
pub async fn deliver_invitation_emails(db: &PgPool) -> Vec<OutgoingEmail> {
    deliver_emails(db).await
}

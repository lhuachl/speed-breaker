//! Criterios de hecho de la Fase 2 contra PostgreSQL real. Cada test recibe su
//! propia base de datos con las migraciones aplicadas (`#[sqlx::test]`).
//!
//! Cubre: aislamiento entre workspaces, roles (viewer no escribe, nadie escala
//! por encima de su rol), rotación de refresh con detección de reuso, revocación
//! de sesiones y de API keys, invitaciones solo para el email invitado y la
//! regla de un único workspace personal.

use std::sync::Arc;

use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode, header::AUTHORIZATION},
    response::Response,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use speed_breaker::{
    api::{routes::build_router, state::AppState},
    config::AuthConfig,
};
use sqlx::PgPool;
use tower::ServiceExt;

const PASSWORD: &str = "correct horse battery staple";

fn app(db: PgPool) -> Router {
    build_router(AppState {
        db,
        auth: Arc::new(AuthConfig {
            jwt_secret: "0123456789abcdef0123456789abcdef".to_owned(),
            access_ttl_seconds: 900,
            refresh_ttl_seconds: 1_209_600,
            google: None,
        }),
        google: None,
    })
}

struct Client {
    app: Router,
    bearer: Option<String>,
}

impl Client {
    fn new(db: &PgPool) -> Self {
        Self {
            app: app(db.clone()),
            bearer: None,
        }
    }

    fn with_token(db: &PgPool, token: &str) -> Self {
        Self {
            app: app(db.clone()),
            bearer: Some(token.to_owned()),
        }
    }

    async fn send(&self, method: Method, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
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
        (status, value)
    }

    async fn get(&self, uri: &str) -> (StatusCode, Value) {
        self.send(Method::GET, uri, None).await
    }

    async fn post(&self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.send(Method::POST, uri, Some(body)).await
    }

    async fn patch(&self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.send(Method::PATCH, uri, Some(body)).await
    }

    async fn delete(&self, uri: &str) -> (StatusCode, Value) {
        self.send(Method::DELETE, uri, None).await
    }
}

struct Session {
    access: String,
    refresh: String,
    user_id: String,
}

async fn register(db: &PgPool, email: &str) -> Session {
    let (status, body) = Client::new(db)
        .post(
            "/api/v1/auth/register",
            json!({ "email": email, "password": PASSWORD, "display_name": "Test" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "register failed: {body}");
    Session {
        access: body["tokens"]["access_token"].as_str().unwrap().to_owned(),
        refresh: body["tokens"]["refresh_token"].as_str().unwrap().to_owned(),
        user_id: body["user"]["id"].as_str().unwrap().to_owned(),
    }
}

async fn personal_workspace_id(db: &PgPool, session: &Session) -> String {
    let (status, body) = Client::with_token(db, &session.access)
        .get("/api/v1/workspaces")
        .await;
    assert_eq!(status, StatusCode::OK);
    body.as_array()
        .unwrap()
        .iter()
        .find(|w| w["kind"] == "personal")
        .expect("personal workspace")["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn create_shared(db: &PgPool, owner: &Session, name: &str) -> String {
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
async fn invite_and_accept(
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
    let token = body["token"].as_str().unwrap().to_owned();

    let (status, body) = Client::with_token(db, &invitee.access)
        .post("/api/v1/invitations/accept", json!({ "token": token }))
        .await;
    assert_eq!(status, StatusCode::OK, "accept failed: {body}");
}

// ------------------------------------------------------------- cuentas

#[sqlx::test]
async fn register_creates_exactly_one_personal_workspace(db: PgPool) {
    let alice = register(&db, "alice@example.com").await;
    let (status, body) = Client::with_token(&db, &alice.access)
        .get("/api/v1/workspaces")
        .await;

    assert_eq!(status, StatusCode::OK);
    let personal: Vec<_> = body
        .as_array()
        .unwrap()
        .iter()
        .filter(|w| w["kind"] == "personal")
        .collect();
    assert_eq!(personal.len(), 1);
    assert_eq!(personal[0]["role"], "owner");
}

#[sqlx::test]
async fn duplicate_email_is_a_conflict(db: PgPool) {
    register(&db, "dup@example.com").await;
    let (status, body) = Client::new(&db)
        .post(
            "/api/v1/auth/register",
            json!({ "email": "DUP@example.com", "password": PASSWORD, "display_name": "Other" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "CONFLICT");
}

#[sqlx::test]
async fn login_rejects_wrong_password_and_unknown_email_the_same_way(db: PgPool) {
    register(&db, "carol@example.com").await;
    let client = Client::new(&db);

    let (wrong_status, wrong) = client
        .post(
            "/api/v1/auth/login",
            json!({ "email": "carol@example.com", "password": "nope-nope-nope" }),
        )
        .await;
    let (unknown_status, unknown) = client
        .post(
            "/api/v1/auth/login",
            json!({ "email": "nobody@example.com", "password": "nope-nope-nope" }),
        )
        .await;

    assert_eq!(wrong_status, StatusCode::UNAUTHORIZED);
    assert_eq!(unknown_status, StatusCode::UNAUTHORIZED);
    assert_eq!(wrong["error"]["code"], unknown["error"]["code"]);
}

#[sqlx::test]
async fn login_succeeds_with_the_right_password(db: PgPool) {
    register(&db, "dave@example.com").await;
    let (status, body) = Client::new(&db)
        .post(
            "/api/v1/auth/login",
            json!({ "email": "dave@example.com", "password": PASSWORD }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["tokens"]["access_token"].is_string());
}

#[sqlx::test]
async fn invalid_json_uses_the_error_envelope(db: PgPool) {
    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header("content-type", "application/json")
        .body(Body::from("{not json"))
        .unwrap();
    let response = app(db).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
}

// ------------------------------------------------------------- sesiones

#[sqlx::test]
async fn refresh_rotates_and_reuse_revokes_the_whole_family(db: PgPool) {
    let alice = register(&db, "refresh@example.com").await;
    let client = Client::new(&db);

    // Primera rotación: el token nuevo funciona.
    let (status, rotated) = client
        .post(
            "/api/v1/auth/refresh",
            json!({ "refresh_token": alice.refresh }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let new_refresh = rotated["refresh_token"].as_str().unwrap().to_owned();

    // Reutilizar el token viejo es señal de robo: 401 y se revoca la familia.
    let (reuse_status, _) = client
        .post(
            "/api/v1/auth/refresh",
            json!({ "refresh_token": alice.refresh }),
        )
        .await;
    assert_eq!(reuse_status, StatusCode::UNAUTHORIZED);

    // El token más reciente también queda invalidado por la misma familia.
    let (after_status, _) = client
        .post(
            "/api/v1/auth/refresh",
            json!({ "refresh_token": new_refresh }),
        )
        .await;
    assert_eq!(after_status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn logout_invalidates_access_tokens_of_that_session(db: PgPool) {
    let alice = register(&db, "logout@example.com").await;
    let me = Client::with_token(&db, &alice.access);
    assert_eq!(me.get("/api/v1/users/me").await.0, StatusCode::OK);

    let (status, _) = Client::new(&db)
        .post(
            "/api/v1/auth/logout",
            json!({ "refresh_token": alice.refresh }),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (after, body) = me.get("/api/v1/users/me").await;
    assert_eq!(after, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "UNAUTHENTICATED");
}

#[sqlx::test]
async fn protected_routes_require_a_token(db: PgPool) {
    let (status, body) = Client::new(&db).get("/api/v1/users/me").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "UNAUTHENTICATED");
}

// ----------------------------------------------------------- aislamiento

#[sqlx::test]
async fn a_user_cannot_read_or_touch_another_workspace(db: PgPool) {
    let alice = register(&db, "iso-alice@example.com").await;
    let bob = register(&db, "iso-bob@example.com").await;
    let bob_ws = personal_workspace_id(&db, &bob).await;
    let mallory = Client::with_token(&db, &alice.access);
    let base = format!("/api/v1/workspaces/{bob_ws}");

    assert_eq!(mallory.get(&base).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        mallory.patch(&base, json!({ "name": "hacked" })).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory.get(&format!("{base}/members")).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory.get(&format!("{base}/api-keys")).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory
            .post(
                &format!("{base}/invitations"),
                json!({ "email": "x@example.com", "role": "viewer" }),
            )
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    // Y el dueño sigue viendo su propio workspace intacto.
    let (status, body) = Client::with_token(&db, &bob.access).get(&base).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["name"], "Personal");
}

#[sqlx::test]
async fn an_api_key_from_one_workspace_is_forbidden_on_another(db: PgPool) {
    let alice = register(&db, "key-iso@example.com").await;
    let alice_ws = personal_workspace_id(&db, &alice).await;
    let other_ws = create_shared(&db, &alice, "Other").await;

    let (_, created) = Client::with_token(&db, &alice.access)
        .post(
            &format!("/api/v1/workspaces/{alice_ws}/api-keys"),
            json!({ "name": "ci", "role": "admin" }),
        )
        .await;
    let key = created["token"].as_str().unwrap().to_owned();

    let keyed = Client::with_token(&db, &key);
    assert_eq!(
        keyed.get(&format!("/api/v1/workspaces/{alice_ws}")).await.0,
        StatusCode::OK
    );
    assert_eq!(
        keyed.get(&format!("/api/v1/workspaces/{other_ws}")).await.0,
        StatusCode::FORBIDDEN
    );
}

// ------------------------------------------------------------------ roles

#[sqlx::test]
async fn a_viewer_can_read_but_never_write(db: PgPool) {
    let owner = register(&db, "owner-role@example.com").await;
    let viewer = register(&db, "viewer-role@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &viewer,
        "viewer-role@example.com",
        "viewer",
    )
    .await;

    let v = Client::with_token(&db, &viewer.access);
    let base = format!("/api/v1/workspaces/{ws}");

    assert_eq!(v.get(&base).await.0, StatusCode::OK);
    assert_eq!(v.get(&format!("{base}/members")).await.0, StatusCode::OK);
    assert_eq!(
        v.patch(&base, json!({ "name": "renamed" })).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        v.post(
            &format!("{base}/invitations"),
            json!({ "email": "z@example.com", "role": "viewer" }),
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        v.post(
            &format!("{base}/api-keys"),
            json!({ "name": "k", "role": "viewer" })
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
}

#[sqlx::test]
async fn nobody_can_grant_a_role_above_their_own(db: PgPool) {
    let owner = register(&db, "esc-owner@example.com").await;
    let editor = register(&db, "esc-editor@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &editor,
        "esc-editor@example.com",
        "editor",
    )
    .await;

    // Un editor no puede invitar a un admin.
    let (status, _) = Client::with_token(&db, &editor.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "someone@example.com", "role": "admin" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Nadie puede asignar owner: no es un rol invitable.
    let (status, body) = Client::with_token(&db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "boss@example.com", "role": "owner" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
}

#[sqlx::test]
async fn an_admin_cannot_change_or_remove_an_owner(db: PgPool) {
    let owner = register(&db, "own-owner@example.com").await;
    let admin = register(&db, "own-admin@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(&db, &owner, &ws, &admin, "own-admin@example.com", "admin").await;

    let a = Client::with_token(&db, &admin.access);
    let owner_path = format!("/api/v1/workspaces/{ws}/members/{}", owner.user_id);
    assert_eq!(
        a.patch(&owner_path, json!({ "role": "viewer" })).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(a.delete(&owner_path).await.0, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn invitation_is_accepted_only_by_the_invited_email(db: PgPool) {
    let owner = register(&db, "inv-owner@example.com").await;
    let stranger = register(&db, "stranger@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;

    let (_, created) = Client::with_token(&db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "intended@example.com", "role": "editor" }),
        )
        .await;
    let token = created["token"].as_str().unwrap().to_owned();

    let (status, _) = Client::with_token(&db, &stranger.access)
        .post("/api/v1/invitations/accept", json!({ "token": token }))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn an_accepted_invitation_cannot_be_reused(db: PgPool) {
    let owner = register(&db, "reuse-owner@example.com").await;
    let guest = register(&db, "reuse-guest@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;

    let (_, created) = Client::with_token(&db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "reuse-guest@example.com", "role": "viewer" }),
        )
        .await;
    let token = created["token"].as_str().unwrap().to_owned();
    let g = Client::with_token(&db, &guest.access);

    assert_eq!(
        g.post("/api/v1/invitations/accept", json!({ "token": token }))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        g.post("/api/v1/invitations/accept", json!({ "token": token }))
            .await
            .0,
        StatusCode::CONFLICT
    );
}

// --------------------------------------------------------------- API keys

#[sqlx::test]
async fn an_api_key_acts_within_its_role_and_stops_working_when_revoked(db: PgPool) {
    let owner = register(&db, "key-owner@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    let base = format!("/api/v1/workspaces/{ws}");
    let owner_client = Client::with_token(&db, &owner.access);

    let (status, created) = owner_client
        .post(
            &format!("{base}/api-keys"),
            json!({ "name": "bot", "role": "editor" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = created["token"].as_str().unwrap().to_owned();
    let key_id = created["key"]["id"].as_str().unwrap().to_owned();
    let bot = Client::with_token(&db, &token);

    // Lectura sí; escritura de workspace no (el rol es editor).
    assert_eq!(bot.get(&base).await.0, StatusCode::OK);
    assert_eq!(
        bot.patch(&base, json!({ "name": "nope" })).await.0,
        StatusCode::FORBIDDEN
    );

    // Una API key nunca crea ni revoca otras claves ni invita.
    assert_eq!(
        bot.post(
            &format!("{base}/api-keys"),
            json!({ "name": "child", "role": "viewer" })
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );

    // Revocada, deja de funcionar en la siguiente petición.
    assert_eq!(
        owner_client
            .delete(&format!("{base}/api-keys/{key_id}"))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(bot.get(&base).await.0, StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn an_api_key_cannot_exceed_its_creator_role(db: PgPool) {
    let owner = register(&db, "cap-owner@example.com").await;
    let editor = register(&db, "cap-editor@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &editor,
        "cap-editor@example.com",
        "editor",
    )
    .await;

    let (status, _) = Client::with_token(&db, &editor.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/api-keys"),
            json!({ "name": "too-big", "role": "admin" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

// ------------------------------------------------------------- miembros

#[sqlx::test]
async fn removing_a_member_removes_their_access(db: PgPool) {
    let owner = register(&db, "rm-owner@example.com").await;
    let member = register(&db, "rm-member@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(&db, &owner, &ws, &member, "rm-member@example.com", "editor").await;

    let base = format!("/api/v1/workspaces/{ws}");
    assert_eq!(
        Client::with_token(&db, &member.access).get(&base).await.0,
        StatusCode::OK
    );

    let (status, _) = Client::with_token(&db, &owner.access)
        .delete(&format!("{base}/members/{}", member.user_id))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(
        Client::with_token(&db, &member.access).get(&base).await.0,
        StatusCode::NOT_FOUND
    );
}

#[sqlx::test]
async fn google_routes_are_unavailable_when_not_configured(db: PgPool) {
    let (status, body) = Client::new(&db).get("/api/v1/auth/google/start").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["details"]["dependency"], "google_oauth");
}

#[sqlx::test]
async fn an_overlong_api_key_name_is_a_validation_error_not_a_server_error(db: PgPool) {
    let owner = register(&db, "long-name@example.com").await;
    let ws = personal_workspace_id(&db, &owner).await;
    let (status, body) = Client::with_token(&db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/api-keys"),
            json!({ "name": "k".repeat(81), "role": "viewer" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
}

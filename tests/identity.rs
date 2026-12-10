//! Criterios de hecho de la Fase 2 contra PostgreSQL real. Cada test recibe su
//! propia base de datos con las migraciones aplicadas (`#[sqlx::test]`).
//!
//! Cubre: aislamiento entre workspaces, roles (viewer no escribe, nadie escala
//! por encima de su rol), rotación de refresh con detección de reuso, revocación
//! de sesiones y de API keys, invitaciones solo para el email invitado y la
//! regla de un único workspace personal.

mod common;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode},
};
use common::*;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;

// ------------------------------------------------------------- cuentas

#[sqlx::test]
async fn register_creates_exactly_one_personal_workspace(db: PgPool) {
    let alice = register(&db, "alice@example.com").await;
    let (status, body) = Client::with_token(&db, &alice.access)
        .get("/api/v1/workspaces")
        .await;

    assert_eq!(status, StatusCode::OK);
    assert!(body["next_cursor"].is_null());
    let personal: Vec<_> = body["data"]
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

    let (status, _) = Client::with_token(&db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "intended@example.com", "role": "editor" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = invitation_token_for(&db, "intended@example.com").await;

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

    let (status, _) = Client::with_token(&db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "reuse-guest@example.com", "role": "viewer" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = invitation_token_for(&db, "reuse-guest@example.com").await;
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
async fn a_member_can_leave_but_an_owner_cannot_and_nobody_else_is_removed_without_admin(
    db: PgPool,
) {
    let owner = register(&db, "leave-owner@example.com").await;
    let viewer = register(&db, "leave-viewer@example.com").await;
    let editor = register(&db, "leave-editor@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &viewer,
        "leave-viewer@example.com",
        "viewer",
    )
    .await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &editor,
        "leave-editor@example.com",
        "editor",
    )
    .await;
    let base = format!("/api/v1/workspaces/{ws}");

    // Un editor no quita a otro miembro: eso sigue exigiendo admin.
    let (status, _) = Client::with_token(&db, &editor.access)
        .delete(&format!("{base}/members/{}", viewer.user_id))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Un viewer sale por su cuenta y pierde el acceso.
    let v = Client::with_token(&db, &viewer.access);
    let (status, _) = v
        .delete(&format!("{base}/members/{}", viewer.user_id))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(v.get(&base).await.0, StatusCode::NOT_FOUND);

    // El owner no puede salir: el workspace se quedaría sin dueño.
    let (status, _) = Client::with_token(&db, &owner.access)
        .delete(&format!("{base}/members/{}", owner.user_id))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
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

// -------------------------------------------------------------- preferencias

fn preferences_url(ws: &str) -> String {
    format!("/api/v1/workspaces/{ws}/me/preferences")
}

fn preferences(capacity: Value, dismissed: bool, steps: Value) -> Value {
    json!({
        "daily_capacity_hours": capacity,
        "onboarding": { "dismissed": dismissed, "completed_steps": steps }
    })
}

#[sqlx::test]
async fn preferences_are_saved_per_member_and_per_workspace(db: PgPool) {
    let owner = register(&db, "prefs-owner@example.com").await;
    let viewer = register(&db, "prefs-viewer@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &viewer,
        "prefs-viewer@example.com",
        "viewer",
    )
    .await;
    let owner_client = Client::with_token(&db, &owner.access);
    let viewer_client = Client::with_token(&db, &viewer.access);
    let url = preferences_url(&ws);
    let empty = preferences(Value::Null, false, json!([]));

    assert_eq!(
        owner_client.get(&url).await,
        (StatusCode::OK, empty.clone())
    );

    // Un viewer guarda las suyas: son datos propios, no del workspace.
    let (status, saved) = viewer_client
        .send(
            Method::PUT,
            &url,
            Some(preferences(
                json!(6),
                true,
                json!(["account", "timezone", "account"]),
            )),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    // Sin repetidos y en el orden de la guía.
    let expected = preferences(json!(6), true, json!(["timezone", "account"]));
    assert_eq!(saved, expected);
    assert_eq!(viewer_client.get(&url).await.1, expected);
    assert_eq!(owner_client.get(&url).await.1, empty);

    let personal = personal_workspace_id(&db, &viewer).await;
    assert_eq!(
        viewer_client.get(&preferences_url(&personal)).await.1,
        empty
    );

    // PUT reemplaza: `null` vuelve a «sin elegir».
    let (status, replaced) = viewer_client
        .send(Method::PUT, &url, Some(empty.clone()))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replaced, empty);

    // Al salir del workspace se borran sus preferencias.
    viewer_client.send(Method::PUT, &url, Some(expected)).await;
    let (status, _) = viewer_client
        .delete(&format!(
            "/api/v1/workspaces/{ws}/members/{}",
            viewer.user_id
        ))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM workspace_member_preferences")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(left, 0);
}

#[sqlx::test]
async fn preferences_are_validated_and_private(db: PgPool) {
    let alice = register(&db, "prefs-alice@example.com").await;
    let mallory = register(&db, "prefs-mallory@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let url = preferences_url(&ws);

    for hours in [1, 16] {
        let body = preferences(json!(hours), false, json!([]));
        let (status, _) = client.send(Method::PUT, &url, Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{hours}");
    }
    for bad in [
        preferences(json!(0), false, json!([])),
        preferences(json!(17), false, json!([])),
        preferences(json!(-1), false, json!([])),
        preferences(json!(7.5), false, json!([])),
        preferences(json!(8), false, json!(["dance"])),
        json!({ "onboarding": { "dismissed": true, "completed_steps": [] } }),
        json!({ "daily_capacity_hours": 8 }),
        json!({ "daily_capacity_hours": 8, "theme": "dark",
                "onboarding": { "dismissed": true, "completed_steps": [] } }),
    ] {
        let (status, body) = client.send(Method::PUT, &url, Some(bad.clone())).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}: {body}");
        assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
    }

    let intruder = Client::with_token(&db, &mallory.access);
    assert_eq!(intruder.get(&url).await.0, StatusCode::NOT_FOUND);
    let body = preferences(json!(3), false, json!([]));
    assert_eq!(
        intruder.send(Method::PUT, &url, Some(body.clone())).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(Client::new(&db).get(&url).await.0, StatusCode::UNAUTHORIZED);

    // Una API key no es una persona: no tiene preferencias.
    let (_, created) = client
        .post(
            &format!("/api/v1/workspaces/{ws}/api-keys"),
            json!({ "name": "ci", "role": "admin" }),
        )
        .await;
    let keyed = Client::with_token(&db, created["token"].as_str().unwrap());
    assert_eq!(keyed.get(&url).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        keyed.send(Method::PUT, &url, Some(body)).await.0,
        StatusCode::FORBIDDEN
    );
}

// ------------------------------------------------------- divisas de trabajo

#[sqlx::test]
async fn admins_set_the_working_currencies_of_their_workspace(db: PgPool) {
    let owner = register(&db, "wc-owner@example.com").await;
    let editor = register(&db, "wc-editor@example.com").await;
    let outsider = register(&db, "wc-outsider@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    invite_and_accept(&db, &owner, &ws, &editor, "wc-editor@example.com", "editor").await;
    let client = Client::with_token(&db, &owner.access);
    let url = format!("/api/v1/workspaces/{ws}");

    let (_, body) = client.get(&url).await;
    assert_eq!(body["working_currencies"], json!([]));

    // Una divisa propia de este workspace sirve; la de otro, no.
    let own = json!({ "code": "HOURS", "name": "Horas", "kind": "time", "scale": 2 });
    let (status, _) = client.post(&format!("{url}/finance/currencies"), own).await;
    assert_eq!(status, StatusCode::CREATED);
    let foreign_ws = personal_workspace_id(&db, &outsider).await;
    let (status, _) = Client::with_token(&db, &outsider.access)
        .post(
            &format!("/api/v1/workspaces/{foreign_ws}/finance/currencies"),
            json!({ "code": "VALES", "name": "Vales", "kind": "custom", "scale": 0 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, body) = client
        .patch(
            &url,
            json!({ "working_currencies": ["BOB", "USD", "HOURS", "BOB"] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["working_currencies"], json!(["BOB", "USD", "HOURS"]));

    // Otro cambio no las toca, y todos los miembros las ven (detalle y listado).
    let (status, body) = client.patch(&url, json!({ "name": "Taller" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["working_currencies"], json!(["BOB", "USD", "HOURS"]));
    let member = Client::with_token(&db, &editor.access);
    assert_eq!(
        member.get(&url).await.1["working_currencies"],
        json!(["BOB", "USD", "HOURS"])
    );
    let (_, list) = member.get("/api/v1/workspaces").await;
    let shared = list["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["id"] == json!(ws))
        .expect("shared workspace");
    assert_eq!(shared["working_currencies"], json!(["BOB", "USD", "HOURS"]));

    for bad in [
        json!(["VALES"]),
        json!(["ZZZ"]),
        json!(["usd"]),
        json!([""]),
        json!(["USD", "NOPE"]),
        json!("USD"),
    ] {
        let (status, body) = client
            .patch(&url, json!({ "working_currencies": bad }))
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}: {body}");
    }
    let many: Vec<String> = (0..21).map(|n| format!("C{n:02}")).collect();
    let (status, _) = client
        .patch(&url, json!({ "working_currencies": many }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let change = json!({ "working_currencies": ["EUR"] });
    assert_eq!(
        member.patch(&url, change.clone()).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        Client::with_token(&db, &outsider.access)
            .patch(&url, change)
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    // La lista vacía las quita.
    let (status, body) = client
        .patch(&url, json!({ "working_currencies": [] }))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["working_currencies"], json!([]));
}

// --------------------------------------------------- traspaso de propiedad

async fn role_of(db: &PgPool, session: &Session, ws: &str) -> Value {
    Client::with_token(db, &session.access)
        .get(&format!("/api/v1/workspaces/{ws}"))
        .await
        .1["role"]
        .clone()
}

#[sqlx::test]
async fn the_owner_transfers_a_shared_workspace_and_can_then_leave(db: PgPool) {
    let owner = register(&db, "tr-owner@example.com").await;
    let heir = register(&db, "tr-heir@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    invite_and_accept(&db, &owner, &ws, &heir, "tr-heir@example.com", "viewer").await;
    let client = Client::with_token(&db, &owner.access);
    let url = format!("/api/v1/workspaces/{ws}/transfer-ownership");
    let leave = format!("/api/v1/workspaces/{ws}/members/{}", owner.user_id);
    assert_eq!(client.delete(&leave).await.0, StatusCode::FORBIDDEN);

    let (status, body) = client.post(&url, json!({ "user_id": heir.user_id })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["role"], "admin");
    assert_eq!(role_of(&db, &owner, &ws).await, "admin");
    assert_eq!(role_of(&db, &heir, &ws).await, "owner");

    // El antiguo owner ya no puede traspasar ni tocar al nuevo.
    assert_eq!(
        client
            .post(&url, json!({ "user_id": heir.user_id }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let heir_member = format!("/api/v1/workspaces/{ws}/members/{}", heir.user_id);
    assert_eq!(
        client
            .patch(&heir_member, json!({ "role": "viewer" }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(client.delete(&heir_member).await.0, StatusCode::FORBIDDEN);
    // Y ahora sí puede salir.
    assert_eq!(client.delete(&leave).await.0, StatusCode::NO_CONTENT);
    assert_eq!(role_of(&db, &heir, &ws).await, "owner");
}

#[sqlx::test]
async fn ownership_transfer_is_restricted(db: PgPool) {
    let owner = register(&db, "tr-rules-owner@example.com").await;
    let admin = register(&db, "tr-rules-admin@example.com").await;
    let outsider = register(&db, "tr-rules-out@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &admin,
        "tr-rules-admin@example.com",
        "admin",
    )
    .await;
    let client = Client::with_token(&db, &owner.access);
    let url = format!("/api/v1/workspaces/{ws}/transfer-ownership");
    let to = |session: &Session| json!({ "user_id": session.user_id });

    assert_eq!(
        Client::with_token(&db, &admin.access)
            .post(&url, to(&admin))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        Client::with_token(&db, &outsider.access)
            .post(&url, to(&outsider))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        Client::new(&db).post(&url, to(&admin)).await.0,
        StatusCode::UNAUTHORIZED
    );
    for bad in [
        to(&outsider),
        to(&owner),
        json!({ "user_id": "nope" }),
        json!({}),
    ] {
        let (status, body) = client.post(&url, bad.clone()).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}: {body}");
    }

    let (_, created) = client
        .post(
            &format!("/api/v1/workspaces/{ws}/api-keys"),
            json!({ "name": "ci", "role": "admin" }),
        )
        .await;
    let keyed = Client::with_token(&db, created["token"].as_str().unwrap());
    assert_eq!(keyed.post(&url, to(&admin)).await.0, StatusCode::FORBIDDEN);

    let personal = personal_workspace_id(&db, &owner).await;
    let (status, body) = client
        .post(
            &format!("/api/v1/workspaces/{personal}/transfer-ownership"),
            to(&admin),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(role_of(&db, &owner, &ws).await, "owner");
    assert_eq!(role_of(&db, &admin, &ws).await, "admin");
}

#[sqlx::test]
async fn concurrent_transfers_leave_exactly_one_owner(db: PgPool) {
    let owner = register(&db, "tr-race-owner@example.com").await;
    let first = register(&db, "tr-race-a@example.com").await;
    let second = register(&db, "tr-race-b@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    invite_and_accept(&db, &owner, &ws, &first, "tr-race-a@example.com", "editor").await;
    invite_and_accept(&db, &owner, &ws, &second, "tr-race-b@example.com", "editor").await;
    let url = format!("/api/v1/workspaces/{ws}/transfer-ownership");
    let a = Client::with_token(&db, &owner.access);
    let b = Client::with_token(&db, &owner.access);

    let (one, two) = tokio::join!(
        a.post(&url, json!({ "user_id": first.user_id })),
        b.post(&url, json!({ "user_id": second.user_id })),
    );
    let ok = [one.0, two.0]
        .into_iter()
        .filter(|status| *status == StatusCode::OK)
        .count();
    assert_eq!(ok, 1, "{one:?} {two:?}");
    let owners: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM workspace_members
          WHERE workspace_id = $1::uuid AND role = 'owner'",
    )
    .bind(&ws)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(owners, 1);
}

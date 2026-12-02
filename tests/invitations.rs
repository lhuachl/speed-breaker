//! Envío de invitaciones por correo a través de la cola de jobs.
//!
//! Garantías probadas:
//! - el token viaja solo por correo: no aparece en la respuesta ni en la cola;
//! - sin correo configurado, crear invitaciones responde 503;
//! - un SMTP caído se reintenta y el reintento envía un token válido;
//! - una invitación revocada no se envía;
//! - cada envío invalida el token anterior.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::*;
use serde_json::json;
use speed_breaker::infrastructure::jobs::{Outcome, Worker};
use speed_breaker::infrastructure::mail::Mailer;
use speed_breaker::modules::identity::{application, jobs as identity_jobs};
use sqlx::PgPool;
use uuid::Uuid;

async fn invite(db: &PgPool, owner: &Session, ws: &str, email: &str) -> serde_json::Value {
    let (status, body) = Client::with_token(db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": email, "role": "editor" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body
}

async fn accept(db: &PgPool, who: &Session, token: &str) -> StatusCode {
    Client::with_token(db, &who.access)
        .post("/api/v1/invitations/accept", json!({ "token": token }))
        .await
        .0
}

#[sqlx::test]
async fn the_invitation_token_travels_only_by_email(db: PgPool) {
    let owner = register(&db, "mail-owner@example.com").await;
    let guest = register(&db, "mail-guest@example.com").await;
    let ws = create_shared(&db, &owner, "Casa").await;

    let body = invite(&db, &owner, &ws, "mail-guest@example.com").await;
    assert!(
        body.get("token").is_none(),
        "the API must not return the token: {body}"
    );
    assert_eq!(body["status"], "pending");

    let queued: Vec<String> = sqlx::query_scalar("SELECT payload::text FROM jobs WHERE kind = $1")
        .bind(identity_jobs::SEND_INVITATION)
        .fetch_all(&db)
        .await
        .unwrap();
    assert_eq!(queued.len(), 1);
    assert!(
        !queued[0].contains("sbi_"),
        "the queue must not hold the token: {}",
        queued[0]
    );

    let emails = deliver_invitation_emails(&db).await;
    assert_eq!(emails.len(), 1);
    let email = &emails[0];
    assert_eq!(email.to, "mail-guest@example.com");
    assert!(email.subject.contains("Casa"));
    assert!(
        email
            .text_body
            .contains(&format!("{TEST_BASE_URL}/invitations/accept?token=sbi_"))
    );

    assert_eq!(
        accept(&db, &guest, &token_from(email)).await,
        StatusCode::OK
    );
}

#[sqlx::test]
async fn inviting_without_mail_configured_is_unavailable(db: PgPool) {
    let owner = register(&db, "nomail@example.com").await;
    let ws = personal_workspace_id(&db, &owner).await;
    let client = Client::from_app(app_without_mail(db.clone()), Some(&owner.access));

    let (status, body) = client
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "someone@example.com", "role": "viewer" }),
        )
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["details"]["dependency"], "mail");

    let created: i64 = sqlx::query_scalar("SELECT count(*) FROM workspace_invitations")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(created, 0);
}

#[sqlx::test]
async fn an_smtp_outage_is_retried_and_the_retry_sends_a_working_token(db: PgPool) {
    let owner = register(&db, "retry-owner@example.com").await;
    let guest = register(&db, "retry-guest@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    invite(&db, &owner, &ws, "retry-guest@example.com").await;

    let (mailer, outbox) = Mailer::memory();
    let worker = Worker::new(db.clone()).register(
        identity_jobs::SEND_INVITATION,
        identity_jobs::send_invitation_handler(mailer, TEST_BASE_URL.to_owned()),
    );

    outbox.set_failing(true);
    let now = Utc::now();
    assert!(matches!(
        worker.run_once(now).await.unwrap(),
        Outcome::Failed(_)
    ));
    assert!(outbox.sent().is_empty());
    let (status, last_error): (String, Option<String>) =
        sqlx::query_as("SELECT status, last_error FROM jobs WHERE kind = $1")
            .bind(identity_jobs::SEND_INVITATION)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status, "pending");
    assert!(last_error.unwrap().contains("SMTP"));

    outbox.set_failing(false);
    assert!(matches!(
        worker.run_once(now + Duration::hours(1)).await.unwrap(),
        Outcome::Succeeded(_)
    ));
    let sent = outbox.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(
        accept(&db, &guest, &token_from(&sent[0])).await,
        StatusCode::OK
    );
}

#[sqlx::test]
async fn a_revoked_invitation_is_not_emailed(db: PgPool) {
    let owner = register(&db, "revoke-owner@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    let body = invite(&db, &owner, &ws, "never@example.com").await;
    let id = body["id"].as_str().unwrap();

    let (status, _) = Client::with_token(&db, &owner.access)
        .delete(&format!("/api/v1/workspaces/{ws}/invitations/{id}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    assert!(deliver_invitation_emails(&db).await.is_empty());
}

#[sqlx::test]
async fn each_email_invalidates_the_previous_token(db: PgPool) {
    let owner = register(&db, "rotate-owner@example.com").await;
    let guest = register(&db, "rotate-guest@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    let body = invite(&db, &owner, &ws, "rotate-guest@example.com").await;
    let id = Uuid::parse_str(body["id"].as_str().unwrap()).unwrap();

    let first = token_from(&deliver_invitation_emails(&db).await[0]);
    // Un reenvío genera un token nuevo; el primero deja de valer.
    let resent = application::prepare_invitation_email(&db, id, TEST_BASE_URL, Utc::now())
        .await
        .unwrap()
        .expect("still pending");
    let second = token_from(&resent);
    assert_ne!(first, second);

    assert_eq!(accept(&db, &guest, &first).await, StatusCode::NOT_FOUND);
    assert_eq!(accept(&db, &guest, &second).await, StatusCode::OK);
}

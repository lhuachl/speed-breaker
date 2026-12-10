//! Registro sin enumeración de cuentas y verificación de email (ADR 0015),
//! contra PostgreSQL real.
//!
//! Cubre: la misma respuesta exista o no el email, enlaces de un solo uso que
//! caducan y solo se guardan como hash, el login antes de confirmar, el reenvío,
//! el aviso al dueño de una cuenta, la contraseña ligada a cada enlace, la
//! vinculación con Google y la migración de las cuentas que ya existían.

mod common;

use axum::http::{Method, StatusCode};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{Duration, Utc};
use common::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use speed_breaker::{
    config::RateLimitConfig,
    infrastructure::mail::OutgoingEmail,
    modules::identity::application::{self as identity, GoogleIdentity},
};
use sqlx::PgPool;

const OTHER_PASSWORD: &str = "another horse battery staple";

fn registration(email: &str, password: &str) -> Value {
    json!({ "email": email, "password": password, "display_name": "Test" })
}

async fn request_registration(db: &PgPool, email: &str, password: &str) -> (StatusCode, Value) {
    Client::new(db)
        .post("/api/v1/auth/register", registration(email, password))
        .await
}

async fn verify(db: &PgPool, token: &str) -> (StatusCode, Value) {
    Client::new(db)
        .post("/api/v1/auth/verify-email", json!({ "token": token }))
        .await
}

async fn login(db: &PgPool, email: &str, password: &str) -> (StatusCode, Value) {
    Client::new(db)
        .post(
            "/api/v1/auth/login",
            json!({ "email": email, "password": password }),
        )
        .await
}

async fn resend(db: &PgPool, email: &str) -> (StatusCode, Value) {
    Client::new(db)
        .post(
            "/api/v1/auth/resend-verification",
            json!({ "email": email }),
        )
        .await
}

async fn count(db: &PgPool, table: &str) -> i64 {
    // Nombres de tabla fijos de estas pruebas.
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
        .fetch_one(db)
        .await
        .unwrap()
}

fn sent_to<'a>(emails: &'a [OutgoingEmail], to: &str) -> Vec<&'a OutgoingEmail> {
    emails.iter().filter(|email| email.to == to).collect()
}

#[sqlx::test]
async fn register_answers_the_same_for_new_pending_and_existing_emails(db: PgPool) {
    register(&db, "taken@example.com").await;
    let client = Client::new(&db);

    let mut answers = Vec::new();
    for email in [
        "fresh@example.com",
        "fresh@example.com", // ya pendiente de confirmar
        "TAKEN@example.com", // verificada
    ] {
        let (status, headers, body) = client
            .send_full(
                Method::POST,
                "/api/v1/auth/register",
                Some(registration(email, PASSWORD)),
                &[],
            )
            .await;
        let mut names: Vec<String> = headers.keys().map(ToString::to_string).collect();
        names.sort();
        answers.push((status, names, body));
    }

    assert_eq!(answers[0].0, StatusCode::ACCEPTED);
    assert_eq!(answers[0].2, json!({ "status": "verification_sent" }));
    assert_eq!(answers[0], answers[1]);
    assert_eq!(answers[0], answers[2]);
}

#[sqlx::test]
async fn an_existing_account_is_told_by_email_and_nothing_changes(db: PgPool) {
    register(&db, "owner@example.com").await;
    deliver_emails(&db).await;

    let (status, _) = request_registration(&db, "owner@example.com", OTHER_PASSWORD).await;
    assert_eq!(status, StatusCode::ACCEPTED);

    let emails = deliver_emails(&db).await;
    let notices = sent_to(&emails, "owner@example.com");
    assert_eq!(notices.len(), 1);
    assert!(notices[0].subject.contains("Intentaron crear una cuenta"));
    assert!(notices[0].text_body.contains("/entrar"));
    assert!(!notices[0].text_body.contains("token="));

    assert_eq!(count(&db, "users").await, 1);
    assert_eq!(count(&db, "workspaces").await, 1);
    assert_eq!(count(&db, "email_verifications").await, 0);
    assert_eq!(
        login(&db, "owner@example.com", PASSWORD).await.0,
        StatusCode::OK
    );
    assert_eq!(
        login(&db, "owner@example.com", OTHER_PASSWORD).await.0,
        StatusCode::UNAUTHORIZED
    );
}

#[sqlx::test]
async fn verification_signs_in_and_the_token_works_only_once(db: PgPool) {
    let (status, _) = request_registration(&db, "once@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let token = verification_token_for(&db, "once@example.com").await;

    let (status, body) = verify(&db, &token).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["user"]["email"], "once@example.com");
    let session = session_from(&body);
    let (status, me) = Client::with_token(&db, &session.access)
        .get("/api/v1/users/me")
        .await;
    assert_eq!(status, StatusCode::OK, "{me}");
    let (status, _) = Client::new(&db)
        .post(
            "/api/v1/auth/refresh",
            json!({ "refresh_token": session.refresh }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (again, error) = verify(&db, &token).await;
    let (unknown, other) = verify(&db, "sbv_never-issued").await;
    assert_eq!(again, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(unknown, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["code"], "VERIFICATION_TOKEN_INVALID");
    assert_eq!(error["error"]["message"], other["error"]["message"]);
    assert_eq!(count(&db, "email_verifications").await, 0);
}

#[sqlx::test]
async fn an_expired_verification_token_is_rejected_and_purged(db: PgPool) {
    request_registration(&db, "late@example.com", PASSWORD).await;
    let token = verification_token_for(&db, "late@example.com").await;
    sqlx::query("UPDATE email_verifications SET expires_at = now() - interval '1 second'")
        .execute(&db)
        .await
        .unwrap();

    let (status, body) = verify(&db, &token).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["error"]["code"], "VERIFICATION_TOKEN_INVALID");

    let report = identity::purge_expired(&db, Utc::now()).await.unwrap();
    assert_eq!(report.email_verifications, 1);
    assert_eq!(count(&db, "email_verifications").await, 0);
}

#[sqlx::test]
async fn the_purge_keeps_verification_tokens_that_are_still_valid(db: PgPool) {
    request_registration(&db, "soon@example.com", PASSWORD).await;

    let report = identity::purge_expired(&db, Utc::now() + Duration::hours(23))
        .await
        .unwrap();
    assert_eq!(report.email_verifications, 0);
    let report = identity::purge_expired(&db, Utc::now() + Duration::hours(25))
        .await
        .unwrap();
    assert_eq!(report.email_verifications, 1);
}

#[sqlx::test]
async fn login_before_verification_says_so_only_with_the_right_password(db: PgPool) {
    request_registration(&db, "pending@example.com", PASSWORD).await;

    let (status, body) = login(&db, "pending@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["code"], "EMAIL_NOT_VERIFIED");
    assert!(body.get("tokens").is_none());

    let (status, wrong) = login(&db, "pending@example.com", OTHER_PASSWORD).await;
    let (unknown_status, unknown) = login(&db, "nobody@example.com", OTHER_PASSWORD).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(unknown_status, StatusCode::UNAUTHORIZED);
    assert_eq!(wrong["error"]["code"], unknown["error"]["code"]);
    assert_eq!(wrong["error"]["message"], unknown["error"]["message"]);
    assert_eq!(count(&db, "sessions").await, 0);
}

#[sqlx::test]
async fn resending_answers_the_same_and_only_mails_pending_accounts(db: PgPool) {
    register(&db, "done@example.com").await;
    request_registration(&db, "waiting@example.com", PASSWORD).await;
    deliver_emails(&db).await;

    let mut answers = Vec::new();
    for email in [
        "waiting@example.com",
        "done@example.com",
        "nobody@example.com",
    ] {
        answers.push(resend(&db, email).await);
    }
    assert_eq!(answers[0].0, StatusCode::ACCEPTED);
    assert_eq!(answers[0].1, json!({ "status": "verification_sent" }));
    assert_eq!(answers[0], answers[1]);
    assert_eq!(answers[0], answers[2]);

    let emails = deliver_emails(&db).await;
    assert_eq!(emails.len(), 1, "{emails:?}");
    assert_eq!(emails[0].to, "waiting@example.com");
    let (status, body) = verify(&db, &token_from(&emails[0])).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        login(&db, "waiting@example.com", PASSWORD).await.0,
        StatusCode::OK
    );
}

#[sqlx::test]
async fn registering_a_pending_email_again_creates_nothing_new(db: PgPool) {
    request_registration(&db, "twice@example.com", PASSWORD).await;
    let first = verification_token_for(&db, "twice@example.com").await;
    request_registration(&db, "twice@example.com", PASSWORD).await;
    let second = verification_token_for(&db, "twice@example.com").await;

    assert_ne!(first, second);
    assert_eq!(count(&db, "users").await, 1);
    assert_eq!(count(&db, "workspaces").await, 1);
    // El primer enlace sigue valiendo hasta que se confirme la cuenta.
    assert_eq!(verify(&db, &first).await.0, StatusCode::OK);
    assert_eq!(
        verify(&db, &second).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

/// Pre-secuestro de cuentas: quien registra el email de otro no consigue que su
/// contraseña quede activa cuando el dueño confirma desde su propio registro.
#[sqlx::test]
async fn each_verification_link_activates_the_password_of_its_own_registration(db: PgPool) {
    for (email, owner_registers_first) in
        [("squatted@example.com", false), ("raced@example.com", true)]
    {
        let (first, second) = if owner_registers_first {
            (PASSWORD, OTHER_PASSWORD) // dueño, después un tercero
        } else {
            (OTHER_PASSWORD, PASSWORD) // un tercero, después el dueño
        };
        request_registration(&db, email, first).await;
        let first_link = verification_token_for(&db, email).await;
        request_registration(&db, email, second).await;
        let second_link = verification_token_for(&db, email).await;

        let owner_link = if owner_registers_first {
            first_link
        } else {
            second_link
        };
        assert_eq!(verify(&db, &owner_link).await.0, StatusCode::OK);
        assert_eq!(login(&db, email, PASSWORD).await.0, StatusCode::OK);
        assert_eq!(
            login(&db, email, OTHER_PASSWORD).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
}

#[sqlx::test]
async fn verification_tokens_are_stored_hashed_and_never_queued(db: PgPool) {
    request_registration(&db, "hashed@example.com", PASSWORD).await;
    let queued: String = sqlx::query_scalar("SELECT string_agg(payload::text, ' ') FROM jobs")
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(!queued.contains("sbv_"), "{queued}");

    let token = verification_token_for(&db, "hashed@example.com").await;
    assert!(token.starts_with("sbv_"));
    let stored: String = sqlx::query_scalar("SELECT token_hash FROM email_verifications")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(stored, URL_SAFE_NO_PAD.encode(Sha256::digest(&token)));

    let leaks: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM jobs j WHERE strpos(j::text, $1) > 0)
              + (SELECT count(*) FROM email_verifications v WHERE strpos(v::text, $1) > 0)
              + (SELECT count(*) FROM users u WHERE strpos(u::text, $1) > 0)",
    )
    .bind(&token)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(leaks, 0);
}

#[sqlx::test]
async fn the_next_path_travels_in_the_link_and_survives_a_resend(db: PgPool) {
    let mut request = registration("next@example.com", PASSWORD);
    request["next"] = json!("/invitacion?token=sbi_a&x=1");
    let (status, body) = Client::new(&db)
        .post("/api/v1/auth/register", request)
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");

    let expected = "&next=%2Finvitacion%3Ftoken%3Dsbi_a%26x%3D1";
    let first = deliver_emails(&db).await;
    assert!(
        first[0]
            .text_body
            .contains(&format!("{TEST_BASE_URL}/verificar?token=sbv_"))
    );
    assert!(
        first[0].text_body.contains(expected),
        "{}",
        first[0].text_body
    );

    resend(&db, "next@example.com").await;
    let again = deliver_emails(&db).await;
    assert!(
        again[0].text_body.contains(expected),
        "{}",
        again[0].text_body
    );
}

#[sqlx::test]
async fn an_invalid_next_path_is_rejected_before_anything_is_created(db: PgPool) {
    for next in [
        "https://evil.example",
        "//evil.example",
        "/\\evil.example",
        "/bff/auth/logout",
    ] {
        let mut request = registration("open@example.com", PASSWORD);
        request["next"] = json!(next);
        let (status, body) = Client::new(&db)
            .post("/api/v1/auth/register", request)
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{next}: {body}");
        assert!(body["error"]["details"]["fields"]["next"].is_string());
    }
    assert_eq!(count(&db, "users").await, 0);
}

#[sqlx::test]
async fn an_invitee_registers_verifies_and_accepts_the_invitation(db: PgPool) {
    let owner = register(&db, "host@example.com").await;
    let ws = create_shared(&db, &owner, "Casa").await;
    let (status, body) = Client::with_token(&db, &owner.access)
        .post(
            &format!("/api/v1/workspaces/{ws}/invitations"),
            json!({ "email": "guest@example.com", "role": "editor" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let invitation = invitation_token_for(&db, "guest@example.com").await;

    let mut request = registration("guest@example.com", PASSWORD);
    request["next"] = json!(format!("/invitacion?token={invitation}"));
    let guest = register_with(&db, request).await;

    let (status, body) = Client::with_token(&db, &guest.access)
        .post("/api/v1/invitations/accept", json!({ "token": invitation }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["role"], "editor");
}

#[sqlx::test]
async fn concurrent_verifications_of_one_account_sign_in_once(db: PgPool) {
    request_registration(&db, "twin@example.com", PASSWORD).await;
    let first = verification_token_for(&db, "twin@example.com").await;
    request_registration(&db, "twin@example.com", PASSWORD).await;
    let second = verification_token_for(&db, "twin@example.com").await;

    // Dos veces el mismo enlace y otro de la misma cuenta, a la vez.
    let (a, b, c) = tokio::join!(
        verify(&db, &first),
        verify(&db, &first),
        verify(&db, &second)
    );
    let mut statuses = [a.0, b.0, c.0];
    statuses.sort();
    assert_eq!(
        statuses,
        [
            StatusCode::OK,
            StatusCode::UNPROCESSABLE_ENTITY,
            StatusCode::UNPROCESSABLE_ENTITY
        ]
    );
    assert_eq!(count(&db, "sessions").await, 1);
}

#[sqlx::test]
async fn concurrent_registrations_of_one_email_create_one_account(db: PgPool) {
    let (a, b, c) = tokio::join!(
        request_registration(&db, "crowd@example.com", PASSWORD),
        request_registration(&db, "crowd@example.com", PASSWORD),
        request_registration(&db, "crowd@example.com", PASSWORD),
    );
    for (status, body) in [a, b, c] {
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    }
    assert_eq!(count(&db, "users").await, 1);
    assert_eq!(count(&db, "workspaces").await, 1);
}

#[sqlx::test]
async fn registering_without_mail_is_unavailable_for_any_email(db: PgPool) {
    register(&db, "known@example.com").await;
    let client = Client::from_app(app_without_mail(db.clone()), None);

    for email in ["known@example.com", "unknown@example.com"] {
        let (status, body) = client
            .post("/api/v1/auth/register", registration(email, PASSWORD))
            .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
        assert_eq!(body["error"]["details"]["dependency"], "mail");
        let (status, _) = client
            .post(
                "/api/v1/auth/resend-verification",
                json!({ "email": email }),
            )
            .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    }
    assert_eq!(count(&db, "users").await, 1);
}

#[sqlx::test]
async fn register_and_resend_are_rate_limited_per_email_whether_it_exists_or_not(db: PgPool) {
    register(&db, "limited@example.com").await;
    let limits = RateLimitConfig {
        auth_per_minute: 1000,
        login_attempts_per_email: 2,
        trust_forwarded_for: false,
    };
    let client = Client::from_app(app_with_limits(db.clone(), limits), None);

    for email in ["limited@example.com", "ghost@example.com"] {
        let body = json!({ "email": email });
        for _ in 0..2 {
            let (status, _) = client
                .post("/api/v1/auth/resend-verification", body.clone())
                .await;
            assert_eq!(status, StatusCode::ACCEPTED);
        }
        let (status, _) = client.post("/api/v1/auth/resend-verification", body).await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{email}");
        let (status, _) = client
            .post("/api/v1/auth/register", registration(email, PASSWORD))
            .await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{email}");
    }
}

#[sqlx::test]
async fn verify_and_resend_share_the_auth_ip_limit(db: PgPool) {
    let limits = RateLimitConfig {
        auth_per_minute: 2,
        login_attempts_per_email: 100,
        trust_forwarded_for: false,
    };
    let client = Client::from_app(app_with_limits(db, limits), None);

    let (status, _) = client
        .post("/api/v1/auth/verify-email", json!({ "token": "sbv_x" }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = client
        .post(
            "/api/v1/auth/resend-verification",
            json!({ "email": "a@example.com" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let (status, _) = client
        .post("/api/v1/auth/verify-email", json!({ "token": "sbv_x" }))
        .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
}

#[sqlx::test]
async fn google_takes_over_an_unverified_account_without_its_password(db: PgPool) {
    request_registration(&db, "gmail@example.com", OTHER_PASSWORD).await;
    let squatter_link = verification_token_for(&db, "gmail@example.com").await;

    let outcome = identity::sign_in_with_google(
        &db,
        &test_auth(),
        GoogleIdentity {
            subject: "google-sub-1".to_owned(),
            email: "gmail@example.com".to_owned(),
            email_verified: true,
            name: Some("Dueña Real".to_owned()),
        },
    )
    .await
    .unwrap();

    assert_eq!(outcome.user.display_name, "Dueña Real");
    assert_eq!(
        login(&db, "gmail@example.com", OTHER_PASSWORD).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        verify(&db, &squatter_link).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[sqlx::test]
async fn google_users_are_created_verified(db: PgPool) {
    identity::sign_in_with_google(
        &db,
        &test_auth(),
        GoogleIdentity {
            subject: "google-sub-2".to_owned(),
            email: "new-google@example.com".to_owned(),
            email_verified: true,
            name: None,
        },
    )
    .await
    .unwrap();

    let verified: bool = sqlx::query_scalar("SELECT email_verified_at IS NOT NULL FROM users")
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(verified);
}

#[sqlx::test(migrations = false)]
async fn migration_keeps_existing_accounts_verified_so_their_login_still_works(db: PgPool) {
    const VERIFICATION_MIGRATION: i64 = 20_261_210_000_300;
    let migrator = sqlx::migrate!("./migrations");
    migrator
        .run_to(VERIFICATION_MIGRATION - 1, &db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO users (id, email, display_name, created_at)
         VALUES (gen_random_uuid(), 'old@example.com', 'Old', '2026-11-30T00:00:00Z')",
    )
    .execute(&db)
    .await
    .unwrap();

    migrator.run(&db).await.unwrap();

    let backfilled: bool = sqlx::query_scalar("SELECT email_verified_at = created_at FROM users")
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(backfilled);
}

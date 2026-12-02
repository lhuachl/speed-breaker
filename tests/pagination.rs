//! Contrato de paginación por cursor de las colecciones de la API:
//! `?limit=&cursor=` y respuesta `{ "data": [...], "next_cursor": ... }`.
//!
//! Garantías probadas: recorrer todas las páginas devuelve cada elemento una
//! sola vez y en orden estable, los empates en `created_at` se resuelven por
//! `id`, y un cursor o un `limit` inválidos responden `VALIDATION_FAILED`.

mod common;

use axum::http::StatusCode;
use chrono::Utc;
use common::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

/// Recorre todas las páginas de `base` con el `limit` dado y devuelve
/// (nombres en orden, número de páginas).
async fn collect_names(client: &Client, base: &str, limit: u32) -> (Vec<String>, usize) {
    let mut names = Vec::new();
    let mut pages = 0;
    let mut cursor: Option<String> = None;
    loop {
        let uri = match &cursor {
            Some(c) => format!("{base}?limit={limit}&cursor={c}"),
            None => format!("{base}?limit={limit}"),
        };
        let (status, body) = client.get(&uri).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        pages += 1;
        for item in body["data"].as_array().expect("data array") {
            names.push(item["name"].as_str().unwrap().to_owned());
        }
        match body["next_cursor"].as_str() {
            Some(next) => cursor = Some(next.to_owned()),
            None => break,
        }
        assert!(pages < 50, "pagination did not terminate");
    }
    (names, pages)
}

#[sqlx::test]
async fn api_keys_paginate_without_gaps_or_duplicates(db: PgPool) {
    let owner = register(&db, "pages@example.com").await;
    let ws = personal_workspace_id(&db, &owner).await;
    let client = Client::with_token(&db, &owner.access);
    let base = format!("/api/v1/workspaces/{ws}/api-keys");

    let expected: Vec<String> = (0..5).map(|i| format!("key-{i}")).collect();
    for name in &expected {
        let (status, body) = client
            .post(&base, json!({ "name": name, "role": "viewer" }))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    let (names, pages) = collect_names(&client, &base, 2).await;
    assert_eq!(names, expected);
    assert_eq!(pages, 3, "5 items with limit 2 must take exactly 3 pages");
}

#[sqlx::test]
async fn ties_on_created_at_are_broken_by_id(db: PgPool) {
    let owner = register(&db, "ties@example.com").await;
    let ws = personal_workspace_id(&db, &owner).await;
    let ws_id = Uuid::parse_str(&ws).unwrap();
    let user_id = Uuid::parse_str(&owner.user_id).unwrap();

    // Tres claves con exactamente el mismo created_at: solo el id las ordena.
    let same_instant = Utc::now();
    let mut ids: Vec<Uuid> = (0..3).map(|_| Uuid::now_v7()).collect();
    for (i, id) in ids.iter().enumerate() {
        sqlx::query(
            "INSERT INTO api_keys (id, workspace_id, name, role, lookup_prefix, secret_hash, created_by, created_at)
             VALUES ($1, $2, $3, 'viewer', $4, 'unused', $5, $6)",
        )
        .bind(id)
        .bind(ws_id)
        .bind(format!("tie-{id}"))
        .bind(format!("tie{i:013}"))
        .bind(user_id)
        .bind(same_instant)
        .execute(&db)
        .await
        .unwrap();
    }
    ids.sort();
    let expected: Vec<String> = ids.iter().map(|id| format!("tie-{id}")).collect();

    let client = Client::with_token(&db, &owner.access);
    let (names, pages) =
        collect_names(&client, &format!("/api/v1/workspaces/{ws}/api-keys"), 1).await;
    assert_eq!(names, expected);
    assert_eq!(pages, 3);
}

#[sqlx::test]
async fn members_are_paginated(db: PgPool) {
    let owner = register(&db, "m-owner@example.com").await;
    let member = register(&db, "m-member@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(&db, &owner, &ws, &member, "m-member@example.com", "viewer").await;

    let client = Client::with_token(&db, &owner.access);
    let base = format!("/api/v1/workspaces/{ws}/members");

    let (_, first) = client.get(&format!("{base}?limit=1")).await;
    assert_eq!(first["data"].as_array().unwrap().len(), 1);
    let cursor = first["next_cursor"]
        .as_str()
        .expect("second page exists")
        .to_owned();

    let (_, second) = client.get(&format!("{base}?limit=1&cursor={cursor}")).await;
    assert_eq!(second["data"].as_array().unwrap().len(), 1);
    assert!(second["next_cursor"].is_null());
    assert_ne!(first["data"][0]["user_id"], second["data"][0]["user_id"]);
}

#[sqlx::test]
async fn a_tampered_cursor_is_a_validation_error(db: PgPool) {
    let owner = register(&db, "tamper@example.com").await;
    let ws = personal_workspace_id(&db, &owner).await;
    let (status, body) = Client::with_token(&db, &owner.access)
        .get(&format!(
            "/api/v1/workspaces/{ws}/api-keys?cursor=not-a-real-cursor"
        ))
        .await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
    assert!(body["error"]["details"]["fields"]["cursor"].is_string());
    assert!(
        body["error"]["request_id"]
            .as_str()
            .unwrap()
            .starts_with("req_")
    );
}

#[sqlx::test]
async fn out_of_range_or_non_numeric_limits_are_rejected(db: PgPool) {
    let owner = register(&db, "limits@example.com").await;
    let client = Client::with_token(&db, &owner.access);

    for limit in ["0", "101", "abc", "-1"] {
        let (status, body): (StatusCode, Value) = client
            .get(&format!("/api/v1/workspaces?limit={limit}"))
            .await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "limit={limit}: {body}"
        );
        assert_eq!(body["error"]["code"], "VALIDATION_FAILED", "limit={limit}");
    }

    let (status, body) = client.get("/api/v1/workspaces?limit=100").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

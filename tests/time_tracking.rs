//! Criterios de hecho de Time Tracking (Fase 4) contra PostgreSQL real.
//!
//! Cubre: un único temporizador en marcha por usuario (también con peticiones
//! simultáneas y entre workspaces), aislamiento entre workspaces (incluido
//! referenciar un proyecto ajeno), roles y API keys, visibilidad de entradas
//! (propias salvo admin), validación de intervalos y del par proyecto/tarea,
//! resumen por proyecto y día, y la fachada `hours_by_project`.

mod common;

use axum::http::StatusCode;
use chrono::NaiveDate;
use common::*;
use serde_json::{Value, json};
use speed_breaker::modules::time_tracking::application as time;
use sqlx::PgPool;
use tokio::task::JoinSet;
use uuid::Uuid;

fn base(ws: &str) -> String {
    format!("/api/v1/workspaces/{ws}")
}

fn id(value: &Value) -> String {
    value["id"].as_str().expect("id").to_owned()
}

fn ids(page: &Value) -> Vec<String> {
    page["data"].as_array().unwrap().iter().map(id).collect()
}

async fn create_project(client: &Client, ws: &str, name: &str) -> String {
    let (status, body) = client
        .post(&format!("{}/projects", base(ws)), json!({ "name": name }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    id(&body)
}

async fn create_task(client: &Client, ws: &str, project_id: &str) -> String {
    let (status, body) = client
        .post(
            &format!("{}/projects/{project_id}/tasks", base(ws)),
            json!({ "title": "T" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    id(&body)
}

async fn create_entry(client: &Client, ws: &str, body: Value) -> Value {
    let (status, entry) = client
        .post(&format!("{}/time/entries", base(ws)), body)
        .await;
    assert_eq!(status, StatusCode::CREATED, "create entry failed: {entry}");
    entry
}

// ------------------------------------------------------------ temporizador

#[sqlx::test]
async fn the_timer_starts_reports_and_stops(db: PgPool) {
    let alice = register(&db, "timer@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, "P").await;
    let timer = format!("{}/time/timer", base(&ws));

    let (status, idle) = client.get(&timer).await;
    assert_eq!(status, StatusCode::OK);
    assert!(idle["running"].is_null());

    let (status, started) = client
        .post(
            &format!("{timer}/start"),
            json!({ "project_id": project, "note": "deep work", "billable": true }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{started}");
    assert_eq!(started["running"], true);
    assert!(started["stopped_at"].is_null());
    assert_eq!(started["project_id"], project.as_str());
    assert_eq!(started["user_id"], alice.user_id.as_str());

    let (_, current) = client.get(&timer).await;
    assert_eq!(current["running"]["id"], started["id"]);

    // Un segundo arranque choca con el primero y dice cuál es.
    let (status, conflict) = client.post(&format!("{timer}/start"), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(conflict["error"]["code"], "CONFLICT");
    assert_eq!(
        conflict["error"]["details"]["running_entry_id"],
        started["id"]
    );
    assert_eq!(conflict["error"]["details"]["workspace_id"], ws.as_str());

    let (status, stopped) = client.post(&format!("{timer}/stop"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{stopped}");
    assert_eq!(stopped["running"], false);
    assert!(stopped["stopped_at"].is_string());
    assert!(stopped["duration_seconds"].as_i64().unwrap() >= 0);

    // Ya no hay nada que parar, y se puede volver a arrancar.
    assert_eq!(
        client.post(&format!("{timer}/stop"), json!({})).await.0,
        StatusCode::NOT_FOUND
    );
    let (_, idle) = client.get(&timer).await;
    assert!(idle["running"].is_null());
    assert_eq!(
        client.post(&format!("{timer}/start"), json!({})).await.0,
        StatusCode::CREATED
    );
}

#[sqlx::test]
async fn parallel_starts_leave_exactly_one_running_timer(db: PgPool) {
    let alice = register(&db, "race@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let app = app(db.clone());
    let url = format!("{}/time/timer/start", base(&ws));

    const N: usize = 8;
    let mut requests = JoinSet::new();
    for _ in 0..N {
        let client = Client::from_app(app.clone(), Some(&alice.access));
        let url = url.clone();
        requests.spawn(async move { client.post(&url, json!({})).await });
    }
    let mut created = Vec::new();
    let mut conflicts = 0;
    while let Some(result) = requests.join_next().await {
        let (status, body) = result.expect("request task");
        match status {
            StatusCode::CREATED => created.push(body),
            StatusCode::CONFLICT => conflicts += 1,
            other => panic!("unexpected {other}: {body}"),
        }
    }
    assert_eq!(created.len(), 1, "exactly one start must win");
    assert_eq!(conflicts, N - 1);

    let running: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM time_entries WHERE user_id = $1::uuid AND stopped_at IS NULL",
    )
    .bind(&alice.user_id)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(running, 1);
}

#[sqlx::test]
async fn a_timer_in_one_workspace_blocks_starting_another_elsewhere(db: PgPool) {
    let alice = register(&db, "two-ws@example.com").await;
    let personal = personal_workspace_id(&db, &alice).await;
    let team = create_shared(&db, &alice, "Team").await;
    let client = Client::with_token(&db, &alice.access);

    let (status, running) = client
        .post(&format!("{}/time/timer/start", base(&personal)), json!({}))
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, conflict) = client
        .post(&format!("{}/time/timer/start", base(&team)), json!({}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        conflict["error"]["details"]["running_entry_id"],
        running["id"]
    );
    assert_eq!(
        conflict["error"]["details"]["workspace_id"],
        personal.as_str()
    );

    // En el otro workspace no se ve ni se para: cada workspace solo muestra lo suyo.
    let (_, state) = client.get(&format!("{}/time/timer", base(&team))).await;
    assert!(state["running"].is_null());
    assert_eq!(
        client
            .post(&format!("{}/time/timer/stop", base(&team)), json!({}))
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    // Tras pararlo en su workspace, ya se puede arrancar en el otro.
    client
        .post(&format!("{}/time/timer/stop", base(&personal)), json!({}))
        .await;
    assert_eq!(
        client
            .post(&format!("{}/time/timer/start", base(&team)), json!({}))
            .await
            .0,
        StatusCode::CREATED
    );
}

#[sqlx::test]
async fn timers_need_a_human_editor(db: PgPool) {
    let owner = register(&db, "owner-t@example.com").await;
    let viewer = register(&db, "viewer-t@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    let other_ws = personal_workspace_id(&db, &owner).await;
    invite_and_accept(&db, &owner, &ws, &viewer, "viewer-t@example.com", "viewer").await;
    let owner_client = Client::with_token(&db, &owner.access);

    let (status, created) = owner_client
        .post(
            &format!("{}/api-keys", base(&ws)),
            json!({ "name": "bot", "role": "admin" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let keyed = Client::with_token(&db, created["token"].as_str().unwrap());

    // Una API key no tiene temporizador, ni siquiera con rol admin.
    assert_eq!(
        keyed.get(&format!("{}/time/timer", base(&ws))).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        keyed
            .post(&format!("{}/time/timer/start", base(&ws)), json!({}))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    // Y en otro workspace la key no vale para nada.
    assert_eq!(
        keyed
            .get(&format!("{}/time/entries", base(&other_ws)))
            .await
            .0,
        StatusCode::FORBIDDEN
    );

    // El viewer consulta su temporizador, pero no arranca ni registra tiempo.
    let viewer_client = Client::with_token(&db, &viewer.access);
    assert_eq!(
        viewer_client
            .get(&format!("{}/time/timer", base(&ws)))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        viewer_client
            .post(&format!("{}/time/timer/start", base(&ws)), json!({}))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        viewer_client
            .post(
                &format!("{}/time/entries", base(&ws)),
                json!({ "started_at": "2026-12-01T09:00:00Z", "stopped_at": "2026-12-01T10:00:00Z" }),
            )
            .await
            .0,
        StatusCode::FORBIDDEN
    );
}

// ------------------------------------------------------------- aislamiento

#[sqlx::test]
async fn another_workspace_cannot_see_touch_or_reference_time(db: PgPool) {
    let alice = register(&db, "alice-t@example.com").await;
    let bob = register(&db, "bob-t@example.com").await;
    let alice_ws = personal_workspace_id(&db, &alice).await;
    let bob_ws = personal_workspace_id(&db, &bob).await;
    let alice_client = Client::with_token(&db, &alice.access);
    let bob_client = Client::with_token(&db, &bob.access);

    let bob_project = create_project(&bob_client, &bob_ws, "Bob's").await;
    let bob_task = create_task(&bob_client, &bob_ws, &bob_project).await;
    let bob_entry = create_entry(
        &bob_client,
        &bob_ws,
        json!({
            "project_id": bob_project,
            "started_at": "2026-12-01T09:00:00Z",
            "stopped_at": "2026-12-01T10:00:00Z"
        }),
    )
    .await;
    let entry_id = id(&bob_entry);

    // Con el workspace de Bob en el path: no es miembro, 404.
    for (status, what) in [
        (
            alice_client
                .get(&format!("{}/time/entries", base(&bob_ws)))
                .await
                .0,
            "list",
        ),
        (
            alice_client
                .get(&format!("{}/time/entries/{entry_id}", base(&bob_ws)))
                .await
                .0,
            "get",
        ),
        (
            alice_client
                .get(&format!("{}/time/timer", base(&bob_ws)))
                .await
                .0,
            "timer",
        ),
        (
            alice_client
                .get(&format!(
                    "{}/time/summary?from=2026-12-01&to=2026-12-01",
                    base(&bob_ws)
                ))
                .await
                .0,
            "summary",
        ),
    ] {
        assert_eq!(status, StatusCode::NOT_FOUND, "{what}");
    }

    // Con su propio workspace y el id de la entrada de Bob: tampoco existe.
    let own_entry = format!("{}/time/entries/{entry_id}", base(&alice_ws));
    assert_eq!(alice_client.get(&own_entry).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        alice_client
            .patch(&own_entry, json!({ "note": "x" }))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        alice_client.delete(&own_entry).await.0,
        StatusCode::NOT_FOUND
    );

    // Referenciar el proyecto o la tarea de Bob se trata como un id inexistente.
    let unknown = Uuid::now_v7().to_string();
    for body in [
        json!({ "project_id": bob_project }),
        json!({ "task_id": bob_task }),
        json!({ "project_id": unknown }),
    ] {
        let (status, error) = alice_client
            .post(
                &format!("{}/time/timer/start", base(&alice_ws)),
                body.clone(),
            )
            .await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{body} -> {error}"
        );
        let (status, _) = alice_client
            .post(
                &format!("{}/time/entries", base(&alice_ws)),
                json!({
                    "project_id": body.get("project_id"),
                    "task_id": body.get("task_id"),
                    "started_at": "2026-12-01T09:00:00Z",
                    "stopped_at": "2026-12-01T10:00:00Z"
                }),
            )
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    }
    // La misma respuesta para un id ajeno y uno inexistente: nada se filtra.
    let (_, foreign) = alice_client
        .post(
            &format!("{}/time/timer/start", base(&alice_ws)),
            json!({ "project_id": bob_project }),
        )
        .await;
    let (_, missing) = alice_client
        .post(
            &format!("{}/time/timer/start", base(&alice_ws)),
            json!({ "project_id": unknown }),
        )
        .await;
    assert_eq!(foreign["error"]["details"], missing["error"]["details"]);

    // Ni moviendo una entrada propia a un proyecto de Bob.
    let mine = create_entry(
        &alice_client,
        &alice_ws,
        json!({ "started_at": "2026-12-01T09:00:00Z", "stopped_at": "2026-12-01T10:00:00Z" }),
    )
    .await;
    let (status, _) = alice_client
        .patch(
            &format!("{}/time/entries/{}", base(&alice_ws), id(&mine)),
            json!({ "project_id": bob_project }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // La entrada de Bob sigue intacta.
    let (status, intact) = bob_client
        .get(&format!("{}/time/entries/{entry_id}", base(&bob_ws)))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(intact["project_id"], bob_project.as_str());
}

// ---------------------------------------------------------------- entradas

#[sqlx::test]
async fn manual_entries_validate_interval_and_project_task_pair(db: PgPool) {
    let alice = register(&db, "manual@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let p1 = create_project(&client, &ws, "P1").await;
    let p2 = create_project(&client, &ws, "P2").await;
    let task_in_p2 = create_task(&client, &ws, &p2).await;
    let url = format!("{}/time/entries", base(&ws));

    // stopped_at debe ser posterior a started_at, y es obligatorio.
    for bad in [
        json!({ "started_at": "2026-12-01T10:00:00Z", "stopped_at": "2026-12-01T10:00:00Z" }),
        json!({ "started_at": "2026-12-01T10:00:00Z", "stopped_at": "2026-12-01T09:00:00Z" }),
        json!({ "started_at": "2026-12-01T10:00:00Z" }),
        json!({ "started_at": "2026-12-01T09:00:00Z", "stopped_at": "2026-12-01T10:00:00Z",
                "project_id": p1, "task_id": task_in_p2 }),
    ] {
        let (status, body) = client.post(&url, bad.clone()).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad} -> {body}");
    }

    // Solo la tarea: el proyecto se deduce.
    let entry = create_entry(
        &client,
        &ws,
        json!({
            "task_id": task_in_p2,
            "started_at": "2026-12-01T09:00:00Z",
            "stopped_at": "2026-12-01T10:30:00Z",
            "note": "  review  "
        }),
    )
    .await;
    assert_eq!(entry["project_id"], p2.as_str());
    assert_eq!(entry["task_id"], task_in_p2.as_str());
    assert_eq!(entry["duration_seconds"], 5400);
    assert_eq!(entry["note"], "review");
    assert_eq!(entry["billable"], false);
    let entry_url = format!("{url}/{}", id(&entry));

    // Quitar el proyecto sin quitar la tarea no vale; cambiar de proyecto con
    // una tarea de otro tampoco.
    assert_eq!(
        client
            .patch(&entry_url, json!({ "project_id": null }))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        client
            .patch(&entry_url, json!({ "project_id": p1 }))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let (status, moved) = client
        .patch(
            &entry_url,
            json!({ "project_id": p1, "task_id": null, "billable": true }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["project_id"], p1.as_str());
    assert!(moved["task_id"].is_null());
    assert_eq!(moved["billable"], true);

    // Un PATCH que invierte el intervalo se rechaza.
    assert_eq!(
        client
            .patch(&entry_url, json!({ "started_at": "2026-12-01T11:00:00Z" }))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    assert_eq!(client.delete(&entry_url).await.0, StatusCode::NO_CONTENT);
    assert_eq!(client.get(&entry_url).await.0, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn patching_stopped_at_stops_a_running_timer(db: PgPool) {
    let alice = register(&db, "patch-stop@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);

    let (_, running) = client
        .post(&format!("{}/time/timer/start", base(&ws)), json!({}))
        .await;
    let url = format!("{}/time/entries/{}", base(&ws), id(&running));

    // Un temporizador en marcha no puede empezar en el futuro.
    assert_eq!(
        client
            .patch(&url, json!({ "started_at": "2999-01-01T00:00:00Z" }))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let (status, stopped) = client
        .patch(&url, json!({ "stopped_at": "2999-01-01T00:00:00Z" }))
        .await;
    assert_eq!(status, StatusCode::OK, "{stopped}");
    assert_eq!(stopped["running"], false);
    let (_, state) = client.get(&format!("{}/time/timer", base(&ws))).await;
    assert!(state["running"].is_null());
}

#[sqlx::test]
async fn members_only_see_their_own_entries_unless_admin(db: PgPool) {
    let owner = register(&db, "owner-v@example.com").await;
    let editor = register(&db, "editor-v@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(&db, &owner, &ws, &editor, "editor-v@example.com", "editor").await;
    let owner_client = Client::with_token(&db, &owner.access);
    let editor_client = Client::with_token(&db, &editor.access);
    let url = format!("{}/time/entries", base(&ws));

    let owners = create_entry(
        &owner_client,
        &ws,
        json!({ "started_at": "2026-12-01T09:00:00Z", "stopped_at": "2026-12-01T10:00:00Z" }),
    )
    .await;
    let editors = create_entry(
        &editor_client,
        &ws,
        json!({ "started_at": "2026-12-01T11:00:00Z", "stopped_at": "2026-12-01T12:00:00Z" }),
    )
    .await;
    let owners_url = format!("{url}/{}", id(&owners));
    let editors_url = format!("{url}/{}", id(&editors));

    // El editor solo ve y toca lo suyo.
    let (_, page) = editor_client.get(&url).await;
    assert_eq!(ids(&page), vec![id(&editors)]);
    assert_eq!(
        editor_client
            .get(&format!("{url}?user_id={}", owner.user_id))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        editor_client.get(&owners_url).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        editor_client
            .patch(&owners_url, json!({ "note": "x" }))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        editor_client.delete(&owners_url).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        editor_client
            .post(
                &url,
                json!({ "user_id": owner.user_id,
                        "started_at": "2026-12-02T09:00:00Z", "stopped_at": "2026-12-02T10:00:00Z" }),
            )
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        editor_client
            .patch(&editors_url, json!({ "note": "mine" }))
            .await
            .0,
        StatusCode::OK
    );

    // El owner (admin o superior) ve y gestiona las de todos.
    let (_, all) = owner_client.get(&format!("{url}?sort=started_at")).await;
    assert_eq!(ids(&all), vec![id(&owners), id(&editors)]);
    let (_, filtered) = owner_client
        .get(&format!("{url}?user_id={}", editor.user_id))
        .await;
    assert_eq!(ids(&filtered), vec![id(&editors)]);
    assert_eq!(
        owner_client
            .patch(&editors_url, json!({ "billable": true }))
            .await
            .0,
        StatusCode::OK
    );
    let (status, for_editor) = owner_client
        .post(
            &url,
            json!({ "user_id": editor.user_id,
                    "started_at": "2026-12-02T09:00:00Z", "stopped_at": "2026-12-02T10:00:00Z" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{for_editor}");
    assert_eq!(for_editor["user_id"], editor.user_id.as_str());

    // A un no miembro no se le imputa tiempo.
    let stranger = register(&db, "stranger-v@example.com").await;
    assert_eq!(
        owner_client
            .post(
                &url,
                json!({ "user_id": stranger.user_id,
                        "started_at": "2026-12-02T09:00:00Z", "stopped_at": "2026-12-02T10:00:00Z" }),
            )
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[sqlx::test]
async fn entries_are_filtered_and_paginated(db: PgPool) {
    let alice = register(&db, "entries-list@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, "P").await;
    let url = format!("{}/time/entries", base(&ws));

    let mut created = Vec::new();
    for (day, with_project, billable) in [(1, true, true), (2, false, false), (3, true, false)] {
        created.push(id(&create_entry(
            &client,
            &ws,
            json!({
                "project_id": if with_project { Some(project.clone()) } else { None },
                "billable": billable,
                "started_at": format!("2026-12-0{day}T09:00:00Z"),
                "stopped_at": format!("2026-12-0{day}T10:00:00Z")
            }),
        )
        .await));
    }

    // Más recientes primero, de dos en dos.
    let (_, first) = client.get(&format!("{url}?limit=2")).await;
    assert_eq!(ids(&first), vec![created[2].clone(), created[1].clone()]);
    let cursor = first["next_cursor"].as_str().unwrap();
    let (_, second) = client.get(&format!("{url}?limit=2&cursor={cursor}")).await;
    assert_eq!(ids(&second), vec![created[0].clone()]);
    assert!(second["next_cursor"].is_null());

    let (_, by_project) = client
        .get(&format!("{url}?project_id={project}&sort=started_at"))
        .await;
    assert_eq!(
        ids(&by_project),
        vec![created[0].clone(), created[2].clone()]
    );
    let (_, billable) = client.get(&format!("{url}?billable=true")).await;
    assert_eq!(ids(&billable), vec![created[0].clone()]);
    let (_, range) = client
        .get(&format!("{url}?from=2026-12-02&to=2026-12-03"))
        .await;
    assert_eq!(ids(&range), vec![created[2].clone(), created[1].clone()]);

    assert_eq!(
        client
            .get(&format!("{url}?from=2026-12-03&to=2026-12-01"))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        client.get(&format!("{url}?sort=duration")).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

// ----------------------------------------------------------------- resumen

#[sqlx::test]
async fn an_entry_longer_than_the_range_counts_only_the_days_inside(db: PgPool) {
    let alice = register(&db, "long-entry@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);

    // Empieza antes del rango y termina después: cuenta 24 h por cada día del rango.
    create_entry(
        &client,
        &ws,
        json!({ "started_at": "2026-11-30T22:00:00Z", "stopped_at": "2026-12-03T02:00:00Z" }),
    )
    .await;
    // Termina justo en la medianoche en que empieza el rango: no cuenta.
    create_entry(
        &client,
        &ws,
        json!({ "started_at": "2026-11-30T20:00:00Z", "stopped_at": "2026-12-01T00:00:00Z" }),
    )
    .await;

    let (status, summary) = client
        .get(&format!(
            "{}/time/summary?from=2026-12-01&to=2026-12-02",
            base(&ws)
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{summary}");
    assert_eq!(summary["total_seconds"], 2 * 86_400);
    assert_eq!(
        summary["days"],
        json!([
            { "date": "2026-12-01", "project_id": null, "seconds": 86400, "billable_seconds": 0, "hours": "24.00" },
            { "date": "2026-12-02", "project_id": null, "seconds": 86400, "billable_seconds": 0, "hours": "24.00" }
        ])
    );
}

#[sqlx::test]
async fn the_summary_splits_hours_by_project_and_day(db: PgPool) {
    let alice = register(&db, "summary@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, "P").await;

    // 23:00 → 01:00: una hora en cada día.
    create_entry(
        &client,
        &ws,
        json!({ "project_id": project, "billable": true,
                "started_at": "2026-12-01T23:00:00Z", "stopped_at": "2026-12-02T01:00:00Z" }),
    )
    .await;
    // 30 minutos sin proyecto el día 2.
    create_entry(
        &client,
        &ws,
        json!({ "started_at": "2026-12-02T10:00:00Z", "stopped_at": "2026-12-02T10:30:00Z" }),
    )
    .await;
    // Fuera del rango: no cuenta.
    create_entry(
        &client,
        &ws,
        json!({ "project_id": project,
                "started_at": "2026-12-05T10:00:00Z", "stopped_at": "2026-12-05T11:00:00Z" }),
    )
    .await;
    // Un temporizador en marcha tampoco cuenta.
    client
        .post(
            &format!("{}/time/timer/start", base(&ws)),
            json!({ "project_id": project }),
        )
        .await;

    let (status, summary) = client
        .get(&format!(
            "{}/time/summary?from=2026-12-01&to=2026-12-02",
            base(&ws)
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{summary}");
    assert_eq!(summary["total_seconds"], 9000);
    assert_eq!(summary["billable_seconds"], 7200);
    assert_eq!(summary["total_hours"], "2.50");
    assert_eq!(
        summary["projects"],
        json!([
            { "project_id": null, "seconds": 1800, "billable_seconds": 0, "hours": "0.50" },
            { "project_id": project, "seconds": 7200, "billable_seconds": 7200, "hours": "2.00" }
        ])
    );
    assert_eq!(
        summary["days"],
        json!([
            { "date": "2026-12-01", "project_id": project, "seconds": 3600, "billable_seconds": 3600, "hours": "1.00" },
            { "date": "2026-12-02", "project_id": null, "seconds": 1800, "billable_seconds": 0, "hours": "0.50" },
            { "date": "2026-12-02", "project_id": project, "seconds": 3600, "billable_seconds": 3600, "hours": "1.00" }
        ])
    );

    // Filtro por proyecto y límite del rango.
    let (_, only_project) = client
        .get(&format!(
            "{}/time/summary?from=2026-12-01&to=2026-12-02&project_id={project}",
            base(&ws)
        ))
        .await;
    assert_eq!(only_project["total_seconds"], 7200);
    assert_eq!(
        client
            .get(&format!(
                "{}/time/summary?from=2026-01-01&to=2027-01-02",
                base(&ws)
            ))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        client.get(&format!("{}/time/summary", base(&ws))).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    // La fachada para la Fase 4b da los mismos totales.
    let hours = time::hours_by_project(
        &db,
        ws.parse().unwrap(),
        None,
        NaiveDate::from_ymd_opt(2026, 12, 1).unwrap(),
        NaiveDate::from_ymd_opt(2026, 12, 2).unwrap(),
    )
    .await
    .unwrap();
    // Con proyecto, solo lee las entradas de ese proyecto.
    let only_project = time::hours_by_project(
        &db,
        ws.parse().unwrap(),
        Some(project.parse().unwrap()),
        NaiveDate::from_ymd_opt(2026, 12, 1).unwrap(),
        NaiveDate::from_ymd_opt(2026, 12, 2).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(
        only_project,
        vec![time::ProjectHours {
            project_id: Some(project.parse().unwrap()),
            seconds: 7200,
            billable_seconds: 7200
        }]
    );
    assert_eq!(
        hours,
        vec![
            time::ProjectHours {
                project_id: None,
                seconds: 1800,
                billable_seconds: 0
            },
            time::ProjectHours {
                project_id: Some(project.parse().unwrap()),
                seconds: 7200,
                billable_seconds: 7200
            },
        ]
    );
}

#[sqlx::test]
async fn deleting_a_project_keeps_its_time_entries(db: PgPool) {
    let alice = register(&db, "keep@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, "P").await;
    let task = create_task(&client, &ws, &project).await;
    let entry = create_entry(
        &client,
        &ws,
        json!({ "task_id": task,
                "started_at": "2026-12-01T09:00:00Z", "stopped_at": "2026-12-01T10:00:00Z" }),
    )
    .await;

    assert_eq!(
        client
            .delete(&format!("{}/projects/{project}", base(&ws)))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let (status, kept) = client
        .get(&format!("{}/time/entries/{}", base(&ws), id(&entry)))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(kept["project_id"].is_null());
    assert!(kept["task_id"].is_null());
    assert_eq!(kept["duration_seconds"], 3600);
}

#[sqlx::test]
async fn time_endpoints_are_in_the_openapi_contract(db: PgPool) {
    let (status, doc) = Client::new(&db).get("/api/v1/openapi.json").await;
    assert_eq!(status, StatusCode::OK);
    for path in [
        "/api/v1/workspaces/{workspace_id}/time/timer",
        "/api/v1/workspaces/{workspace_id}/time/timer/start",
        "/api/v1/workspaces/{workspace_id}/time/timer/stop",
        "/api/v1/workspaces/{workspace_id}/time/entries",
        "/api/v1/workspaces/{workspace_id}/time/entries/{id}",
        "/api/v1/workspaces/{workspace_id}/time/summary",
    ] {
        assert!(doc["paths"][path].is_object(), "missing {path}");
    }
}

#[sqlx::test]
async fn a_timer_left_in_a_workspace_the_user_lost_does_not_block_them(db: PgPool) {
    let owner = register(&db, "stranded-owner@example.com").await;
    let team = create_shared(&db, &owner, "Team").await;
    let bob = register(&db, "stranded-bob@example.com").await;
    invite_and_accept(
        &db,
        &owner,
        &team,
        &bob,
        "stranded-bob@example.com",
        "editor",
    )
    .await;
    let bob_personal = personal_workspace_id(&db, &bob).await;
    let client = Client::with_token(&db, &bob.access);

    let (status, stranded) = client
        .post(&format!("{}/time/timer/start", base(&team)), json!({}))
        .await;
    assert_eq!(status, StatusCode::CREATED);

    // Expulsado del workspace, Bob ya no puede parar ese temporizador.
    let (status, _) = Client::with_token(&db, &owner.access)
        .delete(&format!(
            "/api/v1/workspaces/{team}/members/{}",
            bob.user_id
        ))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Arrancar en su workspace cierra el temporizador huérfano y no filtra su id.
    let (status, fresh) = client
        .post(
            &format!("{}/time/timer/start", base(&bob_personal)),
            json!({}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{fresh}");
    let stopped: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT stopped_at FROM time_entries WHERE id = $1::uuid")
            .bind(id(&stranded))
            .fetch_one(&db)
            .await
            .unwrap();
    assert!(stopped.is_some(), "the stranded timer must be closed");
}

#[sqlx::test]
async fn a_running_timer_in_a_workspace_the_user_still_edits_keeps_blocking(db: PgPool) {
    let owner = register(&db, "kept-owner@example.com").await;
    let team = create_shared(&db, &owner, "Team").await;
    let bob = register(&db, "kept-bob@example.com").await;
    invite_and_accept(&db, &owner, &team, &bob, "kept-bob@example.com", "viewer").await;
    let bob_personal = personal_workspace_id(&db, &bob).await;
    let client = Client::with_token(&db, &bob.access);

    client
        .post(
            &format!("{}/time/timer/start", base(&bob_personal)),
            json!({}),
        )
        .await;
    // Como viewer no puede arrancar en el equipo, y su temporizador personal sigue.
    let (status, _) = client
        .post(&format!("{}/time/timer/start", base(&team)), json!({}))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (_, state) = client
        .get(&format!("{}/time/timer", base(&bob_personal)))
        .await;
    assert!(!state["running"].is_null());
}

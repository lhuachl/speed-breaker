//! Criterios de hecho de Projects (Fase 4) contra PostgreSQL real.
//!
//! Cubre: aislamiento entre workspaces (404), roles (viewer no escribe, solo
//! admin borra proyectos), API keys de otro workspace (403), subtareas sin ciclos
//! y del mismo proyecto, `completed_at` ligado al estado, responsable miembro del
//! workspace, filtros y paginación por cursor.

mod common;

use axum::http::StatusCode;
use common::*;
use serde_json::{Value, json};
use sqlx::PgPool;

fn projects_url(ws: &str) -> String {
    format!("/api/v1/workspaces/{ws}/projects")
}

async fn create_project(client: &Client, ws: &str, body: Value) -> Value {
    let (status, project) = client.post(&projects_url(ws), body).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "create project failed: {project}"
    );
    project
}

async fn create_task(client: &Client, ws: &str, project_id: &str, body: Value) -> Value {
    let (status, task) = client
        .post(&format!("{}/{project_id}/tasks", projects_url(ws)), body)
        .await;
    assert_eq!(status, StatusCode::CREATED, "create task failed: {task}");
    task
}

fn id(value: &Value) -> String {
    value["id"].as_str().expect("id").to_owned()
}

fn ids(page: &Value) -> Vec<String> {
    page["data"].as_array().unwrap().iter().map(id).collect()
}

// --------------------------------------------------------------- proyectos

#[sqlx::test]
async fn projects_support_full_crud(db: PgPool) {
    let alice = register(&db, "crud@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);

    let project = create_project(
        &client,
        &ws,
        json!({
            "name": "  Website  ",
            "description": "# Objetivo\nRelanzar la web",
            "start_date": "2026-12-01",
            "due_date": "2026-12-31",
            "hourly_rate": { "amount": "45.50", "currency": "USD" },
            "color": "#3B82F6",
            "icon": "rocket"
        }),
    )
    .await;
    assert_eq!(project["name"], "Website");
    assert_eq!(project["status"], "active");
    assert_eq!(project["start_date"], "2026-12-01");
    assert_eq!(project["hourly_rate"]["amount"], "45.5");
    assert_eq!(project["hourly_rate"]["currency"], "USD");
    assert_eq!(project["color"], "#3b82f6");
    let url = format!("{}/{}", projects_url(&ws), id(&project));

    let (status, fetched) = client.get(&url).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(fetched["description"], "# Objetivo\nRelanzar la web");

    // Ausente no cambia; null borra.
    let (status, patched) = client
        .patch(
            &url,
            json!({ "status": "on_hold", "description": null, "hourly_rate": null }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    assert_eq!(patched["status"], "on_hold");
    assert!(patched["description"].is_null());
    assert!(patched["hourly_rate"].is_null());
    assert_eq!(patched["name"], "Website");
    assert_eq!(patched["due_date"], "2026-12-31");

    assert_eq!(client.delete(&url).await.0, StatusCode::NO_CONTENT);
    assert_eq!(client.get(&url).await.0, StatusCode::NOT_FOUND);
    assert_eq!(client.delete(&url).await.0, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn project_input_is_validated(db: PgPool) {
    let alice = register(&db, "validate@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);

    for bad in [
        json!({ "name": "" }),
        json!({ "name": "X", "start_date": "2026-12-10", "due_date": "2026-12-01" }),
        json!({ "name": "X", "hourly_rate": { "amount": "10", "currency": "usd" } }),
        json!({ "name": "X", "hourly_rate": { "amount": "-1", "currency": "USD" } }),
        // Bien formada, pero no existe ni en el catálogo global ni en el workspace.
        json!({ "name": "X", "hourly_rate": { "amount": "10", "currency": "ZZZ" } }),
        json!({ "name": "X", "color": "blue" }),
        json!({ "name": "X", "status": "paused" }),
        json!({ "name": "X", "owner": "me" }),
    ] {
        let (status, body) = client.post(&projects_url(&ws), bad.clone()).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad} -> {body}");
        assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
    }

    // La regla de fechas también se aplica al combinar un PATCH con lo guardado.
    let project = create_project(
        &client,
        &ws,
        json!({ "name": "X", "due_date": "2026-12-05" }),
    )
    .await;
    let (status, _) = client
        .patch(
            &format!("{}/{}", projects_url(&ws), id(&project)),
            json!({ "start_date": "2026-12-06" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn projects_are_filtered_sorted_and_paginated(db: PgPool) {
    let alice = register(&db, "list@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);

    let mut created = Vec::new();
    for (name, status) in [
        ("A", "active"),
        ("B", "archived"),
        ("C", "active"),
        ("D", "active"),
    ] {
        created.push(id(&create_project(
            &client,
            &ws,
            json!({ "name": name, "status": status }),
        )
        .await));
    }

    // Por defecto, más recientes primero, de dos en dos.
    let (status, first) = client.get(&format!("{}?limit=2", projects_url(&ws))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ids(&first), vec![created[3].clone(), created[2].clone()]);
    let cursor = first["next_cursor"].as_str().unwrap();
    let (_, second) = client
        .get(&format!("{}?limit=2&cursor={cursor}", projects_url(&ws)))
        .await;
    assert_eq!(ids(&second), vec![created[1].clone(), created[0].clone()]);
    assert!(second["next_cursor"].is_null());

    let (_, active) = client
        .get(&format!(
            "{}?status=active&sort=created_at",
            projects_url(&ws)
        ))
        .await;
    assert_eq!(
        ids(&active),
        vec![created[0].clone(), created[2].clone(), created[3].clone()]
    );

    assert_eq!(
        client
            .get(&format!("{}?sort=name", projects_url(&ws)))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

// ------------------------------------------------------------- aislamiento

#[sqlx::test]
async fn another_workspace_cannot_see_or_touch_projects_or_tasks(db: PgPool) {
    let alice = register(&db, "alice-iso@example.com").await;
    let mallory = register(&db, "mallory-iso@example.com").await;
    let alice_ws = personal_workspace_id(&db, &alice).await;
    let mallory_ws = personal_workspace_id(&db, &mallory).await;
    let alice_client = Client::with_token(&db, &alice.access);
    let mallory_client = Client::with_token(&db, &mallory.access);

    let project = create_project(&alice_client, &alice_ws, json!({ "name": "Secret" })).await;
    let task = create_task(
        &alice_client,
        &alice_ws,
        &id(&project),
        json!({ "title": "T" }),
    )
    .await;
    let (project_id, task_id) = (id(&project), id(&task));

    // Con el workspace de Alice en el path: no es miembro, 404 en todo.
    let alice_base = format!("/api/v1/workspaces/{alice_ws}");
    for (status, what) in [
        (
            mallory_client
                .get(&format!("{alice_base}/projects"))
                .await
                .0,
            "list",
        ),
        (
            mallory_client
                .get(&format!("{alice_base}/projects/{project_id}"))
                .await
                .0,
            "get",
        ),
        (
            mallory_client
                .patch(
                    &format!("{alice_base}/projects/{project_id}"),
                    json!({ "name": "x" }),
                )
                .await
                .0,
            "patch",
        ),
        (
            mallory_client
                .delete(&format!("{alice_base}/projects/{project_id}"))
                .await
                .0,
            "delete",
        ),
        (
            mallory_client
                .get(&format!("{alice_base}/tasks/{task_id}"))
                .await
                .0,
            "get task",
        ),
        (
            mallory_client
                .post(
                    &format!("{alice_base}/projects/{project_id}/tasks"),
                    json!({ "title": "x" }),
                )
                .await
                .0,
            "create task",
        ),
    ] {
        assert_eq!(status, StatusCode::NOT_FOUND, "{what}");
    }

    // Con su propio workspace en el path y los ids de Alice: tampoco existen.
    let own_base = format!("/api/v1/workspaces/{mallory_ws}");
    assert_eq!(
        mallory_client
            .get(&format!("{own_base}/projects/{project_id}"))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory_client
            .patch(
                &format!("{own_base}/projects/{project_id}"),
                json!({ "name": "x" })
            )
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory_client
            .delete(&format!("{own_base}/projects/{project_id}"))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory_client
            .get(&format!("{own_base}/projects/{project_id}/tasks"))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory_client
            .get(&format!("{own_base}/tasks/{task_id}"))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory_client
            .patch(
                &format!("{own_base}/tasks/{task_id}"),
                json!({ "title": "x" })
            )
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory_client
            .delete(&format!("{own_base}/tasks/{task_id}"))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mallory_client
            .get(&format!("{own_base}/tasks/{task_id}/subtasks"))
            .await
            .0,
        StatusCode::NOT_FOUND
    );

    // Ni puede colgar una tarea propia de una tarea de Alice.
    let own_project = create_project(&mallory_client, &mallory_ws, json!({ "name": "Mine" })).await;
    let (status, body) = mallory_client
        .post(
            &format!("{own_base}/projects/{}/tasks", id(&own_project)),
            json!({ "title": "x", "parent_task_id": task_id }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // Y todo sigue intacto para Alice.
    let (status, intact) = alice_client
        .get(&format!("{alice_base}/tasks/{task_id}"))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(intact["title"], "T");
}

#[sqlx::test]
async fn an_api_key_of_another_workspace_is_forbidden(db: PgPool) {
    let alice = register(&db, "key-projects@example.com").await;
    let alice_ws = personal_workspace_id(&db, &alice).await;
    let other_ws = create_shared(&db, &alice, "Other").await;
    let client = Client::with_token(&db, &alice.access);

    let (status, created) = client
        .post(
            &format!("/api/v1/workspaces/{alice_ws}/api-keys"),
            json!({ "name": "reader", "role": "viewer" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let keyed = Client::with_token(&db, created["token"].as_str().unwrap());

    assert_eq!(keyed.get(&projects_url(&alice_ws)).await.0, StatusCode::OK);
    assert_eq!(
        keyed.get(&projects_url(&other_ws)).await.0,
        StatusCode::FORBIDDEN
    );
    // Una key de solo lectura no escribe ni en su propio workspace.
    assert_eq!(
        keyed
            .post(&projects_url(&alice_ws), json!({ "name": "x" }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
}

// ------------------------------------------------------------------- roles

#[sqlx::test]
async fn viewers_read_editors_write_and_only_admins_delete_projects(db: PgPool) {
    let owner = register(&db, "owner-p@example.com").await;
    let viewer = register(&db, "viewer-p@example.com").await;
    let editor = register(&db, "editor-p@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(&db, &owner, &ws, &viewer, "viewer-p@example.com", "viewer").await;
    invite_and_accept(&db, &owner, &ws, &editor, "editor-p@example.com", "editor").await;

    let owner_client = Client::with_token(&db, &owner.access);
    let viewer_client = Client::with_token(&db, &viewer.access);
    let editor_client = Client::with_token(&db, &editor.access);

    let project = create_project(&owner_client, &ws, json!({ "name": "Shared" })).await;
    let project_url = format!("{}/{}", projects_url(&ws), id(&project));
    let task = create_task(&owner_client, &ws, &id(&project), json!({ "title": "T" })).await;
    let task_url = format!("/api/v1/workspaces/{ws}/tasks/{}", id(&task));

    // El viewer lee todo y no escribe nada.
    assert_eq!(viewer_client.get(&project_url).await.0, StatusCode::OK);
    assert_eq!(viewer_client.get(&task_url).await.0, StatusCode::OK);
    assert_eq!(
        viewer_client.get(&format!("{project_url}/tasks")).await.0,
        StatusCode::OK
    );
    assert_eq!(
        viewer_client
            .post(&projects_url(&ws), json!({ "name": "x" }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        viewer_client
            .patch(&project_url, json!({ "name": "x" }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        viewer_client
            .post(&format!("{project_url}/tasks"), json!({ "title": "x" }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        viewer_client
            .patch(&task_url, json!({ "status": "done" }))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        viewer_client.delete(&task_url).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        viewer_client.delete(&project_url).await.0,
        StatusCode::FORBIDDEN
    );

    // El editor escribe y borra tareas, pero no proyectos enteros.
    assert_eq!(
        editor_client
            .patch(&project_url, json!({ "status": "archived" }))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        editor_client.delete(&project_url).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        editor_client.delete(&task_url).await.0,
        StatusCode::NO_CONTENT
    );

    // El owner (admin o superior) sí borra el proyecto.
    assert_eq!(
        owner_client.delete(&project_url).await.0,
        StatusCode::NO_CONTENT
    );
}

// ------------------------------------------------------------------ tareas

#[sqlx::test]
async fn completed_at_follows_the_status(db: PgPool) {
    let alice = register(&db, "done@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, json!({ "name": "P" })).await;

    let open = create_task(&client, &ws, &id(&project), json!({ "title": "Open" })).await;
    assert_eq!(open["status"], "todo");
    assert_eq!(open["priority"], "medium");
    assert!(open["completed_at"].is_null());

    let done = create_task(
        &client,
        &ws,
        &id(&project),
        json!({ "title": "Done", "status": "done" }),
    )
    .await;
    assert!(done["completed_at"].is_string());

    let url = format!("/api/v1/workspaces/{ws}/tasks/{}", id(&open));
    let (_, finished) = client.patch(&url, json!({ "status": "done" })).await;
    let completed_at = finished["completed_at"].as_str().unwrap().to_owned();

    // Seguir en `done` conserva la fecha original.
    let (_, renamed) = client.patch(&url, json!({ "title": "Renamed" })).await;
    assert_eq!(renamed["completed_at"], completed_at.as_str());
    let (_, again) = client.patch(&url, json!({ "status": "done" })).await;
    assert_eq!(again["completed_at"], completed_at.as_str());

    // Salir de `done` la borra; `cancelled` no cuenta como terminada.
    let (_, reopened) = client.patch(&url, json!({ "status": "in_progress" })).await;
    assert!(reopened["completed_at"].is_null());
    let (_, cancelled) = client.patch(&url, json!({ "status": "cancelled" })).await;
    assert!(cancelled["completed_at"].is_null());
}

#[sqlx::test]
async fn subtasks_stay_in_the_project_and_never_form_cycles(db: PgPool) {
    let alice = register(&db, "tree@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, json!({ "name": "P" })).await;
    let other = create_project(&client, &ws, json!({ "name": "Other" })).await;
    let pid = id(&project);

    let a = create_task(&client, &ws, &pid, json!({ "title": "A" })).await;
    let b = create_task(
        &client,
        &ws,
        &pid,
        json!({ "title": "B", "parent_task_id": id(&a) }),
    )
    .await;
    let c = create_task(
        &client,
        &ws,
        &pid,
        json!({ "title": "C", "parent_task_id": id(&b) }),
    )
    .await;
    let foreign = create_task(&client, &ws, &id(&other), json!({ "title": "F" })).await;
    let task_url = |task: &Value| format!("/api/v1/workspaces/{ws}/tasks/{}", id(task));

    // Subtareas directas.
    let (status, children) = client.get(&format!("{}/subtasks", task_url(&a))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ids(&children), vec![id(&b)]);

    // Ciclos: colgar A de su nieta, o de sí misma.
    for parent in [id(&c), id(&a)] {
        let (status, body) = client
            .patch(&task_url(&a), json!({ "parent_task_id": parent }))
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
    }

    // Padres de otro proyecto: ni al crear ni al mover.
    let (status, _) = client
        .post(
            &format!("{}/{}/tasks", projects_url(&ws), id(&other)),
            json!({ "title": "x", "parent_task_id": id(&a) }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = client
        .patch(&task_url(&b), json!({ "parent_task_id": id(&foreign) }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    // El proyecto de una tarea no se cambia.
    let (status, _) = client
        .patch(&task_url(&b), json!({ "project_id": id(&other) }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Mover hacia arriba sí vale: C pasa a ser raíz y va al final.
    let (status, moved) = client
        .patch(&task_url(&c), json!({ "parent_task_id": null }))
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert!(moved["parent_task_id"].is_null());
    assert!(moved["position"].as_i64().unwrap() > a["position"].as_i64().unwrap());
    // Y ahora A sí puede colgar de C, porque C ya no es su descendiente.
    let (status, _) = client
        .patch(&task_url(&a), json!({ "parent_task_id": id(&c) }))
        .await;
    assert_eq!(status, StatusCode::OK);

    // Borrar una tarea borra sus subtareas.
    assert_eq!(client.delete(&task_url(&a)).await.0, StatusCode::NO_CONTENT);
    assert_eq!(client.get(&task_url(&b)).await.0, StatusCode::NOT_FOUND);
    assert_eq!(client.get(&task_url(&c)).await.0, StatusCode::OK);
}

#[sqlx::test]
async fn concurrent_reparenting_cannot_close_a_cycle(db: PgPool) {
    let alice = register(&db, "race-tree@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, json!({ "name": "P" })).await;
    let a = id(&create_task(&client, &ws, &id(&project), json!({ "title": "A" })).await);
    let b = id(&create_task(&client, &ws, &id(&project), json!({ "title": "B" })).await);

    let app = app(db.clone());
    let one = Client::from_app(app.clone(), Some(&alice.access));
    let two = Client::from_app(app, Some(&alice.access));
    let url_a = format!("/api/v1/workspaces/{ws}/tasks/{a}");
    let url_b = format!("/api/v1/workspaces/{ws}/tasks/{b}");
    let (first, second) = tokio::join!(
        one.patch(&url_a, json!({ "parent_task_id": b })),
        two.patch(&url_b, json!({ "parent_task_id": a })),
    );
    let mut statuses = [first.0, second.0];
    statuses.sort();
    assert_eq!(
        statuses,
        [StatusCode::OK, StatusCode::UNPROCESSABLE_ENTITY],
        "{} / {}",
        first.1,
        second.1
    );
}

#[sqlx::test]
async fn the_assignee_must_be_a_member_of_the_workspace(db: PgPool) {
    let owner = register(&db, "owner-a@example.com").await;
    let member = register(&db, "member-a@example.com").await;
    let stranger = register(&db, "stranger-a@example.com").await;
    let ws = create_shared(&db, &owner, "Team").await;
    invite_and_accept(&db, &owner, &ws, &member, "member-a@example.com", "editor").await;
    let client = Client::with_token(&db, &owner.access);
    let project = create_project(&client, &ws, json!({ "name": "P" })).await;

    let (status, body) = client
        .post(
            &format!("{}/{}/tasks", projects_url(&ws), id(&project)),
            json!({ "title": "x", "assignee_id": stranger.user_id }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(body["error"]["details"]["fields"]["assignee_id"].is_string());

    let task = create_task(
        &client,
        &ws,
        &id(&project),
        json!({ "title": "x", "assignee_id": member.user_id }),
    )
    .await;
    assert_eq!(task["assignee_id"], member.user_id.as_str());
    let url = format!("/api/v1/workspaces/{ws}/tasks/{}", id(&task));

    let (status, _) = client
        .patch(&url, json!({ "assignee_id": stranger.user_id }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Si el miembro sale del workspace, la tarea queda sin asignar.
    let (status, _) = client
        .delete(&format!(
            "/api/v1/workspaces/{ws}/members/{}",
            member.user_id
        ))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, unassigned) = client.get(&url).await;
    assert!(unassigned["assignee_id"].is_null());
}

#[sqlx::test]
async fn tasks_are_filtered_ordered_by_position_and_paginated(db: PgPool) {
    let alice = register(&db, "tasks-list@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, json!({ "name": "P" })).await;
    let pid = id(&project);

    let low = create_task(
        &client,
        &ws,
        &pid,
        json!({ "title": "low", "priority": "low", "due_date": "2026-12-05" }),
    )
    .await;
    let urgent = create_task(
        &client,
        &ws,
        &pid,
        json!({ "title": "urgent", "priority": "urgent", "due_date": "2026-12-20" }),
    )
    .await;
    let mine = create_task(
        &client,
        &ws,
        &pid,
        json!({ "title": "mine", "assignee_id": alice.user_id, "status": "in_progress" }),
    )
    .await;
    // Se coloca delante de todas con una posición explícita.
    let first = create_task(
        &client,
        &ws,
        &pid,
        json!({ "title": "first", "position": 1 }),
    )
    .await;
    let child = create_task(
        &client,
        &ws,
        &pid,
        json!({ "title": "child", "parent_task_id": id(&low) }),
    )
    .await;

    let list = |query: &str| format!("{}/{pid}/tasks?{query}", projects_url(&ws));

    // Orden por posición, paginado de dos en dos con cursor propio.
    let (status, page1) = client.get(&list("limit=2&root_only=true")).await;
    assert_eq!(status, StatusCode::OK, "{page1}");
    assert_eq!(ids(&page1), vec![id(&first), id(&low)]);
    let cursor = page1["next_cursor"].as_str().unwrap();
    let (_, page2) = client
        .get(&list(&format!("limit=2&root_only=true&cursor={cursor}")))
        .await;
    assert_eq!(ids(&page2), vec![id(&urgent), id(&mine)]);
    assert!(page2["next_cursor"].is_null());

    // Sin root_only aparecen también las subtareas.
    let (_, all) = client.get(&list("")).await;
    assert_eq!(all["data"].as_array().unwrap().len(), 5);
    assert!(ids(&all).contains(&id(&child)));

    let (_, urgent_only) = client.get(&list("priority=urgent")).await;
    assert_eq!(ids(&urgent_only), vec![id(&urgent)]);
    let (_, in_progress) = client.get(&list("status=in_progress")).await;
    assert_eq!(ids(&in_progress), vec![id(&mine)]);
    let (_, assigned) = client
        .get(&list(&format!("assignee_id={}", alice.user_id)))
        .await;
    assert_eq!(ids(&assigned), vec![id(&mine)]);
    let (_, due_soon) = client
        .get(&list("due_from=2026-12-01&due_to=2026-12-10"))
        .await;
    assert_eq!(ids(&due_soon), vec![id(&low)]);

    // Orden por fecha de creación, descendente.
    let (_, newest) = client.get(&list("sort=-created_at&limit=1")).await;
    assert_eq!(ids(&newest), vec![id(&child)]);
    let cursor = newest["next_cursor"].as_str().unwrap();
    let (_, next) = client
        .get(&list(&format!("sort=-created_at&limit=1&cursor={cursor}")))
        .await;
    assert_eq!(ids(&next), vec![id(&first)]);

    // Un cursor de otro orden, un orden desconocido o un rango invertido son 422.
    let (status, _) = client
        .get(&list(&format!("sort=position&cursor={cursor}")))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        client.get(&list("sort=title")).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        client
            .get(&list("due_from=2026-12-10&due_to=2026-12-01"))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[sqlx::test]
async fn deleting_a_project_removes_its_tasks(db: PgPool) {
    let alice = register(&db, "cascade@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let project = create_project(&client, &ws, json!({ "name": "P" })).await;
    let task = create_task(&client, &ws, &id(&project), json!({ "title": "T" })).await;

    let project_url = format!("{}/{}", projects_url(&ws), id(&project));
    assert_eq!(client.delete(&project_url).await.0, StatusCode::NO_CONTENT);
    assert_eq!(
        client
            .get(&format!("/api/v1/workspaces/{ws}/tasks/{}", id(&task)))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        client.get(&format!("{project_url}/tasks")).await.0,
        StatusCode::NOT_FOUND
    );
}

#[sqlx::test]
async fn project_endpoints_are_in_the_openapi_contract(db: PgPool) {
    let (status, doc) = Client::new(&db).get("/api/v1/openapi.json").await;
    assert_eq!(status, StatusCode::OK);
    for path in [
        "/api/v1/workspaces/{workspace_id}/projects",
        "/api/v1/workspaces/{workspace_id}/projects/{id}",
        "/api/v1/workspaces/{workspace_id}/projects/{id}/tasks",
        "/api/v1/workspaces/{workspace_id}/tasks/{id}",
        "/api/v1/workspaces/{workspace_id}/tasks/{id}/subtasks",
        "/api/v1/workspaces/{workspace_id}/tasks",
    ] {
        assert!(doc["paths"][path].is_object(), "missing {path}");
    }
}

// ---------------------------------------------- tareas de todo el workspace

fn tasks_url(ws: &str) -> String {
    format!("/api/v1/workspaces/{ws}/tasks")
}

fn titles(page: &Value) -> Vec<String> {
    let mut titles: Vec<String> = page["data"]
        .as_array()
        .unwrap_or_else(|| panic!("not a page: {page}"))
        .iter()
        .map(|task| task["title"].as_str().unwrap().to_owned())
        .collect();
    titles.sort();
    titles
}

#[sqlx::test]
async fn workspace_tasks_are_listed_across_projects_with_combined_filters(db: PgPool) {
    let alice = register(&db, "agenda-filters@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let web = id(&create_project(&client, &ws, json!({ "name": "Web" })).await);
    let old =
        id(&create_project(&client, &ws, json!({ "name": "Old", "status": "archived" })).await);
    create_task(
        &client,
        &ws,
        &web,
        json!({ "title": "a", "due_date": "2026-01-10" }),
    )
    .await;
    create_task(
        &client,
        &ws,
        &web,
        json!({ "title": "b", "status": "in_progress", "assignee_id": alice.user_id }),
    )
    .await;
    create_task(
        &client,
        &ws,
        &old,
        json!({ "title": "c", "due_date": "2026-01-20" }),
    )
    .await;

    let get = |query: String| {
        let client = &client;
        let url = format!("{}{query}", tasks_url(&ws));
        async move {
            let (status, body) = client.get(&url).await;
            assert_eq!(status, StatusCode::OK, "{url}: {body}");
            body
        }
    };
    assert_eq!(titles(&get(String::new()).await), ["a", "b", "c"]);
    assert_eq!(titles(&get("?status=in_progress".into()).await), ["b"]);
    assert_eq!(titles(&get(format!("?project_id={old}")).await), ["c"]);
    assert_eq!(
        titles(&get("?project_status=active".into()).await),
        ["a", "b"]
    );
    assert_eq!(
        titles(&get(format!("?assignee_id={}", alice.user_id)).await),
        ["b"]
    );
    // Los dos límites son inclusivos.
    assert_eq!(
        titles(&get("?due_after=2026-01-10&due_before=2026-01-10".into()).await),
        ["a"]
    );
    assert_eq!(titles(&get("?due_after=2026-01-11".into()).await), ["c"]);
    assert_eq!(titles(&get("?due_before=today".into()).await), ["a", "c"]);

    // Paginación: más recientes primero por defecto, sin repetir ni saltar.
    let first = get("?limit=2".into()).await;
    assert_eq!(titles(&first), ["b", "c"]);
    let cursor = first["next_cursor"].as_str().expect("cursor");
    let second = get(format!("?limit=2&cursor={cursor}")).await;
    assert_eq!(titles(&second), ["a"]);
    assert!(second["next_cursor"].is_null());
    let oldest = get("?limit=1&sort=created_at".into()).await;
    assert_eq!(titles(&oldest), ["a"]);

    for query in [
        "?status=nope",
        "?scope=week",
        "?due_before=yesterday",
        "?due_after=2026-02-01&due_before=2026-01-01",
        "?sort=position",
        "?limit=0",
        "?cursor=nope",
        "?project_id=nope",
    ] {
        let (status, body) = client.get(&format!("{}{query}", tasks_url(&ws))).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{query}: {body}");
        assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
    }
}

#[sqlx::test]
async fn the_today_agenda_cuts_the_day_in_the_workspace_time_zone(db: PgPool) {
    use speed_breaker::modules::projects::application::{
        WorkspaceTaskFilter, list_workspace_tasks,
    };
    use speed_breaker::shared::pagination::PageRequest;

    let alice = register(&db, "agenda-tz@example.com").await;
    let ws = personal_workspace_id(&db, &alice).await;
    let client = Client::with_token(&db, &alice.access);
    let (status, _) = client
        .patch(
            &format!("/api/v1/workspaces/{ws}"),
            json!({ "timezone": "America/La_Paz" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let project = id(&create_project(&client, &ws, json!({ "name": "P" })).await);
    for (title, status, due) in [
        ("doing-undated", "in_progress", None),
        ("doing-future", "in_progress", Some("2026-03-01")),
        ("todo-overdue", "todo", Some("2026-01-02")),
        ("todo-today", "todo", Some("2026-01-31")),
        ("todo-tomorrow", "todo", Some("2026-02-01")),
        ("todo-undated", "todo", None),
        ("cancelled-today", "cancelled", Some("2026-01-31")),
        ("done-due-today", "done", Some("2026-01-31")),
        ("done-closed-today", "done", None),
        ("done-closed-yesterday", "done", Some("2026-01-02")),
    ] {
        let mut body = json!({ "title": title, "status": status });
        if let Some(due) = due {
            body["due_date"] = json!(due);
        }
        create_task(&client, &ws, &project, body).await;
    }
    // 31 de enero en La Paz (UTC-4): [31/01 04:00Z, 01/02 04:00Z).
    sqlx::query(
        "UPDATE tasks SET completed_at = CASE title
             WHEN 'done-closed-today' THEN timestamptz '2026-02-01 03:30:00Z'
             ELSE timestamptz '2026-01-31 03:30:00Z' END
         WHERE status = 'done'",
    )
    .execute(&db)
    .await
    .unwrap();

    let filter = WorkspaceTaskFilter {
        today_agenda: true,
        ..WorkspaceTaskFilter::default()
    };
    // A las 02:00Z del 1 de febrero, en La Paz todavía es 31 de enero.
    let page = list_workspace_tasks(
        &db,
        ws.parse().unwrap(),
        &filter,
        true,
        &PageRequest::first(),
        "2026-02-01T02:00:00Z".parse().unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(
        titles(&serde_json::to_value(page).unwrap()),
        [
            "doing-future",
            "doing-undated",
            "done-closed-today",
            "done-due-today",
            "todo-overdue",
            "todo-today",
        ]
    );

    // Por HTTP, `scope=today` usa el reloj real: lo en curso siempre está.
    let (status, body) = client.get(&format!("{}?scope=today", tasks_url(&ws))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let found = titles(&body);
    assert!(found.contains(&"doing-undated".to_owned()), "{found:?}");
    assert!(!found.contains(&"cancelled-today".to_owned()), "{found:?}");
}

#[sqlx::test]
async fn workspace_tasks_are_isolated_and_readable_by_viewers(db: PgPool) {
    let owner = register(&db, "agenda-owner@example.com").await;
    let viewer = register(&db, "agenda-viewer@example.com").await;
    let outsider = register(&db, "agenda-outsider@example.com").await;
    let ws = create_shared(&db, &owner, "Equipo").await;
    invite_and_accept(
        &db,
        &owner,
        &ws,
        &viewer,
        "agenda-viewer@example.com",
        "viewer",
    )
    .await;
    let owner_client = Client::with_token(&db, &owner.access);
    let project = id(&create_project(&owner_client, &ws, json!({ "name": "P" })).await);
    create_task(&owner_client, &ws, &project, json!({ "title": "secret" })).await;

    let (status, body) = Client::with_token(&db, &viewer.access)
        .get(&tasks_url(&ws))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(titles(&body), ["secret"]);

    let stranger = Client::with_token(&db, &outsider.access);
    assert_eq!(stranger.get(&tasks_url(&ws)).await.0, StatusCode::NOT_FOUND);
    // Filtrar por un proyecto de otro workspace no enseña nada suyo.
    let own = personal_workspace_id(&db, &outsider).await;
    let (status, body) = stranger
        .get(&format!("{}?project_id={project}", tasks_url(&own)))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(titles(&body).is_empty());
    assert_eq!(
        Client::new(&db).get(&tasks_url(&ws)).await.0,
        StatusCode::UNAUTHORIZED
    );
}

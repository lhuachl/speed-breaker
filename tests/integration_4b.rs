//! Criterios de hecho de la Fase 4b (Finance ↔ Productividad) contra PostgreSQL
//! real, a través de la API: vínculos proyecto ↔ transacción por referencia,
//! economía de proyectos (Analytics), menciones y enlaces a proyectos, tareas,
//! transacciones y cuentas, backlinks desde el lado del proyecto, aislamiento
//! entre workspaces y roles.

mod common;
mod finance_common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::*;
use finance_common::*;
use serde_json::{Value, json};
use speed_breaker::{
    infrastructure::jobs::{Outcome, Worker, schedule_once},
    integration::link_targets,
    modules::pages::jobs as pages_jobs,
};
use sqlx::PgPool;
use uuid::Uuid;

// ------------------------------------------------------------ utilidades

/// Ventana explícita de las pruebas de economía: fechas fijas en el pasado.
const WINDOW: &str = "?from=2026-01-01&to=2026-06-30";

fn ws_url(fin: &Fin, suffix: &str) -> String {
    format!("/api/v1/workspaces/{}{suffix}", fin.workspace_id)
}

async fn project(fin: &Fin, name: &str, rate: Option<(&str, &str)>) -> String {
    let mut body = json!({ "name": name });
    if let Some((amount, currency)) = rate {
        body["hourly_rate"] = json!({ "amount": amount, "currency": currency });
    }
    let (status, value) = fin.client.post(&ws_url(fin, "/projects"), body).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "create project failed: {value}"
    );
    value["id"].as_str().unwrap().to_owned()
}

async fn task(fin: &Fin, project: &str, title: &str) -> String {
    let (status, value) = fin
        .client
        .post(
            &ws_url(fin, &format!("/projects/{project}/tasks")),
            json!({ "title": title }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "create task failed: {value}");
    value["id"].as_str().unwrap().to_owned()
}

/// Ingreso o gasto con fecha y descripción; devuelve el id.
async fn movement_at(
    fin: &Fin,
    kind: &str,
    account: &str,
    amount: &str,
    occurred_at: &str,
    description: &str,
) -> String {
    let (status, value) = fin
        .post(
            "/transactions",
            json!({
                "kind": kind,
                "account_id": account,
                "amount": amount,
                "occurred_at": occurred_at,
                "description": description
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{kind} failed: {value}");
    value["id"].as_str().unwrap().to_owned()
}

async fn link(fin: &Fin, project: &str, transaction: &str) -> (StatusCode, Value) {
    fin.client
        .post(
            &ws_url(fin, &format!("/projects/{project}/transactions")),
            json!({ "transaction_id": transaction }),
        )
        .await
}

async fn linked(fin: &Fin, project: &str) -> Vec<Value> {
    let (status, value) = fin
        .client
        .get(&ws_url(fin, &format!("/projects/{project}/transactions")))
        .await;
    assert_eq!(status, StatusCode::OK, "list links failed: {value}");
    value["data"].as_array().unwrap().clone()
}

async fn economics(fin: &Fin, project: &str, query: &str) -> (StatusCode, Value) {
    fin.client
        .get(&ws_url(
            fin,
            &format!("/analytics/projects/{project}/economics{query}"),
        ))
        .await
}

async fn economics_ok(fin: &Fin, project: &str, query: &str) -> Value {
    let (status, value) = economics(fin, project, query).await;
    assert_eq!(status, StatusCode::OK, "economics failed: {value}");
    value
}

/// Línea de una divisa en la economía.
fn line<'a>(economics: &'a Value, currency: &str) -> &'a Value {
    economics["currencies"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["currency"] == currency)
        .unwrap_or_else(|| panic!("no {currency} line in {economics}"))
}

async fn entry(fin: &Fin, project: &str, started_at: &str, stopped_at: &str, billable: bool) {
    let (status, value) = fin
        .client
        .post(
            &ws_url(fin, "/time/entries"),
            json!({
                "project_id": project,
                "started_at": started_at,
                "stopped_at": stopped_at,
                "billable": billable
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "create entry failed: {value}");
}

async fn page(fin: &Fin, title: &str) -> String {
    let (status, value) = fin
        .client
        .post(&ws_url(fin, "/pages"), json!({ "title": title }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "create page failed: {value}");
    value["id"].as_str().unwrap().to_owned()
}

async fn mention(fin: &Fin, page: &str, target_type: &str, target_id: &str) -> (StatusCode, Value) {
    fin.client
        .patch(
            &ws_url(fin, &format!("/pages/{page}/blocks")),
            json!({ "operations": [{
                "op": "insert", "type": "mention",
                "content": { "target_type": target_type, "target_id": target_id }
            }] }),
        )
        .await
}

async fn manual_link(fin: &Fin, source: (&str, &str), target: (&str, &str)) -> (StatusCode, Value) {
    fin.client
        .post(
            &ws_url(fin, "/links"),
            json!({
                "source": { "type": source.0, "id": source.1 },
                "target": { "type": target.0, "id": target.1 }
            }),
        )
        .await
}

/// Títulos de los orígenes que enlazan a una entidad de cualquier tipo.
async fn backlink_titles(fin: &Fin, entity_type: &str, id: &str) -> Vec<String> {
    let (status, value) = fin
        .client
        .get(&ws_url(
            fin,
            &format!("/backlinks?type={entity_type}&id={id}"),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "backlinks failed: {value}");
    value["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["source_title"].as_str().unwrap().to_owned())
        .collect()
}

async fn link_rows(db: &PgPool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM project_transactions")
        .fetch_one(db)
        .await
        .unwrap()
}

// ------------------------------------------------------- vínculos por referencia

#[sqlx::test]
async fn transactions_are_linked_by_reference_once(db: PgPool) {
    let fin = Fin::new(&db, "links-4b@example.com").await;
    let web = project(&fin, "Web", None).await;
    let app = project(&fin, "App", None).await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let fee = movement_at(
        &fin,
        "income",
        &bank,
        "1000.00",
        "2026-02-01T10:00:00Z",
        "Fee",
    )
    .await;

    let (status, body) = link(&fin, &web, &fee).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["project_id"], web.as_str());
    assert_eq!(body["transaction"]["id"], fee.as_str());
    assert_eq!(body["transaction"]["title"], "Fee");
    assert_eq!(body["transaction"]["status"], "posted");
    assert_eq!(body["transaction"]["amounts"], json!(["1000.00 USD"]));
    assert_eq!(body["linked_by"], fin.session.user_id.as_str());

    // El mismo vínculo otra vez, o la misma transacción en otro proyecto: 409.
    let (status, body) = link(&fin, &web, &fee).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    let (status, body) = link(&fin, &app, &fee).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["details"]["project_id"], web.as_str());
    assert_eq!(link_rows(&db).await, 1);

    // Desconocida: 422 en `transaction_id` (convención de referencias del cuerpo).
    let (status, body) = link(&fin, &web, &Uuid::now_v7().to_string()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(body["error"]["details"]["fields"]["transaction_id"].is_string());

    // Proyecto inexistente: 404.
    let (status, _) = link(&fin, &Uuid::now_v7().to_string(), &fee).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Una reversión no se vincula; la transacción revertida sí.
    let cost = movement_at(&fin, "expense", &bank, "40", "2026-02-02T10:00:00Z", "Cost").await;
    let (status, reversal) = fin.reverse(&cost).await;
    assert_eq!(status, StatusCode::CREATED, "{reversal}");
    let reversal_id = reversal["id"].as_str().unwrap();
    let (status, body) = link(&fin, &web, reversal_id).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(
        body["error"]["details"]["fields"]["transaction_id"]
            .as_str()
            .unwrap()
            .contains("reversal")
    );
    let (status, body) = link(&fin, &web, &cost).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["transaction"]["status"], "reversed");

    let listed = linked(&fin, &web).await;
    assert_eq!(listed.len(), 2);
    assert_eq!(listed[0]["transaction"]["id"], fee.as_str());

    // Desvincular no toca la transacción y libera el vínculo.
    let unlink = ws_url(&fin, &format!("/projects/{web}/transactions/{fee}"));
    assert_eq!(fin.client.delete(&unlink).await.0, StatusCode::NO_CONTENT);
    assert_eq!(fin.client.delete(&unlink).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        fin.get(&format!("/transactions/{fee}")).await.0,
        StatusCode::OK
    );
    let (status, _) = link(&fin, &app, &fee).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(linked(&fin, &web).await.len(), 1);

    // Borrar el proyecto borra sus vínculos, nunca las transacciones.
    let (status, _) = fin
        .client
        .delete(&ws_url(&fin, &format!("/projects/{app}")))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(link_rows(&db).await, 1);
    assert_eq!(
        fin.get(&format!("/transactions/{fee}")).await.0,
        StatusCode::OK
    );
}

#[sqlx::test]
async fn linked_transactions_paginate_by_cursor(db: PgPool) {
    let fin = Fin::new(&db, "links-page@example.com").await;
    let web = project(&fin, "Web", None).await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    for day in 1..=3 {
        let id = movement_at(
            &fin,
            "income",
            &bank,
            "1",
            &format!("2026-03-0{day}T10:00:00Z"),
            "x",
        )
        .await;
        assert_eq!(link(&fin, &web, &id).await.0, StatusCode::CREATED);
    }
    let base = ws_url(&fin, &format!("/projects/{web}/transactions?limit=2"));
    let (_, first) = fin.client.get(&base).await;
    assert_eq!(first["data"].as_array().unwrap().len(), 2);
    let cursor = first["next_cursor"].as_str().unwrap();
    let (_, second) = fin.client.get(&format!("{base}&cursor={cursor}")).await;
    assert_eq!(second["data"].as_array().unwrap().len(), 1);
    assert!(second["next_cursor"].is_null());
}

// ------------------------------------------------------------------ economía

#[sqlx::test]
async fn reversing_a_linked_transaction_updates_economics_without_duplicates(db: PgPool) {
    let fin = Fin::new(&db, "reverse-4b@example.com").await;
    let web = project(&fin, "Web", None).await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let fee = movement_at(&fin, "income", &bank, "1000", "2026-02-01T10:00:00Z", "Fee").await;
    let cost = movement_at(
        &fin,
        "expense",
        &bank,
        "200",
        "2026-02-03T10:00:00Z",
        "Cost",
    )
    .await;
    link(&fin, &web, &fee).await;
    link(&fin, &web, &cost).await;

    let before = economics_ok(&fin, &web, WINDOW).await;
    assert_eq!(line(&before, "USD")["net"], "800.00");
    assert_eq!(before["transactions_counted"], 2);

    let (status, reversal) = fin.reverse(&cost).await;
    assert_eq!(status, StatusCode::CREATED, "{reversal}");

    let after = economics_ok(&fin, &web, WINDOW).await;
    let usd = line(&after, "USD");
    assert_eq!(usd["income"], "1000.00");
    assert_eq!(usd["expense"], "0.00");
    assert_eq!(usd["net"], "1000.00");
    assert_eq!(after["transactions_counted"], 1);
    assert_eq!(after["transactions_reversed"], 1);

    // Nada se duplicó: los mismos dos vínculos, uno ahora revertido, y la
    // reversión no está vinculada ni se puede vincular.
    assert_eq!(link_rows(&db).await, 2);
    let listed = linked(&fin, &web).await;
    assert_eq!(listed.len(), 2);
    let statuses: Vec<&str> = listed
        .iter()
        .map(|item| item["transaction"]["status"].as_str().unwrap())
        .collect();
    assert!(statuses.contains(&"reversed"));
    let (status, _) = link(&fin, &web, reversal["id"].as_str().unwrap()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn economics_values_hours_per_currency_without_mixing(db: PgPool) {
    let fin = Fin::new(&db, "math-4b@example.com").await;
    let web = project(&fin, "Web", Some(("50", "EUR"))).await;
    let usd = fin.account("USD bank", "bank", "USD", None).await;
    let usd_savings = fin.account("USD savings", "savings", "USD", None).await;
    let eur = fin.account("EUR bank", "bank", "EUR", None).await;
    let bob = fin.account("Cash", "cash", "BOB", Some("500")).await;

    let mut ids = vec![
        movement_at(
            &fin,
            "income",
            &usd,
            "1000.00",
            "2026-02-01T10:00:00Z",
            "Fee",
        )
        .await,
        movement_at(
            &fin,
            "expense",
            &usd,
            "250.00",
            "2026-02-02T10:00:00Z",
            "Hosting",
        )
        .await,
        movement_at(
            &fin,
            "income",
            &eur,
            "300",
            "2026-03-01T10:00:00Z",
            "EU fee",
        )
        .await,
        movement_at(&fin, "expense", &bob, "70", "2026-03-02T10:00:00Z", "Taxi").await,
        // Fuera de la ventana: no cuenta.
        movement_at(&fin, "income", &usd, "5000", "2025-12-31T23:59:59Z", "Old").await,
    ];
    // Una transferencia vinculada no es ingreso ni gasto.
    ids.push(
        fin.transfer(&usd, &usd_savings, "10").await["id"]
            .as_str()
            .unwrap()
            .to_owned(),
    );
    for id in &ids {
        let (status, body) = link(&fin, &web, id).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    // 2 h facturables y 2 h no facturables en la ventana; 1 h fuera.
    entry(
        &fin,
        &web,
        "2026-02-10T09:00:00Z",
        "2026-02-10T11:00:00Z",
        true,
    )
    .await;
    entry(
        &fin,
        &web,
        "2026-02-11T09:00:00Z",
        "2026-02-11T11:00:00Z",
        false,
    )
    .await;
    entry(
        &fin,
        &web,
        "2026-07-01T09:00:00Z",
        "2026-07-01T10:00:00Z",
        true,
    )
    .await;

    let result = economics_ok(&fin, &web, WINDOW).await;
    assert_eq!(result["from"], "2026-01-01");
    assert_eq!(result["to"], "2026-06-30");
    assert_eq!(result["hours_from"], "2026-01-01");
    assert_eq!(result["hours_to"], "2026-06-30");
    // La transferencia ocurrió hoy, fuera de la ventana; la antigua también queda fuera.
    assert_eq!(result["transactions_counted"], 4, "{result}");
    assert_eq!(
        result["currencies"].as_array().unwrap().len(),
        3,
        "one line per currency, never summed: {result}"
    );

    let usd_line = line(&result, "USD");
    assert_eq!(usd_line["income"], "1000.00");
    assert_eq!(usd_line["expense"], "250.00");
    assert_eq!(usd_line["net"], "750.00");
    assert_eq!(usd_line["net_per_hour"], "187.50");
    let eur_line = line(&result, "EUR");
    assert_eq!(eur_line["net"], "300.00");
    assert_eq!(eur_line["net_per_hour"], "75.00");
    let bob_line = line(&result, "BOB");
    assert_eq!(bob_line["income"], "0.00");
    assert_eq!(bob_line["net"], "-70.00");
    assert_eq!(bob_line["net_per_hour"], "-17.50");

    assert_eq!(result["hours"]["total_seconds"], 4 * 3600);
    assert_eq!(result["hours"]["billable_seconds"], 2 * 3600);
    assert_eq!(result["hours"]["total_hours"], "4.00");
    let labor = &result["labor_value"];
    assert_eq!(labor["currency"], "EUR");
    assert_eq!(labor["hourly_rate"], "50");
    assert_eq!(labor["total"], "200.00");
    assert_eq!(labor["billable"], "100.00");
    // El valor de las horas no se suma al neto EUR.
    assert_eq!(eur_line["net"], "300.00");

    // Sin ventana: todas las transacciones (también la antigua).
    let all_time = economics_ok(&fin, &web, "").await;
    assert!(all_time["from"].is_null() && all_time["to"].is_null());
    assert_eq!(all_time["transactions_counted"], 6, "{all_time}");
    assert_eq!(all_time["currencies"].as_array().unwrap().len(), 3);
    // La transferencia cuenta como vinculada, pero no mueve ingresos ni gastos.
    assert_eq!(line(&all_time, "USD")["income"], "6000.00");
    assert_eq!(line(&all_time, "USD")["expense"], "250.00");
}

#[sqlx::test]
async fn net_per_hour_is_null_without_hours_and_labor_without_rate(db: PgPool) {
    let fin = Fin::new(&db, "nohours-4b@example.com").await;
    let web = project(&fin, "Web", None).await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let fee = movement_at(&fin, "income", &bank, "100", "2026-02-01T10:00:00Z", "Fee").await;
    link(&fin, &web, &fee).await;

    let result = economics_ok(&fin, &web, WINDOW).await;
    assert!(line(&result, "USD")["net_per_hour"].is_null());
    assert_eq!(result["hours"]["total_seconds"], 0);
    assert!(result["labor_value"].is_null());

    // Un proyecto sin vínculos ni horas responde vacío, no 404.
    let empty = project(&fin, "Empty", Some(("10", "USD"))).await;
    let result = economics_ok(&fin, &empty, "").await;
    assert!(result["currencies"].as_array().unwrap().is_empty());
    assert_eq!(result["labor_value"]["total"], "0.00");
}

#[sqlx::test]
async fn the_default_hours_window_ends_today(db: PgPool) {
    let fin = Fin::new(&db, "window-4b@example.com").await;
    let web = project(&fin, "Web", Some(("30", "USD"))).await;
    let start = Utc::now() - Duration::days(2);
    entry(
        &fin,
        &web,
        &start.to_rfc3339(),
        &(start + Duration::hours(1)).to_rfc3339(),
        true,
    )
    .await;

    // «Hoy» lo decide el servidor al atender la petición. Si la prueba cruza la
    // medianoche, vale cualquiera de los dos días; el cálculo exacto con un reloj
    // fijo está en `tests/workspace_timezone.rs`.
    let before = Utc::now().date_naive();
    let result = economics_ok(&fin, &web, "").await;
    let after = Utc::now().date_naive();
    let hours_to = result["hours_to"].as_str().unwrap();
    let today = [before, after]
        .into_iter()
        .find(|day| day.to_string() == hours_to)
        .unwrap_or_else(|| panic!("hours_to {hours_to} is not today: {result}"));
    assert_eq!(
        result["hours_from"],
        (today - Duration::days(365)).to_string()
    );
    assert_eq!(result["timezone"], "UTC");
    assert_eq!(result["hours"]["total_seconds"], 3600);
    assert_eq!(result["labor_value"]["total"], "30.00");

    for (query, field) in [
        ("?from=2026-03-02&to=2026-03-01", "to"),
        ("?from=2024-01-01&to=2026-01-01", "to"),
        ("?from=2020-01-01", "from"),
    ] {
        let (status, body) = economics(&fin, &web, query).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{query}: {body}");
        assert!(
            body["error"]["details"]["fields"][field].is_string(),
            "{body}"
        );
    }
}

// --------------------------------------------------- aislamiento y roles

#[sqlx::test]
async fn economics_and_links_are_isolated_and_viewers_read(db: PgPool) {
    let alice = Fin::new(&db, "alice-4b@example.com").await;
    let bob = Fin::new(&db, "bob-4b@example.com").await;
    let bob_project = project(&bob, "Bob's", None).await;
    let bob_bank = bob.account("Bank", "bank", "USD", None).await;
    let bob_fee = movement_at(&bob, "income", &bob_bank, "10", "2026-02-01T10:00:00Z", "B").await;

    // El proyecto de otro workspace no existe para Alice.
    let alice_project = project(&alice, "Alice's", None).await;
    let (status, _) = economics(&alice, &bob_project, "").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = link(&alice, &bob_project, &bob_fee).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Una transacción de otro workspace se rechaza igual que una inexistente.
    let (status, body) = link(&alice, &alice_project, &bob_fee).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    // Con el workspace de Bob en el path, Alice no es miembro: 404.
    let foreign = alice.in_workspace(&bob.workspace_id);
    let (status, _) = economics(&foreign, &bob_project, "").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Un viewer de un workspace compartido lee, pero no vincula.
    let shared = create_shared(&db, &alice.session, "Team").await;
    let team = alice.in_workspace(&shared);
    let team_project = project(&team, "Team project", Some(("20", "USD"))).await;
    let team_bank = team.account("Bank", "bank", "USD", None).await;
    let team_fee = movement_at(
        &team,
        "income",
        &team_bank,
        "80",
        "2026-02-01T10:00:00Z",
        "T",
    )
    .await;
    assert_eq!(
        link(&team, &team_project, &team_fee).await.0,
        StatusCode::CREATED
    );

    let viewer_session = register(&db, "viewer-4b@example.com").await;
    invite_and_accept(
        &db,
        &alice.session,
        &shared,
        &viewer_session,
        "viewer-4b@example.com",
        "viewer",
    )
    .await;
    let viewer = Fin::new_from(&db, viewer_session, &shared);
    let result = economics_ok(&viewer, &team_project, WINDOW).await;
    assert_eq!(line(&result, "USD")["net"], "80.00");
    assert_eq!(linked(&viewer, &team_project).await.len(), 1);
    let (status, _) = link(&viewer, &team_project, &team_fee).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = viewer
        .client
        .delete(&ws_url(
            &viewer,
            &format!("/projects/{team_project}/transactions/{team_fee}"),
        ))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

// ---------------------------------------- proyecto de cada transacción

async fn lookup(fin: &Fin, ids: &[&str]) -> (StatusCode, Value) {
    fin.client
        .post(
            &ws_url(fin, "/project-transactions/lookup"),
            json!({ "transaction_ids": ids }),
        )
        .await
}

#[sqlx::test]
async fn the_lookup_returns_only_the_linked_transactions_of_the_workspace(db: PgPool) {
    let alice = Fin::new(&db, "alice-lookup@example.com").await;
    let bob = Fin::new(&db, "bob-lookup@example.com").await;
    let setup = async |fin: &Fin| {
        let project_id = project(fin, "P", None).await;
        let bank = fin.account("Bank", "bank", "USD", None).await;
        let linked_id = movement_at(fin, "income", &bank, "10", "2026-02-01T10:00:00Z", "a").await;
        let free = movement_at(fin, "expense", &bank, "1", "2026-02-01T10:00:00Z", "b").await;
        assert_eq!(
            link(fin, &project_id, &linked_id).await.0,
            StatusCode::CREATED
        );
        (project_id, linked_id, free)
    };
    let (alice_project, alice_linked, alice_free) = setup(&alice).await;
    let (_, bob_linked, _) = setup(&bob).await;

    let unknown = Uuid::now_v7().to_string();
    let (status, body) = lookup(
        &alice,
        &[
            &alice_linked,
            &alice_free,
            &bob_linked,
            &unknown,
            &alice_linked,
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body,
        json!([{ "transaction_id": alice_linked, "project_id": alice_project }])
    );
    assert_eq!(lookup(&alice, &[]).await.1, json!([]));
    // Bob no puede preguntar en el workspace de Alice.
    let intruder = bob.in_workspace(&alice.workspace_id);
    assert_eq!(
        lookup(&intruder, &[&alice_linked]).await.0,
        StatusCode::NOT_FOUND
    );

    let many: Vec<String> = (0..201).map(|_| Uuid::now_v7().to_string()).collect();
    let many: Vec<&str> = many.iter().map(String::as_str).collect();
    assert_eq!(lookup(&alice, &many[..200]).await.0, StatusCode::OK);
    let (status, body) = lookup(&alice, &many).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(
        lookup(&alice, &["nope"]).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[sqlx::test]
async fn a_viewer_can_look_up_transaction_projects(db: PgPool) {
    let owner = Fin::new(&db, "owner-lookup@example.com").await;
    let shared = create_shared(&db, &owner.session, "Team").await;
    let team = owner.in_workspace(&shared);
    let team_project = project(&team, "P", None).await;
    let bank = team.account("Bank", "bank", "USD", None).await;
    let fee = movement_at(&team, "income", &bank, "5", "2026-02-01T10:00:00Z", "x").await;
    assert_eq!(
        link(&team, &team_project, &fee).await.0,
        StatusCode::CREATED
    );
    let viewer_session = register(&db, "viewer-lookup@example.com").await;
    invite_and_accept(
        &db,
        &owner.session,
        &shared,
        &viewer_session,
        "viewer-lookup@example.com",
        "viewer",
    )
    .await;
    let viewer = Fin::new_from(&db, viewer_session, &shared);
    let (status, body) = lookup(&viewer, &[&fee]).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body[0]["project_id"], json!(team_project));
}

// ---------------------------------------- menciones, enlaces y backlinks

#[sqlx::test]
async fn mentions_and_links_to_foreign_entities_are_rejected(db: PgPool) {
    let alice = Fin::new(&db, "alice-m@example.com").await;
    let bob = Fin::new(&db, "bob-m@example.com").await;

    let bob_project = project(&bob, "Secret", None).await;
    let bob_task = task(&bob, &bob_project, "Secret task").await;
    let bob_bank = bob.account("Bob bank", "bank", "USD", None).await;
    let bob_fee = movement_at(&bob, "income", &bob_bank, "10", "2026-02-01T10:00:00Z", "B").await;

    let notes = page(&alice, "Notes").await;
    for (kind, id) in [
        ("project", &bob_project),
        ("task", &bob_task),
        ("finance_transaction", &bob_fee),
        ("finance_account", &bob_bank),
    ] {
        let (status, body) = mention(&alice, &notes, kind, id).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "mention {kind}: {body}");
        let (status, body) = manual_link(&alice, ("page", &notes), (kind, id)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "link {kind}: {body}");
        let (status, _) = alice
            .client
            .get(&ws_url(&alice, &format!("/backlinks?type={kind}&id={id}")))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "backlinks {kind}");
    }
    // Nada quedó escrito.
    let blocks: i64 = sqlx::query_scalar("SELECT count(*) FROM blocks")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(blocks, 0);

    // Las mismas operaciones en el propio workspace funcionan.
    let own_project = project(&alice, "Launch", None).await;
    let own_task = task(&alice, &own_project, "Write copy").await;
    let own_bank = alice.account("Alice bank", "bank", "USD", None).await;
    let own_fee = movement_at(
        &alice,
        "income",
        &own_bank,
        "10",
        "2026-02-01T10:00:00Z",
        "A",
    )
    .await;
    for (kind, id) in [
        ("project", &own_project),
        ("task", &own_task),
        ("finance_transaction", &own_fee),
    ] {
        let (status, body) = mention(&alice, &notes, kind, id).await;
        assert_eq!(status, StatusCode::OK, "mention {kind}: {body}");
    }
    let (status, body) =
        manual_link(&alice, ("page", &notes), ("finance_account", &own_bank)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    // Backlinks desde el lado de cada entidad: la página que la menciona.
    for (kind, id) in [
        ("project", &own_project),
        ("task", &own_task),
        ("finance_transaction", &own_fee),
        ("finance_account", &own_bank),
    ] {
        assert_eq!(
            backlink_titles(&alice, kind, id).await,
            vec!["Notes"],
            "{kind}"
        );
    }
    let (status, body) = alice
        .client
        .get(&ws_url(
            &alice,
            &format!("/backlinks?type=goal&id={own_project}"),
        ))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
}

#[sqlx::test]
async fn link_sources_resolve_titles_and_archived_state(db: PgPool) {
    let fin = Fin::new(&db, "sources-4b@example.com").await;
    let target = page(&fin, "Target").await;
    let launch = project(&fin, "Launch", None).await;
    let copy = task(&fin, &launch, "Write copy").await;
    let bank = fin.account("Main bank", "bank", "USD", None).await;
    let fee = movement_at(
        &fin,
        "income",
        &bank,
        "10",
        "2026-02-01T10:00:00Z",
        "Invoice 7",
    )
    .await;
    for source in [
        ("project", launch.as_str()),
        ("task", copy.as_str()),
        ("finance_transaction", fee.as_str()),
        ("finance_account", bank.as_str()),
    ] {
        let (status, body) = manual_link(&fin, source, ("page", &target)).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let mut titles = backlink_titles(&fin, "page", &target).await;
    titles.sort();
    assert_eq!(titles, ["Invoice 7", "Launch", "Main bank", "Write copy"]);

    // Un proyecto archivado y una cuenta archivada se ocultan; una transacción
    // revertida no cuenta como archivada.
    let (status, _) = fin
        .client
        .patch(
            &ws_url(&fin, &format!("/projects/{launch}")),
            json!({ "status": "archived" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = fin
        .patch(&format!("/accounts/{bank}"), json!({ "archived": true }))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = fin.reverse(&fee).await;
    assert_eq!(status, StatusCode::CREATED);
    let mut titles = backlink_titles(&fin, "page", &target).await;
    titles.sort();
    assert_eq!(titles, ["Invoice 7", "Write copy"]);
}

#[sqlx::test]
async fn the_cleanup_job_uses_the_full_registry(db: PgPool) {
    let fin = Fin::new(&db, "cleanup-4b@example.com").await;
    let notes = page(&fin, "Notes").await;
    let doomed = project(&fin, "Doomed", None).await;
    let kept = project(&fin, "Kept", None).await;
    assert_eq!(
        mention(&fin, &notes, "project", &kept).await.0,
        StatusCode::OK
    );
    let (status, _) = manual_link(&fin, ("page", &notes), ("project", &doomed)).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = fin
        .client
        .delete(&ws_url(&fin, &format!("/projects/{doomed}")))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let worker = Worker::new(db.clone()).register(
        pages_jobs::CLEANUP_LINKS,
        pages_jobs::cleanup_links_handler(link_targets()),
    );
    let now = Utc::now() + Duration::hours(2);
    schedule_once(&db, pages_jobs::CLEANUP_LINKS, now)
        .await
        .unwrap();
    let outcome = worker.run_once(now).await.unwrap();
    assert!(matches!(outcome, Outcome::Succeeded(_)), "{outcome:?}");

    let remaining: Vec<String> =
        sqlx::query_scalar("SELECT target_id::text FROM entity_links ORDER BY created_at")
            .fetch_all(&db)
            .await
            .unwrap();
    assert_eq!(remaining, vec![kept]);
}

#[sqlx::test]
async fn openapi_documents_the_phase_4b_routes(db: PgPool) {
    let (status, doc) = Client::new(&db).get("/api/v1/openapi.json").await;
    assert_eq!(status, StatusCode::OK);
    for path in [
        "/api/v1/workspaces/{workspace_id}/projects/{id}/transactions",
        "/api/v1/workspaces/{workspace_id}/projects/{id}/transactions/{transaction_id}",
        "/api/v1/workspaces/{workspace_id}/analytics/projects/{project_id}/economics",
        "/api/v1/workspaces/{workspace_id}/project-transactions/lookup",
        "/api/v1/workspaces/{workspace_id}/backlinks",
    ] {
        assert!(doc["paths"].get(path).is_some(), "{path} missing");
    }
    let economics = &doc["paths"]["/api/v1/workspaces/{workspace_id}/analytics/projects/{project_id}/economics"]
        ["get"];
    assert_eq!(economics["tags"], json!(["analytics"]));
    for schema in [
        "ProjectEconomicsView",
        "LinkedTransactionView",
        "TransactionSummary",
    ] {
        assert!(
            doc["components"]["schemas"].get(schema).is_some(),
            "{schema}"
        );
    }
}

//! Zona horaria del workspace (ADR 0012) contra PostgreSQL real: quién la cambia,
//! qué workspaces la heredan y cómo corta los días de los informes de Finance,
//! Analytics y Time Tracking.

mod common;
mod finance_common;

use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use common::*;
use finance_common::*;
use serde_json::{Value, json};
use speed_breaker::modules::analytics::application as analytics;
use sqlx::PgPool;

/// Gasto de las 23:30 del 31 de enero en Bolivia (03:30 UTC del 1 de febrero).
const LATE_JANUARY_IN_BOLIVIA: &str = "2026-01-31T23:30:00-04:00";
const LA_PAZ: &str = "America/La_Paz";

fn ws_url(workspace_id: &str) -> String {
    format!("/api/v1/workspaces/{workspace_id}")
}

/// Registra una cuenta con zona horaria y devuelve su sesión.
async fn register_in(db: &PgPool, email: &str, timezone: &str) -> Session {
    let (status, body) = Client::new(db)
        .post(
            "/api/v1/auth/register",
            json!({ "email": email, "password": PASSWORD, "display_name": "Test",
                    "timezone": timezone }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "register failed: {body}");
    assert_eq!(body["user"]["timezone"], timezone);
    Session {
        access: body["tokens"]["access_token"].as_str().unwrap().to_owned(),
        refresh: body["tokens"]["refresh_token"].as_str().unwrap().to_owned(),
        user_id: body["user"]["id"].as_str().unwrap().to_owned(),
    }
}

async fn workspace(db: &PgPool, session: &Session, workspace_id: &str) -> Value {
    let (status, body) = Client::with_token(db, &session.access)
        .get(&ws_url(workspace_id))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

/// Un workspace personal con la zona dada, preparado para Finance.
async fn fin_in(db: &PgPool, email: &str, timezone: &str) -> Fin {
    let fin = Fin::new(db, email).await;
    let (status, body) = fin
        .client
        .patch(&ws_url(&fin.workspace_id), json!({ "timezone": timezone }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["timezone"], timezone);
    fin
}

// ------------------------------------------------------- gestión de la zona

#[sqlx::test]
async fn new_workspaces_inherit_the_creators_timezone(db: PgPool) {
    let bolivian = register_in(&db, "tz-bolivia@example.com", LA_PAZ).await;
    let personal = personal_workspace_id(&db, &bolivian).await;
    assert_eq!(
        workspace(&db, &bolivian, &personal).await["timezone"],
        LA_PAZ
    );

    let shared = create_shared(&db, &bolivian, "Familia").await;
    assert_eq!(workspace(&db, &bolivian, &shared).await["timezone"], LA_PAZ);
    let (_, list) = Client::with_token(&db, &bolivian.access)
        .get("/api/v1/workspaces")
        .await;
    assert!(
        list["data"]
            .as_array()
            .unwrap()
            .iter()
            .all(|w| w["timezone"] == LA_PAZ),
        "{list}"
    );

    // Sin zona, UTC. Cambiar la propia zona mueve el workspace personal, no los compartidos.
    let plain = register(&db, "tz-plain@example.com").await;
    let plain_personal = personal_workspace_id(&db, &plain).await;
    let plain_shared = create_shared(&db, &plain, "Equipo").await;
    assert_eq!(
        workspace(&db, &plain, &plain_personal).await["timezone"],
        "UTC"
    );
    let (status, me) = Client::with_token(&db, &plain.access)
        .patch("/api/v1/users/me", json!({ "timezone": "Europe/Madrid" }))
        .await;
    assert_eq!(status, StatusCode::OK, "{me}");
    assert_eq!(
        workspace(&db, &plain, &plain_personal).await["timezone"],
        "Europe/Madrid"
    );
    assert_eq!(
        workspace(&db, &plain, &plain_shared).await["timezone"],
        "UTC"
    );
    // Un workspace compartido nuevo toma la zona actual del usuario.
    let later = create_shared(&db, &plain, "Otro").await;
    assert_eq!(
        workspace(&db, &plain, &later).await["timezone"],
        "Europe/Madrid"
    );

    // Una zona inexistente se rechaza también al registrarse y en el perfil.
    let (status, body) = Client::new(&db)
        .post(
            "/api/v1/auth/register",
            json!({ "email": "tz-bad@example.com", "password": PASSWORD,
                    "display_name": "Bad", "timezone": "Mars/Olympus_Mons" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, _) = Client::with_token(&db, &plain.access)
        .patch("/api/v1/users/me", json!({ "timezone": "Not/AZone" }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn changing_the_workspace_timezone_needs_admin(db: PgPool) {
    let owner = register(&db, "tz-owner@example.com").await;
    let admin = register(&db, "tz-admin@example.com").await;
    let editor = register(&db, "tz-editor@example.com").await;
    let viewer = register(&db, "tz-viewer@example.com").await;
    let ws = create_shared(&db, &owner, "Shared").await;
    invite_and_accept(&db, &owner, &ws, &admin, "tz-admin@example.com", "admin").await;
    invite_and_accept(&db, &owner, &ws, &editor, "tz-editor@example.com", "editor").await;
    invite_and_accept(&db, &owner, &ws, &viewer, "tz-viewer@example.com", "viewer").await;

    for session in [&viewer, &editor] {
        let (status, body) = Client::with_token(&db, &session.access)
            .patch(&ws_url(&ws), json!({ "timezone": LA_PAZ }))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    }
    assert_eq!(workspace(&db, &viewer, &ws).await["timezone"], "UTC");

    let (status, body) = Client::with_token(&db, &admin.access)
        .patch(&ws_url(&ws), json!({ "timezone": LA_PAZ }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["timezone"], LA_PAZ);
    assert_eq!(body["name"], "Shared", "the name does not change");
    assert_eq!(workspace(&db, &viewer, &ws).await["timezone"], LA_PAZ);

    // Nombre y zona juntos, o solo el nombre.
    let (status, body) = Client::with_token(&db, &owner.access)
        .patch(
            &ws_url(&ws),
            json!({ "name": "Casa", "timezone": "Europe/Madrid" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        (body["name"].as_str(), body["timezone"].as_str()),
        (Some("Casa"), Some("Europe/Madrid"))
    );
    let (_, body) = Client::with_token(&db, &owner.access)
        .patch(&ws_url(&ws), json!({ "name": "Hogar" }))
        .await;
    assert_eq!(body["timezone"], "Europe/Madrid");

    for bad in ["Mars/Olympus_Mons", "", "UTC+4; DROP TABLE workspaces"] {
        let (status, body) = Client::with_token(&db, &admin.access)
            .patch(&ws_url(&ws), json!({ "timezone": bad }))
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}: {body}");
        assert!(
            body["error"]["details"]["fields"]["timezone"].is_string(),
            "{body}"
        );
    }
    assert_eq!(
        workspace(&db, &owner, &ws).await["timezone"],
        "Europe/Madrid"
    );
}

// ------------------------------------------------------------ informes

struct LateExpense {
    fin: Fin,
    budget: String,
    project: String,
}

/// Un gasto de 50 USD a las 23:30 del 31 de enero (hora de Bolivia), en una
/// categoría con presupuesto mensual y vinculado a un proyecto.
async fn late_expense(db: &PgPool, email: &str, timezone: &str) -> LateExpense {
    let fin = fin_in(db, email, timezone).await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let food = fin.category("Food", "expense").await;
    let (status, budget) = fin
        .post(
            "/budgets",
            json!({ "category_id": food, "period": "monthly", "amount": "300", "currency": "USD" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{budget}");
    let (status, expense) = fin
        .post(
            "/transactions",
            json!({ "kind": "expense", "account_id": bank, "amount": "50",
                    "category_id": food, "occurred_at": LATE_JANUARY_IN_BOLIVIA }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{expense}");

    let base = ws_url(&fin.workspace_id);
    let (status, project) = fin
        .client
        .post(&format!("{base}/projects"), json!({ "name": "Web" }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{project}");
    let project = project["id"].as_str().unwrap().to_owned();
    let (status, link) = fin
        .client
        .post(
            &format!("{base}/projects/{project}/transactions"),
            json!({ "transaction_id": expense["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{link}");

    LateExpense {
        budget: budget["id"].as_str().unwrap().to_owned(),
        fin,
        project,
    }
}

impl LateExpense {
    async fn budget_spent(&self, at: &str) -> (String, Value) {
        let (status, body) = self
            .fin
            .get(&format!("/budgets/{}/status?at={at}", self.budget))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        (body["spent"].as_str().unwrap().to_owned(), body)
    }

    async fn economics(&self, query: &str) -> Value {
        let (status, body) = self
            .fin
            .client
            .get(&format!(
                "{}/analytics/projects/{}/economics{query}",
                ws_url(&self.fin.workspace_id),
                self.project
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }
}

#[sqlx::test]
async fn a_late_expense_counts_in_its_local_month(db: PgPool) {
    let bolivia = late_expense(&db, "tz-month-bo@example.com", LA_PAZ).await;
    let utc = late_expense(&db, "tz-month-utc@example.com", "UTC").await;
    let january = "?from=2026-01-01&to=2026-01-31";
    let february = "?from=2026-02-01&to=2026-02-28";

    // Presupuesto mensual.
    let (spent, status) = bolivia.budget_spent("2026-01-15T12:00:00Z").await;
    assert_eq!(spent, "50.00");
    assert_eq!(status["period_start"], "2026-01-01T04:00:00Z");
    assert_eq!(status["period_end"], "2026-02-01T04:00:00Z");
    assert_eq!(status["timezone"], LA_PAZ);
    assert_eq!(bolivia.budget_spent("2026-02-15T12:00:00Z").await.0, "0.00");
    let (spent, status) = utc.budget_spent("2026-01-15T12:00:00Z").await;
    assert_eq!(spent, "0.00");
    assert_eq!(status["period_start"], "2026-01-01T00:00:00Z");
    assert_eq!(status["timezone"], "UTC");
    assert_eq!(utc.budget_spent("2026-02-15T12:00:00Z").await.0, "50.00");

    // Cashflow por días locales.
    assert_eq!(
        bolivia.fin.cashflow(january).await.get("USD"),
        Some(&(dec("0"), dec("50")))
    );
    assert!(bolivia.fin.cashflow(february).await.is_empty());
    assert!(utc.fin.cashflow(january).await.is_empty());
    assert_eq!(
        utc.fin.cashflow(february).await.get("USD"),
        Some(&(dec("0"), dec("50")))
    );
    let (_, view) = bolivia.fin.get(&format!("/cashflow{january}")).await;
    assert_eq!(view["from"], "2026-01-01T04:00:00Z");
    assert_eq!(view["to"], "2026-02-01T04:00:00Z");
    assert_eq!(view["timezone"], LA_PAZ);
    // Un instante RFC 3339 sigue siendo un límite exacto, sin importar la zona.
    let exact = "?from=2026-02-01T03:00:00Z&to=2026-02-01T04:00:00Z";
    assert_eq!(
        utc.fin.cashflow(exact).await.get("USD"),
        Some(&(dec("0"), dec("50")))
    );
    let (status, body) = utc.fin.get("/cashflow?from=2026-02-02&to=2026-02-01").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, body) = utc.fin.get("/cashflow?from=yesterday").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // Economía del proyecto.
    let economics = bolivia.economics(january).await;
    assert_eq!(economics["transactions_counted"], 1, "{economics}");
    assert_eq!(economics["timezone"], LA_PAZ);
    assert_eq!(bolivia.economics(february).await["transactions_counted"], 0);
    assert_eq!(utc.economics(january).await["transactions_counted"], 0);
    let economics = utc.economics(february).await;
    assert_eq!(economics["transactions_counted"], 1, "{economics}");
    assert_eq!(economics["timezone"], "UTC");
}

#[sqlx::test]
async fn time_summary_days_follow_the_workspace_timezone(db: PgPool) {
    for (timezone, email, expected_days) in [
        (
            LA_PAZ,
            "tz-hours-bo@example.com",
            json!([
                { "date": "2026-01-30", "seconds": 1800 },
                { "date": "2026-01-31", "seconds": 1800 + 5400 }
            ]),
        ),
        (
            "UTC",
            "tz-hours-utc@example.com",
            json!([
                { "date": "2026-01-31", "seconds": 3600 },
                { "date": "2026-02-01", "seconds": 5400 }
            ]),
        ),
    ] {
        let fin = fin_in(&db, email, timezone).await;
        let base = ws_url(&fin.workspace_id);
        // 23:30 → 00:30 del 30 al 31 de enero en Bolivia (03:30 → 04:30 UTC).
        // 22:00 → 23:30 del 31 de enero en Bolivia (02:00 → 03:30 UTC del 1 de febrero).
        for (started_at, stopped_at) in [
            ("2026-01-30T23:30:00-04:00", "2026-01-31T00:30:00-04:00"),
            ("2026-01-31T22:00:00-04:00", "2026-01-31T23:30:00-04:00"),
        ] {
            let (status, body) = fin
                .client
                .post(
                    &format!("{base}/time/entries"),
                    json!({ "started_at": started_at, "stopped_at": stopped_at }),
                )
                .await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
        }

        let (status, summary) = fin
            .client
            .get(&format!(
                "{base}/time/summary?from=2026-01-30&to=2026-02-01"
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{summary}");
        assert_eq!(summary["timezone"], timezone);
        assert_eq!(summary["total_seconds"], 3600 + 5400);
        let days: Vec<Value> = summary["days"]
            .as_array()
            .unwrap()
            .iter()
            .map(|day| json!({ "date": day["date"], "seconds": day["seconds"] }))
            .collect();
        assert_eq!(Value::Array(days), expected_days, "{timezone}: {summary}");

        // El filtro por días del listado usa los mismos días locales.
        let (status, list) = fin
            .client
            .get(&format!(
                "{base}/time/entries?from=2026-01-31&to=2026-01-31"
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{list}");
        assert_eq!(list["data"].as_array().unwrap().len(), 1, "{list}");
        let started = list["data"][0]["started_at"].as_str().unwrap();
        let expected_start = if timezone == LA_PAZ {
            "2026-02-01T02:00:00Z"
        } else {
            "2026-01-31T03:30:00Z"
        };
        assert_eq!(started, expected_start, "{timezone}: {list}");
    }
}

#[sqlx::test]
async fn the_default_economics_window_ends_today_in_the_workspace_timezone(db: PgPool) {
    // 02:00 UTC del 15 de junio: en Bolivia todavía es el 14.
    let now: DateTime<Utc> = "2026-06-15T02:00:00Z".parse().unwrap();
    for (timezone, email, today) in [
        (LA_PAZ, "tz-today-bo@example.com", "2026-06-14"),
        ("UTC", "tz-today-utc@example.com", "2026-06-15"),
    ] {
        let fin = fin_in(&db, email, timezone).await;
        let base = ws_url(&fin.workspace_id);
        let (_, project) = fin
            .client
            .post(&format!("{base}/projects"), json!({ "name": "Web" }))
            .await;
        let project = project["id"].as_str().unwrap();
        // Una hora el 14 de junio a las 21:00 en Bolivia (01:00 UTC del 15).
        let (status, body) = fin
            .client
            .post(
                &format!("{base}/time/entries"),
                json!({ "project_id": project,
                        "started_at": "2026-06-14T21:00:00-04:00",
                        "stopped_at": "2026-06-14T22:00:00-04:00" }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");

        let view = analytics::project_economics_at(
            &db,
            fin.workspace_id.parse().unwrap(),
            project.parse().unwrap(),
            None,
            None,
            now,
        )
        .await
        .unwrap();
        let today = NaiveDate::parse_from_str(today, "%Y-%m-%d").unwrap();
        assert_eq!(view.hours_to, today, "{timezone}");
        assert_eq!(view.hours_from, today - chrono::Days::new(365));
        assert_eq!(view.timezone, timezone);
        assert_eq!(view.hours.total_seconds, 3600, "{timezone}");
    }
}

// ------------------------------------------------------------ migración

#[sqlx::test(migrations = false)]
async fn the_migration_backfills_personal_workspaces_from_their_owner(db: PgPool) {
    const VERSION: i64 = 20261205000100;
    let all = sqlx::migrate!("./migrations");
    let mut before = sqlx::migrate!("./migrations");
    before.migrations = all
        .migrations
        .iter()
        .filter(|migration| migration.version < VERSION)
        .cloned()
        .collect::<Vec<_>>()
        .into();
    before.run(&db).await.unwrap();

    for (id, email, timezone, kind) in [
        (
            "00000000-0000-7000-8000-000000000001",
            "bo@example.com",
            LA_PAZ,
            "personal",
        ),
        (
            "00000000-0000-7000-8000-000000000002",
            "odd@example.com",
            "Not/AZone",
            "personal",
        ),
        (
            "00000000-0000-7000-8000-000000000003",
            "bo@example.com",
            LA_PAZ,
            "shared",
        ),
    ] {
        if kind == "personal" {
            sqlx::query(
                "INSERT INTO users (id, email, display_name, timezone)
                 VALUES ($1::uuid, $2, 'T', $3)",
            )
            .bind(id)
            .bind(email)
            .bind(timezone)
            .execute(&db)
            .await
            .unwrap();
        }
        sqlx::query(
            "INSERT INTO workspaces (id, name, kind, created_by)
             SELECT $1::uuid, 'W', $2, u.id FROM users u WHERE u.email = $3",
        )
        .bind(id)
        .bind(kind)
        .bind(email)
        .execute(&db)
        .await
        .unwrap();
    }

    all.run(&db).await.unwrap();
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT id::text, timezone FROM workspaces ORDER BY id")
            .fetch_all(&db)
            .await
            .unwrap();
    let expected = [
        ("00000000-0000-7000-8000-000000000001", LA_PAZ),
        // Una zona que PostgreSQL no conoce no se copia.
        ("00000000-0000-7000-8000-000000000002", "UTC"),
        // Los compartidos existentes se quedan en UTC.
        ("00000000-0000-7000-8000-000000000003", "UTC"),
    ]
    .map(|(id, tz)| (id.to_owned(), tz.to_owned()));
    assert_eq!(rows, expected);
}

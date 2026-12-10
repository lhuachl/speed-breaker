//! Criterios de hecho de la Fase 3 (Finance) contra PostgreSQL real, a través
//! de la API: saldos, transferencias, cambios de divisa, reversiones, informes,
//! presupuestos, idempotencia, aislamiento entre workspaces y roles.

mod common;
mod finance_common;

use axum::http::{Method, StatusCode};
use common::*;
use finance_common::*;
use rust_decimal::Decimal;
use serde_json::{Value, json};
use speed_breaker::modules::finance::application as finance;
use sqlx::PgPool;
use uuid::Uuid;

// ---------------------------------------------------------------- cuentas

#[sqlx::test]
async fn accounts_report_their_balance_in_their_own_currency(db: PgPool) {
    let fin = Fin::new(&db, "fin-accounts@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", Some("100.00")).await;
    let card = fin.account("Card", "card", "USD", Some("40")).await;
    let cash = fin.account("Cash", "cash", "BOB", None).await;

    let (status, body) = fin.get(&format!("/accounts/{bank}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["balance"], "100.00");
    assert_eq!(body["currency"], "USD");
    assert_eq!(body["ledger_kind"], "asset");

    // Una tarjeta es un pasivo: su saldo positivo es deuda y resta en el patrimonio.
    let (_, card_body) = fin.get(&format!("/accounts/{card}")).await;
    assert_eq!(card_body["ledger_kind"], "liability");
    assert_eq!(card_body["balance"], "40.00");
    assert_eq!(fin.balance(&cash).await, Decimal::ZERO);

    let worth = fin.net_worth().await;
    assert_eq!(worth.get("USD"), Some(&dec("60")));

    // El saldo inicial no es ingreso.
    assert!(fin.cashflow("").await.is_empty());

    let (status, list) = fin.get("/accounts").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["data"].as_array().unwrap().len(), 3);
}

#[sqlx::test]
async fn an_account_with_movements_is_archived_not_deleted(db: PgPool) {
    let fin = Fin::new(&db, "fin-archive@example.com").await;
    let used = fin.account("Used", "bank", "USD", None).await;
    let empty = fin.account("Empty", "cash", "USD", None).await;
    fin.income(&used, "10").await;

    let (status, body) = fin.delete(&format!("/accounts/{used}")).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(
        body["error"]["message"]
            .as_str()
            .unwrap()
            .contains("archive")
    );

    let (status, body) = fin
        .patch(
            &format!("/accounts/{used}"),
            json!({ "archived": true, "name": "Old bank" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["archived_at"].is_string());
    assert_eq!(body["name"], "Old bank");

    // Archivada: no admite movimientos nuevos y desaparece del listado por defecto.
    let (status, _) = fin
        .post(
            "/transactions",
            json!({ "kind": "income", "account_id": used, "amount": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, list) = fin.get("/accounts").await;
    assert_eq!(list["data"].as_array().unwrap().len(), 1);
    let (_, list) = fin.get("/accounts?include_archived=true").await;
    assert_eq!(list["data"].as_array().unwrap().len(), 2);

    assert_eq!(
        fin.delete(&format!("/accounts/{empty}")).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        fin.get(&format!("/accounts/{empty}")).await.0,
        StatusCode::NOT_FOUND
    );
}

#[sqlx::test]
async fn amounts_are_strings_within_the_currency_scale(db: PgPool) {
    let fin = Fin::new(&db, "fin-amounts@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", None).await;

    for (amount, why) in [
        (json!("1.005"), "more decimals than USD allows"),
        (json!("0"), "zero"),
        (json!("-5"), "negative"),
        (json!(12.5), "a JSON number instead of a string"),
        (json!("1000000000000000"), "too large"),
    ] {
        let (status, body) = fin
            .post(
                "/transactions",
                json!({ "kind": "expense", "account_id": bank, "amount": amount }),
            )
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{why}: {body}");
        assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
    }

    let (status, body) = fin
        .post(
            "/transactions",
            json!({ "kind": "transfer", "account_id": bank, "amount": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(fin.all_transactions("").await.is_empty());
}

// ---------------------------------------------------------- movimientos

#[sqlx::test]
async fn income_and_expense_move_balances_and_cashflow(db: PgPool) {
    let fin = Fin::new(&db, "fin-flow@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let salary = fin.category("Salary", "income").await;
    let food = fin.category("Food", "expense").await;

    let income = fin
        .movement("income", &bank, "1000.00", Some(&salary))
        .await;
    fin.movement("expense", &bank, "120.50", Some(&food)).await;

    assert_eq!(income["kind"], "income");
    assert_eq!(income["status"], "posted");
    assert_eq!(income["category_id"], salary);
    assert_eq!(income["entries"].as_array().unwrap().len(), 2);
    assert!(
        imbalance_per_currency(&income)
            .values()
            .all(Decimal::is_zero)
    );

    assert_eq!(fin.balance(&bank).await, dec("879.50"));
    assert_eq!(
        fin.cashflow("").await.get("USD"),
        Some(&(dec("1000"), dec("120.50")))
    );

    // Una categoría de gastos no sirve para un ingreso.
    let (status, _) = fin
        .post(
            "/transactions",
            json!({ "kind": "income", "account_id": bank, "amount": "1", "category_id": food }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn a_transfer_never_changes_income_or_expense(db: PgPool) {
    let fin = Fin::new(&db, "fin-transfer@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let savings = fin.account("Savings", "savings", "USD", None).await;
    let card = fin.account("Card", "card", "USD", None).await;
    fin.income(&bank, "500").await;
    fin.expense(&card, "80").await;
    let before = fin.cashflow("").await;
    let worth_before = fin.net_worth().await;

    let transfer = fin.transfer(&bank, &savings, "200").await;
    // Pagar la tarjeta también es una transferencia: reduce deuda, no es gasto.
    fin.transfer(&bank, &card, "80").await;

    assert_eq!(transfer["kind"], "transfer");
    assert!(
        transfer["entries"]
            .as_array()
            .unwrap()
            .iter()
            .all(|entry| entry["ledger_kind"] == "asset")
    );
    assert_eq!(fin.cashflow("").await, before);
    assert_eq!(fin.net_worth().await, worth_before);
    assert_eq!(fin.balance(&bank).await, dec("220"));
    assert_eq!(fin.balance(&savings).await, dec("200"));
    assert_eq!(fin.balance(&card).await, Decimal::ZERO);

    let bob = fin.account("Bolivianos", "cash", "BOB", None).await;
    let (status, body) = fin
        .post(
            "/transfers",
            json!({ "from_account_id": bank, "to_account_id": bob, "amount": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, _) = fin
        .post(
            "/transfers",
            json!({ "from_account_id": bank, "to_account_id": bank, "amount": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn a_usd_to_bob_exchange_balances_per_currency_through_conversion_accounts(db: PgPool) {
    let fin = Fin::new(&db, "fin-fx@example.com").await;
    let usd = fin.account("Dollars", "bank", "USD", Some("500")).await;
    let bob = fin.account("Bolivianos", "cash", "BOB", None).await;
    let cashflow_before = fin.cashflow("").await;

    let exchange = fin.exchange(&usd, &bob, "100", "6.9").await;

    assert_eq!(exchange["kind"], "exchange");
    assert_eq!(exchange["fx_rate"], "6.9");
    let entries = exchange["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 4);
    let has = |kind: &str, side: &str, amount: &str, currency: &str| {
        entries.iter().any(|e| {
            e["ledger_kind"] == kind
                && e["side"] == side
                && e["amount"] == amount
                && e["currency"] == currency
        })
    };
    // Dr BOB 690 / Cr conversión-BOB 690 y Dr conversión-USD 100 / Cr USD 100.
    assert!(has("asset", "debit", "690.00", "BOB"));
    assert!(has("conversion", "credit", "690.00", "BOB"));
    assert!(has("conversion", "debit", "100.00", "USD"));
    assert!(has("asset", "credit", "100.00", "USD"));
    assert!(
        imbalance_per_currency(&exchange)
            .values()
            .all(Decimal::is_zero)
    );

    assert_eq!(fin.balance(&usd).await, dec("400"));
    assert_eq!(fin.balance(&bob).await, dec("690"));
    assert_eq!(fin.cashflow("").await, cashflow_before);

    let (status, _) = fin
        .post(
            "/exchanges",
            json!({ "from_account_id": usd, "to_account_id": usd, "from_amount": "1", "fx_rate": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let usd2 = fin.account("More dollars", "cash", "USD", None).await;
    let (status, _) = fin
        .post(
            "/exchanges",
            json!({ "from_account_id": usd, "to_account_id": usd2, "from_amount": "1", "fx_rate": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn the_net_worth_effect_of_an_exchange_depends_only_on_its_fx_rate(db: PgPool) {
    let fin = Fin::new(&db, "fin-fx-worth@example.com").await;
    let usd = fin.account("Dollars", "bank", "USD", Some("1000")).await;
    let bob = fin.account("Bolivianos", "cash", "BOB", None).await;

    // Los tipos registrados (que solo sirven para informes) no influyen en el cambio.
    let (status, _) = fin
        .post(
            "/exchange-rates",
            json!({ "base": "USD", "quote": "BOB", "rate": "7.5", "valid_at": "2026-01-01T00:00:00Z" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let mut previous = fin.net_worth().await;
    for (amount, rate) in [("100", "6.96"), ("33.33", "6.96"), ("10", "7.10")] {
        fin.exchange(&usd, &bob, amount, rate).await;
        let current = fin.net_worth().await;
        let delta = |code: &str| {
            current.get(code).copied().unwrap_or_default()
                - previous.get(code).copied().unwrap_or_default()
        };
        let expected_bob = (dec(amount) * dec(rate))
            .round_dp_with_strategy(2, rust_decimal::RoundingStrategy::MidpointAwayFromZero);
        assert_eq!(delta("USD"), -dec(amount));
        assert_eq!(delta("BOB"), expected_bob);
        previous = current;
    }

    // Convertido a USD con el mismo tipo del cambio, el patrimonio no cambia.
    let fin2 = Fin::new(&db, "fin-fx-worth-2@example.com").await;
    let usd = fin2.account("Dollars", "bank", "USD", Some("1000")).await;
    let bob = fin2.account("Bolivianos", "cash", "BOB", None).await;
    fin2.post(
        "/exchange-rates",
        json!({ "base": "USD", "quote": "BOB", "rate": "8", "valid_at": "2026-01-01T00:00:00Z" }),
    )
    .await;
    fin2.exchange(&usd, &bob, "250", "8").await;
    let (_, worth) = fin2.get("/net-worth?target=USD").await;
    assert_eq!(worth["conversion"]["total"], "1000.00", "{worth}");
    assert_eq!(worth["conversion"]["rates"][0]["inverse"], true);
}

#[sqlx::test]
async fn net_worth_conversion_reports_missing_rates_instead_of_guessing(db: PgPool) {
    let fin = Fin::new(&db, "fin-worth@example.com").await;
    fin.account("Dollars", "bank", "USD", Some("100")).await;
    fin.account("Bolivianos", "cash", "BOB", Some("690")).await;
    fin.account("Euros", "bank", "EUR", Some("50")).await;
    fin.post(
        "/exchange-rates",
        json!({ "base": "BOB", "quote": "USD", "rate": "0.144", "valid_at": "2026-01-01T00:00:00Z" }),
    )
    .await;

    let (status, worth) = fin.get("/net-worth?target=USD").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(worth["conversion"]["total"], Value::Null);
    assert_eq!(worth["conversion"]["missing_rates"], json!(["EUR"]));

    fin.post(
        "/exchange-rates",
        json!({ "base": "EUR", "quote": "USD", "rate": "1.1", "valid_at": "2026-01-01T00:00:00Z" }),
    )
    .await;
    let (_, worth) = fin.get("/net-worth?target=USD").await;
    // 100 + 690 × 0.144 + 50 × 1.1 = 254.36
    assert_eq!(worth["conversion"]["total"], "254.36", "{worth}");
    assert_eq!(worth["conversion"]["missing_rates"], json!([]));

    // Un tipo con vigencia futura no se usa hoy.
    let (_, worth) = fin
        .get("/net-worth?target=USD&at=2025-06-01T00:00:00Z")
        .await;
    assert!(worth["balances"].as_array().unwrap().is_empty());

    let (status, _) = fin.get("/net-worth?target=XXX").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

// --------------------------------------------------------------- reversión

#[sqlx::test]
async fn a_reversal_restores_balances_and_happens_only_once(db: PgPool) {
    let fin = Fin::new(&db, "fin-reverse@example.com").await;
    let usd = fin.account("Dollars", "bank", "USD", None).await;
    let bob = fin.account("Bolivianos", "cash", "BOB", None).await;
    let food = fin.category("Food", "expense").await;
    fin.income(&usd, "300").await;
    let worth_before = fin.net_worth().await;
    let cashflow_before = fin.cashflow("").await;
    let usd_before = fin.balance(&usd).await;

    let expense = fin.movement("expense", &usd, "45.10", Some(&food)).await;
    let exchange = fin.exchange(&usd, &bob, "100", "6.96").await;

    for original in [&expense, &exchange] {
        let id = original["id"].as_str().unwrap();
        let (status, reversal) = fin.reverse(id).await;
        assert_eq!(status, StatusCode::CREATED, "{reversal}");
        assert_eq!(reversal["kind"], "reversal");
        assert_eq!(reversal["reverses_id"], id);
        assert_eq!(reversal["category_id"], original["category_id"]);
        assert!(
            imbalance_per_currency(&reversal)
                .values()
                .all(Decimal::is_zero)
        );

        let (_, after) = fin.get(&format!("/transactions/{id}")).await;
        assert_eq!(after["status"], "reversed");
        assert_eq!(after["reversed_by_id"], reversal["id"]);

        // Una segunda vez es un conflicto; revertir la reversión también.
        assert_eq!(fin.reverse(id).await.0, StatusCode::CONFLICT);
        assert_eq!(
            fin.reverse(reversal["id"].as_str().unwrap()).await.0,
            StatusCode::CONFLICT
        );
    }

    assert_eq!(fin.balance(&usd).await, usd_before);
    assert_eq!(fin.balance(&bob).await, Decimal::ZERO);
    assert_eq!(fin.cashflow("").await, cashflow_before);
    let worth_after: Vec<_> = fin
        .net_worth()
        .await
        .into_iter()
        .filter(|(_, amount)| !amount.is_zero())
        .collect();
    assert_eq!(worth_after, worth_before.into_iter().collect::<Vec<_>>());

    // Sin cuerpo también funciona.
    let income = fin.income(&usd, "1").await;
    let (status, _, _) = fin
        .client
        .send_full(
            Method::POST,
            &fin.url(&format!(
                "/transactions/{}/reverse",
                income["id"].as_str().unwrap()
            )),
            None,
            &[],
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(
        fin.reverse(&Uuid::now_v7().to_string()).await.0,
        StatusCode::NOT_FOUND
    );
}

#[sqlx::test]
async fn patch_changes_metadata_but_never_amounts(db: PgPool) {
    let fin = Fin::new(&db, "fin-patch@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let food = fin.category("Food", "expense").await;
    let salary = fin.category("Salary", "income").await;
    let expense = fin.expense(&bank, "20").await;
    let id = expense["id"].as_str().unwrap();

    let (status, patched) = fin
        .patch(
            &format!("/transactions/{id}"),
            json!({
                "description": "Groceries",
                "note": "weekly",
                "category_id": food,
                "tags": ["home", " home ", "market"],
                "amount": "999"
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    assert_eq!(patched["description"], "Groceries");
    assert_eq!(patched["note"], "weekly");
    assert_eq!(patched["category_id"], food);
    assert_eq!(patched["tags"], json!(["home", "market"]));
    assert_eq!(patched["entries"], expense["entries"]);
    assert_eq!(fin.balance(&bank).await, dec("-20"));

    // `null` borra; un campo ausente no cambia.
    let (_, patched) = fin
        .patch(&format!("/transactions/{id}"), json!({ "note": null }))
        .await;
    assert_eq!(patched["note"], Value::Null);
    assert_eq!(patched["description"], "Groceries");

    let (status, _) = fin
        .patch(
            &format!("/transactions/{id}"),
            json!({ "category_id": salary }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let savings = fin.account("Savings", "savings", "USD", None).await;
    let transfer = fin.transfer(&bank, &savings, "1").await;
    let (status, _) = fin
        .patch(
            &format!("/transactions/{}", transfer["id"].as_str().unwrap()),
            json!({ "category_id": food }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

// ------------------------------------------------------------- listados

#[sqlx::test]
async fn transactions_can_be_filtered_and_paginated(db: PgPool) {
    let fin = Fin::new(&db, "fin-list@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let cash = fin.account("Cash", "cash", "USD", None).await;
    let food = fin.category("Food", "expense").await;
    for day in 1..=5 {
        let (status, body) = fin
            .post(
                "/transactions",
                json!({
                    "kind": "expense",
                    "account_id": bank,
                    "amount": format!("{day}"),
                    "category_id": food,
                    "occurred_at": format!("2026-11-0{day}T12:00:00Z")
                }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let (_, income) = fin
        .post(
            "/transactions",
            json!({ "kind": "income", "account_id": cash, "amount": "9", "occurred_at": "2026-11-10T00:00:00Z" }),
        )
        .await;
    assert_eq!(income["kind"], "income");

    // Paginación por cursor, más reciente primero.
    let (_, first) = fin.get("/transactions?limit=4").await;
    let first_page = first["data"].as_array().unwrap();
    assert_eq!(first_page.len(), 4);
    assert_eq!(first_page[0]["kind"], "income");
    let cursor = first["next_cursor"].as_str().unwrap();
    let (_, second) = fin
        .get(&format!("/transactions?limit=4&cursor={cursor}"))
        .await;
    assert_eq!(second["data"].as_array().unwrap().len(), 2);
    assert!(second["next_cursor"].is_null());

    let ascending = fin.all_transactions("?sort=occurred_at").await;
    assert_eq!(ascending[0]["occurred_at"], "2026-11-01T12:00:00Z");

    assert_eq!(
        fin.all_transactions(&format!("?account_id={cash}"))
            .await
            .len(),
        1
    );
    assert_eq!(
        fin.all_transactions(&format!("?category_id={food}"))
            .await
            .len(),
        5
    );
    assert_eq!(fin.all_transactions("?kind=expense").await.len(), 5);
    let ranged = fin
        .all_transactions("?from=2026-11-02T00:00:00Z&to=2026-11-04T00:00:00Z")
        .await;
    assert_eq!(ranged.len(), 2);

    for bad in [
        "?sort=amount",
        "?kind=bogus",
        "?limit=0",
        "?from=2026-11-05T00:00:00Z&to=2026-11-01T00:00:00Z",
    ] {
        assert_eq!(
            fin.get(&format!("/transactions{bad}")).await.0,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{bad}"
        );
    }

    let cashflow = fin
        .cashflow("?from=2026-11-01T00:00:00Z&to=2026-11-03T00:00:00Z")
        .await;
    assert_eq!(cashflow.get("USD"), Some(&(dec("0"), dec("3"))));
}

// ------------------------------------------------------- divisas y tipos

#[sqlx::test]
async fn workspaces_can_add_their_own_currencies(db: PgPool) {
    let fin = Fin::new(&db, "fin-currencies@example.com").await;
    let other = Fin::new(&db, "fin-currencies-other@example.com").await;

    let (status, hours) = fin
        .post(
            "/currencies",
            json!({ "code": "HOURS", "name": "Hours", "kind": "time", "scale": 2 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{hours}");
    assert_eq!(hours["custom"], true);

    let codes = |body: &Value| -> Vec<String> {
        body["data"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["code"].as_str().unwrap().to_owned())
            .collect()
    };
    let (_, mine) = fin.get("/currencies").await;
    assert_eq!(codes(&mine), vec!["USD", "EUR", "BOB", "HOURS"]);
    let (_, theirs) = other.get("/currencies").await;
    assert_eq!(codes(&theirs), vec!["USD", "EUR", "BOB"]);

    for (body, expected) in [
        (
            json!({ "code": "USD", "name": "Mine", "kind": "custom", "scale": 2 }),
            StatusCode::CONFLICT,
        ),
        (
            json!({ "code": "HOURS", "name": "Again", "kind": "time", "scale": 2 }),
            StatusCode::CONFLICT,
        ),
        (
            json!({ "code": "GBP", "name": "Pound", "kind": "fiat", "scale": 2 }),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
        (
            json!({ "code": "pts", "name": "Points", "kind": "custom", "scale": 0 }),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
        (
            json!({ "code": "PTS", "name": "Points", "kind": "custom", "scale": 19 }),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
    ] {
        assert_eq!(
            fin.post("/currencies", body.clone()).await.0,
            expected,
            "{body}"
        );
    }
    // Otro workspace puede usar el mismo código propio.
    assert_eq!(
        other
            .post(
                "/currencies",
                json!({ "code": "HOURS", "name": "Hours", "kind": "time", "scale": 0 })
            )
            .await
            .0,
        StatusCode::CREATED
    );

    // El tiempo no entra al ledger (ADR 0005); una divisa propia de otro tipo sí.
    let (status, _) = fin
        .post(
            "/accounts",
            json!({ "name": "Time", "kind": "other", "currency": "HOURS" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    fin.post(
        "/currencies",
        json!({ "code": "BTC", "name": "Bitcoin", "kind": "crypto", "scale": 8 }),
    )
    .await;
    let wallet = fin
        .account("Wallet", "wallet", "BTC", Some("0.00012345"))
        .await;
    let (_, body) = fin.get(&format!("/accounts/{wallet}")).await;
    assert_eq!(body["balance"], "0.00012345");
    // Una divisa ajena no es visible.
    let (status, _) = other
        .post(
            "/accounts",
            json!({ "name": "Wallet", "kind": "wallet", "currency": "BTC" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test]
async fn exchange_rates_are_explicit_and_validated(db: PgPool) {
    let fin = Fin::new(&db, "fin-rates@example.com").await;
    let body = json!({ "base": "USD", "quote": "BOB", "rate": "6.96", "valid_at": "2026-12-01T00:00:00Z" });
    let (status, rate) = fin.post("/exchange-rates", body.clone()).await;
    assert_eq!(status, StatusCode::CREATED, "{rate}");
    assert_eq!(rate["rate"], "6.96");
    assert_eq!(
        fin.post("/exchange-rates", body).await.0,
        StatusCode::CONFLICT
    );

    for bad in [
        json!({ "base": "USD", "quote": "USD", "rate": "1" }),
        json!({ "base": "USD", "quote": "XYZ", "rate": "1" }),
        json!({ "base": "USD", "quote": "EUR", "rate": "0" }),
    ] {
        assert_eq!(
            fin.post("/exchange-rates", bad.clone()).await.0,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{bad}"
        );
    }
    let (_, list) = fin.get("/exchange-rates?base=USD&quote=BOB").await;
    assert_eq!(list["data"].as_array().unwrap().len(), 1);
    let (_, list) = fin.get("/exchange-rates?base=EUR").await;
    assert!(list["data"].as_array().unwrap().is_empty());
}

// ---------------------------------------------------------- categorías

#[sqlx::test]
async fn categories_support_crud_and_unique_names(db: PgPool) {
    let fin = Fin::new(&db, "fin-categories@example.com").await;
    let food = fin.category("Food", "expense").await;
    fin.category("Food", "income").await;
    assert_eq!(
        fin.post("/categories", json!({ "name": "food", "kind": "expense" }))
            .await
            .0,
        StatusCode::CONFLICT
    );

    let (status, renamed) = fin
        .patch(
            &format!("/categories/{food}"),
            json!({ "name": "Groceries" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["name"], "Groceries");
    let (_, list) = fin.get("/categories?kind=expense").await;
    assert_eq!(list["data"].as_array().unwrap().len(), 1);

    // Borrarla deja sus transacciones sin categoría, sin tocar importes.
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let expense = fin.movement("expense", &bank, "5", Some(&food)).await;
    assert_eq!(
        fin.delete(&format!("/categories/{food}")).await.0,
        StatusCode::NO_CONTENT
    );
    let (_, after) = fin
        .get(&format!(
            "/transactions/{}",
            expense["id"].as_str().unwrap()
        ))
        .await;
    assert_eq!(after["category_id"], Value::Null);
    assert_eq!(after["entries"], expense["entries"]);
    assert_eq!(
        fin.get(&format!("/categories/{food}")).await.0,
        StatusCode::NOT_FOUND
    );
}

// --------------------------------------------------------- presupuestos

#[sqlx::test]
async fn budgets_compare_spending_with_the_plan(db: PgPool) {
    let fin = Fin::new(&db, "fin-budgets@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let food = fin.category("Food", "expense").await;
    let salary = fin.category("Salary", "income").await;

    let (status, budget) = fin
        .post(
            "/budgets",
            json!({ "category_id": food, "period": "monthly", "amount": "300", "currency": "USD" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{budget}");
    let id = budget["id"].as_str().unwrap();
    assert_eq!(budget["amount"], "300.00");

    let spend = |amount: &str, when: &str| json!({ "kind": "expense", "account_id": bank, "amount": amount, "category_id": food, "occurred_at": when });
    fin.post("/transactions", spend("120", "2026-11-03T10:00:00Z"))
        .await;
    let (_, big) = fin
        .post("/transactions", spend("200", "2026-11-20T10:00:00Z"))
        .await;
    fin.post("/transactions", spend("999", "2026-10-31T23:59:59Z"))
        .await;

    let status_url = format!("/budgets/{id}/status?at=2026-11-15T00:00:00Z");
    let (_, november) = fin.get(&status_url).await;
    assert_eq!(november["spent"], "320.00");
    assert_eq!(november["remaining"], "-20.00");
    assert_eq!(november["exceeded"], true);
    assert_eq!(november["period_start"], "2026-11-01T00:00:00Z");

    // Revertir un gasto lo descuenta del presupuesto.
    fin.reverse(big["id"].as_str().unwrap()).await;
    let (_, november) = fin.get(&status_url).await;
    assert_eq!(november["spent"], "120.00");
    assert_eq!(november["exceeded"], false);

    let (status, updated) = fin
        .patch(&format!("/budgets/{id}"), json!({ "amount": "100" }))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["amount"], "100.00");

    for bad in [
        json!({ "category_id": salary, "period": "monthly", "amount": "1", "currency": "USD" }),
        json!({ "category_id": food, "period": "daily", "amount": "1", "currency": "USD" }),
        json!({ "category_id": food, "period": "weekly", "amount": "1", "currency": "XYZ" }),
    ] {
        assert_eq!(
            fin.post("/budgets", bad.clone()).await.0,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{bad}"
        );
    }
    let duplicate =
        json!({ "category_id": food, "period": "monthly", "amount": "5", "currency": "USD" });
    assert_eq!(
        fin.post("/budgets", duplicate).await.0,
        StatusCode::CONFLICT
    );

    let (_, list) = fin.get(&format!("/budgets?category_id={food}")).await;
    assert_eq!(list["data"].as_array().unwrap().len(), 1);
    assert_eq!(
        fin.delete(&format!("/budgets/{id}")).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        fin.get(&format!("/budgets/{id}")).await.0,
        StatusCode::NOT_FOUND
    );
}

// ---------------------------------------------------------- idempotencia

#[sqlx::test]
async fn repeating_a_money_post_with_the_same_key_does_not_duplicate_it(db: PgPool) {
    let fin = Fin::new(&db, "fin-idem@example.com").await;
    let usd = fin.account("Dollars", "bank", "USD", Some("1000")).await;
    let usd2 = fin.account("Cash", "cash", "USD", None).await;
    let bob = fin.account("Bolivianos", "cash", "BOB", None).await;
    let target = fin.income(&usd, "1").await;
    let target_id = target["id"].as_str().unwrap().to_owned();

    let cases = [
        (
            "/transactions".to_owned(),
            json!({ "kind": "expense", "account_id": usd, "amount": "10" }),
        ),
        (
            "/transfers".to_owned(),
            json!({ "from_account_id": usd, "to_account_id": usd2, "amount": "10" }),
        ),
        (
            "/exchanges".to_owned(),
            json!({ "from_account_id": usd, "to_account_id": bob, "from_amount": "10", "fx_rate": "6.96" }),
        ),
        (
            format!("/transactions/{target_id}/reverse"),
            json!({ "note": "typo" }),
        ),
        (
            "/accounts".to_owned(),
            json!({ "name": "Idem", "kind": "cash", "currency": "USD", "opening_balance": "5" }),
        ),
    ];

    for (index, (path, body)) in cases.iter().enumerate() {
        let key = format!("idem-key-{index}");
        let transactions_before = fin.all_transactions("").await.len();
        let (first_status, first) = fin.post_with_key(path, body.clone(), &key).await;
        let (second_status, second) = fin.post_with_key(path, body.clone(), &key).await;
        assert_eq!(first_status, StatusCode::CREATED, "{path}: {first}");
        assert_eq!(second_status, StatusCode::CREATED, "{path}: {second}");
        assert_eq!(first, second, "{path}: the replay must be identical");
        assert_eq!(
            fin.all_transactions("").await.len(),
            transactions_before + 1,
            "{path}: exactly one transaction"
        );

        let mut other = body.clone();
        // Un campo que el endpoint conoce: los desconocidos se ignoran también en la huella.
        let field = if path == "/accounts" { "name" } else { "note" };
        other[field] = json!("a different request");
        let (status, error) = fin.post_with_key(path, other, &key).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{path}");
        assert_eq!(error["error"]["code"], "IDEMPOTENCY_KEY_REUSED");
    }

    let (_, accounts) = fin.get("/accounts").await;
    assert_eq!(accounts["data"].as_array().unwrap().len(), 4);
}

#[sqlx::test]
async fn concurrent_requests_with_the_same_key_create_one_transaction(db: PgPool) {
    let fin = Fin::new(&db, "fin-idem-race@example.com").await;
    let bank = fin.account("Bank", "bank", "USD", None).await;
    let body = json!({ "kind": "income", "account_id": bank, "amount": "77" });

    let requests = (0..6).map(|_| {
        let client = Client::with_token(&db, &fin.session.access);
        let url = fin.url("/transactions");
        let body = body.clone();
        tokio::spawn(async move {
            client
                .send_full(
                    Method::POST,
                    &url,
                    Some(body),
                    &[("Idempotency-Key", "race-1")],
                )
                .await
        })
    });
    let responses: Vec<_> = futures_join(requests.collect()).await;

    let ids: std::collections::BTreeSet<String> = responses
        .iter()
        .map(|(status, _, body)| {
            assert_eq!(*status, StatusCode::CREATED, "{body}");
            body["id"].as_str().unwrap().to_owned()
        })
        .collect();
    assert_eq!(ids.len(), 1);
    assert_eq!(fin.all_transactions("").await.len(), 1);
    assert_eq!(fin.balance(&bank).await, dec("77"));
}

async fn futures_join<T>(handles: Vec<tokio::task::JoinHandle<T>>) -> Vec<T> {
    let mut out = Vec::with_capacity(handles.len());
    for handle in handles {
        out.push(handle.await.expect("task"));
    }
    out
}

// ------------------------------------------------- aislamiento y roles

#[sqlx::test]
async fn another_user_cannot_see_or_touch_a_workspace_finances(db: PgPool) {
    let alice = Fin::new(&db, "fin-alice@example.com").await;
    let bob = Fin::new(&db, "fin-bob@example.com").await;
    let account = alice.account("Bank", "bank", "USD", Some("10")).await;
    let category = alice.category("Food", "expense").await;
    let expense = alice
        .movement("expense", &account, "1", Some(&category))
        .await;
    let tx = expense["id"].as_str().unwrap();
    let (_, budget) = alice
        .post(
            "/budgets",
            json!({ "category_id": category, "period": "monthly", "amount": "5", "currency": "USD" }),
        )
        .await;
    let budget = budget["id"].as_str().unwrap();

    // Bob apuntando al workspace de Alice: 404 en todas las rutas.
    let intruder = bob.in_workspace(&alice.workspace_id);
    let reads = [
        "/currencies".to_owned(),
        "/exchange-rates".to_owned(),
        "/accounts".to_owned(),
        format!("/accounts/{account}"),
        "/categories".to_owned(),
        format!("/categories/{category}"),
        "/transactions".to_owned(),
        format!("/transactions/{tx}"),
        "/budgets".to_owned(),
        format!("/budgets/{budget}"),
        format!("/budgets/{budget}/status"),
        "/cashflow".to_owned(),
        "/cashflow/monthly?from=2026-01&to=2026-12".to_owned(),
        "/net-worth".to_owned(),
    ];
    for path in &reads {
        assert_eq!(
            intruder.get(path).await.0,
            StatusCode::NOT_FOUND,
            "GET {path}"
        );
    }
    let writes = [
        (
            Method::POST,
            "/transactions".to_owned(),
            json!({ "kind": "income", "account_id": account, "amount": "1" }),
        ),
        (Method::POST, "/transfers".to_owned(), json!({})),
        (Method::POST, "/exchanges".to_owned(), json!({})),
        (
            Method::POST,
            format!("/transactions/{tx}/reverse"),
            json!({}),
        ),
        (
            Method::PATCH,
            format!("/transactions/{tx}"),
            json!({ "note": "x" }),
        ),
        (
            Method::POST,
            "/accounts".to_owned(),
            json!({ "name": "x", "kind": "bank", "currency": "USD" }),
        ),
        (
            Method::PATCH,
            format!("/accounts/{account}"),
            json!({ "archived": true }),
        ),
        (Method::DELETE, format!("/accounts/{account}"), Value::Null),
        (
            Method::POST,
            "/categories".to_owned(),
            json!({ "name": "x", "kind": "income" }),
        ),
        (
            Method::PATCH,
            format!("/categories/{category}"),
            json!({ "name": "x" }),
        ),
        (
            Method::DELETE,
            format!("/categories/{category}"),
            Value::Null,
        ),
        (Method::POST, "/budgets".to_owned(), json!({})),
        (
            Method::PATCH,
            format!("/budgets/{budget}"),
            json!({ "amount": "1" }),
        ),
        (Method::DELETE, format!("/budgets/{budget}"), Value::Null),
        (
            Method::POST,
            "/currencies".to_owned(),
            json!({ "code": "PTS", "name": "x", "kind": "custom", "scale": 0 }),
        ),
        (
            Method::POST,
            "/exchange-rates".to_owned(),
            json!({ "base": "USD", "quote": "EUR", "rate": "1" }),
        ),
    ];
    for (method, path, body) in &writes {
        let body = (!body.is_null()).then(|| body.clone());
        let (status, _) = intruder
            .client
            .send(method.clone(), &intruder.url(path), body)
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {path}");
    }

    // Tampoco desde su propio workspace con ids de Alice.
    assert_eq!(
        bob.get(&format!("/accounts/{account}")).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        bob.get(&format!("/transactions/{tx}")).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(bob.reverse(tx).await.0, StatusCode::NOT_FOUND);
    let (status, _) = bob
        .post(
            "/transactions",
            json!({ "kind": "income", "account_id": account, "amount": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Nada cambió en el workspace de Alice.
    assert_eq!(alice.balance(&account).await, dec("9"));
    assert_eq!(alice.all_transactions("").await.len(), 2);
}

#[sqlx::test]
async fn viewers_read_but_never_write_and_foreign_api_keys_are_forbidden(db: PgPool) {
    let owner_session = register(&db, "fin-owner@example.com").await;
    let viewer_session = register(&db, "fin-viewer@example.com").await;
    let team = create_shared(&db, &owner_session, "Team").await;
    invite_and_accept(
        &db,
        &owner_session,
        &team,
        &viewer_session,
        "fin-viewer@example.com",
        "viewer",
    )
    .await;

    let owner = Fin::new_from(&db, owner_session, &team);
    let viewer = Fin::new_from(&db, viewer_session, &team);
    let account = owner.account("Bank", "bank", "USD", Some("10")).await;

    assert_eq!(viewer.get("/accounts").await.0, StatusCode::OK);
    assert_eq!(
        viewer.get(&format!("/accounts/{account}")).await.0,
        StatusCode::OK
    );
    assert_eq!(viewer.get("/net-worth").await.0, StatusCode::OK);
    for (path, body) in [
        (
            "/transactions",
            json!({ "kind": "income", "account_id": account, "amount": "1" }),
        ),
        (
            "/accounts",
            json!({ "name": "x", "kind": "bank", "currency": "USD" }),
        ),
        ("/categories", json!({ "name": "x", "kind": "income" })),
        (
            "/currencies",
            json!({ "code": "PTS", "name": "x", "kind": "custom", "scale": 0 }),
        ),
    ] {
        assert_eq!(
            viewer.post(path, body).await.0,
            StatusCode::FORBIDDEN,
            "{path}"
        );
    }
    assert_eq!(
        viewer.delete(&format!("/accounts/{account}")).await.0,
        StatusCode::FORBIDDEN
    );

    // API key de editor: escribe en su workspace, 403 en otro.
    let (status, created) = owner
        .client
        .post(
            &format!("/api/v1/workspaces/{team}/api-keys"),
            json!({ "name": "bot", "role": "editor" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let bot = Client::with_token(&db, created["token"].as_str().unwrap());
    let (status, body) = bot
        .post(
            &owner.url("/transactions"),
            json!({ "kind": "income", "account_id": account, "amount": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    let personal = personal_workspace_id(&db, &owner.session).await;
    let (status, _) = bot
        .get(&format!("/api/v1/workspaces/{personal}/finance/accounts"))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = bot
        .post(
            &format!("/api/v1/workspaces/{personal}/finance/transactions"),
            json!({ "kind": "income", "account_id": account, "amount": "1" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

// ------------------------------------------------------------- fachada

#[sqlx::test]
async fn the_link_facade_only_sees_its_own_workspace(db: PgPool) {
    let fin = Fin::new(&db, "fin-facade@example.com").await;
    let other = Fin::new(&db, "fin-facade-other@example.com").await;
    let account = fin.account("Bank", "bank", "USD", None).await;
    let income = fin.income(&account, "12.5").await;
    let ws: Uuid = fin.workspace_id.parse().unwrap();
    let other_ws: Uuid = other.workspace_id.parse().unwrap();
    let tx: Uuid = income["id"].as_str().unwrap().parse().unwrap();
    let account: Uuid = account.parse().unwrap();

    let summary = finance::transaction_summary(&db, ws, tx)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(summary.title, "income");
    assert_eq!(summary.amounts, vec!["12.50 USD".to_owned()]);
    assert_eq!(summary.kind, finance::TransactionKind::Income);
    let account_summary = finance::account_summary(&db, ws, account)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(account_summary.name, "Bank");
    assert!(!account_summary.archived);

    assert!(
        finance::transaction_summary(&db, other_ws, tx)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        finance::account_summary(&db, other_ws, account)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        finance::transaction_summary(&db, ws, Uuid::now_v7())
            .await
            .unwrap()
            .is_none()
    );
}

#[sqlx::test]
async fn finance_routes_are_in_the_openapi_contract(db: PgPool) {
    let (status, doc) = Client::new(&db).get("/api/v1/openapi.json").await;
    assert_eq!(status, StatusCode::OK);
    let paths = doc["paths"].as_object().unwrap();
    for path in [
        "/api/v1/workspaces/{workspace_id}/finance/accounts",
        "/api/v1/workspaces/{workspace_id}/finance/transactions/{id}/reverse",
        "/api/v1/workspaces/{workspace_id}/finance/exchanges",
        "/api/v1/workspaces/{workspace_id}/finance/net-worth",
        "/api/v1/workspaces/{workspace_id}/finance/cashflow/monthly",
    ] {
        assert!(paths.contains_key(path), "missing {path}");
    }
}

#[sqlx::test]
async fn the_category_of_a_reversed_pair_is_frozen(db: PgPool) {
    let fin = Fin::new(&db, "fin-frozen@example.com").await;
    let usd = fin.account("Dollars", "bank", "USD", None).await;
    let food = fin.category("Food", "expense").await;
    let travel = fin.category("Travel", "expense").await;
    fin.income(&usd, "500").await;
    let expense = fin.movement("expense", &usd, "100", Some(&food)).await;
    let id = expense["id"].as_str().unwrap();
    let (_, reversal) = fin.reverse(id).await;
    let reversal_id = reversal["id"].as_str().unwrap();

    for target in [id, reversal_id] {
        let (status, body) = fin
            .patch(
                &format!("/transactions/{target}"),
                json!({ "category_id": travel }),
            )
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        // Las notas siguen siendo editables.
        let (status, _) = fin
            .patch(&format!("/transactions/{target}"), json!({ "note": "ok" }))
            .await;
        assert_eq!(status, StatusCode::OK);
    }
}

#[sqlx::test]
async fn nul_characters_are_a_validation_error_not_a_server_error(db: PgPool) {
    let fin = Fin::new(&db, "fin-nul@example.com").await;
    let (status, body) = fin
        .post(
            "/categories",
            json!({ "name": "a\u{0}b", "kind": "expense" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
}

// ------------------------------------------------------------ serie mensual

#[sqlx::test]
async fn the_monthly_series_cuts_months_in_the_workspace_time_zone(db: PgPool) {
    let fin = Fin::new(&db, "fin-monthly@example.com").await;
    let (status, _) = fin
        .client
        .patch(
            &format!("/api/v1/workspaces/{}", fin.workspace_id),
            json!({ "timezone": "America/La_Paz" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let bank = fin.account("Bank", "bank", "USD", Some("1000")).await;
    let cash = fin.account("Cash", "cash", "BOB", Some("1000")).await;

    let movement = async |kind: &str, account: &str, amount: &str, at: &str| {
        let (status, body) = fin
            .post(
                "/transactions",
                json!({ "kind": kind, "account_id": account, "amount": amount, "occurred_at": at }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        body["id"].as_str().unwrap().to_owned()
    };
    // 31/01 23:30 en La Paz (UTC-4) ya es febrero en UTC, pero cuenta en enero.
    movement("income", &bank, "100.10", "2026-02-01T03:30:00Z").await;
    // La medianoche local del 1 de febrero (04:00Z) es el primer instante de febrero.
    movement("expense", &bank, "30", "2026-02-01T04:00:00Z").await;
    movement("income", &cash, "70", "2026-03-10T12:00:00Z").await;
    movement("expense", &bank, "0.15", "2026-01-15T12:00:00Z").await;
    // Fuera del rango por ambos lados.
    movement("income", &bank, "999", "2026-01-01T03:59:59Z").await;
    movement("income", &bank, "999", "2026-04-01T04:00:00Z").await;
    // Una reversión resta en el mes de la original; una transferencia no cuenta.
    let undone = movement("expense", &bank, "55", "2026-03-05T12:00:00Z").await;
    assert_eq!(fin.reverse(&undone).await.0, StatusCode::CREATED);
    let other = fin.account("Other", "bank", "USD", None).await;
    fin.transfer(&bank, &other, "10").await;

    let (status, body) = fin.get("/cashflow/monthly?from=2026-01&to=2026-03").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["timezone"], "America/La_Paz");
    assert_eq!(body["from"], "2026-01");
    assert_eq!(body["to"], "2026-03");
    let line = |currency: &str, income: &str, expense: &str, net: &str| json!({ "currency": currency, "income": income, "expense": expense, "net": net });
    assert_eq!(
        body["months"],
        json!([
            { "month": "2026-01", "currencies": [line("USD", "100.10", "0.15", "99.95")] },
            { "month": "2026-02", "currencies": [line("USD", "0.00", "30.00", "-30.00")] },
            { "month": "2026-03", "currencies": [
                line("BOB", "70.00", "0.00", "70.00"),
                line("USD", "0.00", "0.00", "0.00"),
            ] },
        ])
    );
    assert_eq!(
        body["totals"],
        json!([
            line("BOB", "70.00", "0.00", "70.00"),
            line("USD", "100.10", "30.15", "69.95"),
        ])
    );
    // Los totales de la serie coinciden con el informe del mismo periodo.
    let (status, ranged) = fin.get("/cashflow?from=2026-01-01&to=2026-03-31").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ranged["currencies"], body["totals"]);
}

#[sqlx::test]
async fn the_monthly_series_lists_every_month_and_validates_the_range(db: PgPool) {
    let fin = Fin::new(&db, "fin-monthly-range@example.com").await;
    let (status, body) = fin.get("/cashflow/monthly?from=2025-02&to=2027-01").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let months = body["months"].as_array().unwrap();
    assert_eq!(months.len(), 24);
    assert_eq!(months[0]["month"], "2025-02");
    assert_eq!(months[23]["month"], "2027-01");
    assert!(months.iter().all(|m| m["currencies"] == json!([])));
    assert_eq!(body["totals"], json!([]));

    for query in [
        "",
        "?from=2026-01",
        "?to=2026-01",
        "?from=2026-02&to=2026-01",
        "?from=2025-01&to=2027-01",
        "?from=2026-13&to=2026-12",
        "?from=2026-01-01&to=2026-12-31",
        "?from=0001-01&to=9999-12",
    ] {
        let (status, body) = fin.get(&format!("/cashflow/monthly{query}")).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{query}: {body}");
        assert_eq!(body["error"]["code"], "VALIDATION_FAILED");
    }
}

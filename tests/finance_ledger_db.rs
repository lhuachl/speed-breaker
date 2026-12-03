//! Invariantes del ledger en PostgreSQL (ADR 0003), probadas con SQL directo:
//! aunque alguien se salte la aplicación, la base no acepta asientos
//! descuadrados, no deja editar ni borrar asientos y solo deja cambiar
//! metadatos de una transacción registrada.

mod common;
mod finance_common;

use finance_common::*;
use sqlx::PgPool;
use uuid::Uuid;

/// Workspace con una cuenta USD que tiene un ingreso. Devuelve
/// `(workspace, cuenta contable de la cuenta, cuenta de ingresos, transacción)`.
async fn ledger(db: &PgPool, email: &str) -> (Uuid, Uuid, Uuid, Uuid) {
    let fin = Fin::new(db, email).await;
    let account = fin.account("Bank", "bank", "USD", None).await;
    let income = fin.income(&account, "10").await;
    let entries = income["entries"].as_array().unwrap();
    let ledger_of = |kind: &str| -> Uuid {
        entries
            .iter()
            .find(|entry| entry["ledger_kind"] == kind)
            .unwrap()["ledger_account_id"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap()
    };
    (
        fin.workspace_id.parse().unwrap(),
        ledger_of("asset"),
        ledger_of("income"),
        income["id"].as_str().unwrap().parse().unwrap(),
    )
}

fn db_message(err: sqlx::Error) -> String {
    err.as_database_error()
        .map(|db| db.message().to_owned())
        .unwrap_or_else(|| err.to_string())
}

async fn insert_header(conn: &mut sqlx::PgConnection, ws: Uuid, id: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO transactions (id, workspace_id, kind, occurred_at) VALUES ($1, $2, 'income', now())",
    )
    .bind(id)
    .bind(ws)
    .execute(conn)
    .await
    .map(|_| ())
}

async fn insert_entry(
    conn: &mut sqlx::PgConnection,
    ws: Uuid,
    transaction: Uuid,
    account: Uuid,
    side: &str,
    amount: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO ledger_entries (id, workspace_id, transaction_id, ledger_account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6::numeric, 'USD')",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .bind(transaction)
    .bind(account)
    .bind(side)
    .bind(amount)
    .execute(conn)
    .await
    .map(|_| ())
}

#[sqlx::test]
async fn posted_ledger_entries_cannot_be_updated_or_deleted(db: PgPool) {
    let (ws, _, _, tx) = ledger(&db, "db-immutable@example.com").await;

    let update = sqlx::query("UPDATE ledger_entries SET amount = 1 WHERE transaction_id = $1")
        .bind(tx)
        .execute(&db)
        .await
        .unwrap_err();
    assert!(db_message(update).contains("immutable"));

    let delete = sqlx::query("DELETE FROM ledger_entries WHERE workspace_id = $1")
        .bind(ws)
        .execute(&db)
        .await
        .unwrap_err();
    assert!(db_message(delete).contains("immutable"));

    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM ledger_entries WHERE transaction_id = $1")
            .bind(tx)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(count, 2);
}

#[sqlx::test]
async fn an_unbalanced_transaction_fails_at_commit(db: PgPool) {
    let (ws, asset, income, _) = ledger(&db, "db-unbalanced@example.com").await;

    let mut tx = db.begin().await.unwrap();
    let id = Uuid::now_v7();
    insert_header(&mut tx, ws, id).await.unwrap();
    insert_entry(&mut tx, ws, id, asset, "debit", "10")
        .await
        .unwrap();
    // Cada sentencia pasa: la comprobación es diferida hasta el commit.
    insert_entry(&mut tx, ws, id, income, "credit", "9.99")
        .await
        .unwrap();
    let err = tx.commit().await.unwrap_err();
    assert!(db_message(err).contains("unbalanced"));

    // Cuadrar en total no basta: tiene que cuadrar en cada divisa.
    sqlx::query(
        "INSERT INTO ledger_accounts (id, workspace_id, kind, currency, name) VALUES ($1, $2, 'asset', 'BOB', 'bob')",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .execute(&db)
    .await
    .unwrap();
    let bob: Uuid = sqlx::query_scalar(
        "SELECT id FROM ledger_accounts WHERE workspace_id = $1 AND currency = 'BOB'",
    )
    .bind(ws)
    .fetch_one(&db)
    .await
    .unwrap();
    let mut tx = db.begin().await.unwrap();
    let id = Uuid::now_v7();
    insert_header(&mut tx, ws, id).await.unwrap();
    insert_entry(&mut tx, ws, id, asset, "debit", "10")
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO ledger_entries (id, workspace_id, transaction_id, ledger_account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, 'credit', 10, 'BOB')",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .bind(id)
    .bind(bob)
    .execute(&mut *tx)
    .await
    .unwrap();
    assert!(db_message(tx.commit().await.unwrap_err()).contains("unbalanced"));

    // Un asiento con la divisa equivocada para su cuenta ni siquiera entra.
    let mut tx = db.begin().await.unwrap();
    let id = Uuid::now_v7();
    insert_header(&mut tx, ws, id).await.unwrap();
    let wrong = sqlx::query(
        "INSERT INTO ledger_entries (id, workspace_id, transaction_id, ledger_account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, 'debit', 10, 'BOB')",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .bind(id)
    .bind(asset)
    .execute(&mut *tx)
    .await;
    assert!(wrong.is_err());
}

#[sqlx::test]
async fn a_balanced_raw_insert_commits_but_a_header_needs_entries(db: PgPool) {
    let (ws, asset, income, _) = ledger(&db, "db-balanced@example.com").await;

    let mut tx = db.begin().await.unwrap();
    let id = Uuid::now_v7();
    insert_header(&mut tx, ws, id).await.unwrap();
    insert_entry(&mut tx, ws, id, asset, "debit", "3.5")
        .await
        .unwrap();
    insert_entry(&mut tx, ws, id, income, "credit", "3.5")
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let mut tx = db.begin().await.unwrap();
    insert_header(&mut tx, ws, Uuid::now_v7()).await.unwrap();
    assert!(db_message(tx.commit().await.unwrap_err()).contains("at least two"));
}

#[sqlx::test]
async fn entries_cannot_be_added_to_an_existing_transaction(db: PgPool) {
    let (ws, asset, income, tx_id) = ledger(&db, "db-late-entries@example.com").await;

    let mut tx = db.begin().await.unwrap();
    let err = insert_entry(&mut tx, ws, tx_id, asset, "debit", "5")
        .await
        .unwrap_err();
    assert!(db_message(err).contains("together with their transaction"));
    drop(tx);

    // Ni siquiera dos asientos que cuadran entre sí.
    let mut tx = db.begin().await.unwrap();
    assert!(
        insert_entry(&mut tx, ws, tx_id, income, "credit", "5")
            .await
            .is_err()
    );
}

#[sqlx::test]
async fn only_metadata_of_a_posted_transaction_can_change(db: PgPool) {
    let (ws, _, _, tx) = ledger(&db, "db-metadata@example.com").await;

    sqlx::query(
        "UPDATE transactions SET note = 'ok', description = 'ok', tags = '{a}' WHERE id = $1",
    )
    .bind(tx)
    .execute(&db)
    .await
    .unwrap();

    for change in [
        "occurred_at = occurred_at - interval '1 day'",
        "kind = 'expense'",
        "workspace_id = gen_random_uuid()",
        "status = 'posted', created_at = now() - interval '1 day'",
    ] {
        let err = sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE transactions SET {change} WHERE id = $1"
        )))
        .bind(tx)
        .execute(&db)
        .await
        .unwrap_err();
        assert!(
            db_message(err).contains("only metadata"),
            "{change} must be rejected"
        );
    }

    let delete = sqlx::query("DELETE FROM transactions WHERE id = $1")
        .bind(tx)
        .execute(&db)
        .await
        .unwrap_err();
    assert!(db_message(delete).contains("cannot be deleted"));

    // Marcarla revertida sin una reversión falla al hacer commit.
    let mut conn = db.begin().await.unwrap();
    sqlx::query("UPDATE transactions SET status = 'reversed' WHERE id = $1")
        .bind(tx)
        .execute(&mut *conn)
        .await
        .unwrap();
    assert!(db_message(conn.commit().await.unwrap_err()).contains("without a reversal"));

    let still: String = sqlx::query_scalar("SELECT status FROM transactions WHERE id = $1")
        .bind(tx)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(still, "posted");
    let _ = ws;
}

#[sqlx::test]
async fn a_reversed_transaction_cannot_go_back_to_posted(db: PgPool) {
    let fin = Fin::new(&db, "db-reversed@example.com").await;
    let account = fin.account("Bank", "bank", "USD", None).await;
    let income = fin.income(&account, "10").await;
    let id = income["id"].as_str().unwrap();
    let (status, _) = fin.reverse(id).await;
    assert_eq!(status.as_u16(), 201);

    let err = sqlx::query("UPDATE transactions SET status = 'posted' WHERE id = $1::uuid")
        .bind(id)
        .execute(&db)
        .await
        .unwrap_err();
    assert!(db_message(err).contains("posted to reversed"));

    // Una segunda reversión directa en SQL choca con UNIQUE (reverses_id).
    let err = sqlx::query(
        "INSERT INTO transactions (id, workspace_id, kind, occurred_at, reverses_id)
         VALUES (gen_random_uuid(), $1::uuid, 'reversal', now(), $2::uuid)",
    )
    .bind(&fin.workspace_id)
    .bind(id)
    .execute(&db)
    .await
    .unwrap_err();
    assert_eq!(
        err.as_database_error().and_then(|e| e.code()).as_deref(),
        Some("23505")
    );
}

#[sqlx::test]
async fn deleting_a_workspace_still_cascades_through_the_ledger(db: PgPool) {
    let (ws, _, _, _) = ledger(&db, "db-cascade@example.com").await;

    sqlx::query("DELETE FROM workspaces WHERE id = $1")
        .bind(ws)
        .execute(&db)
        .await
        .unwrap();
    let left: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM ledger_entries WHERE workspace_id = $1)
              + (SELECT count(*) FROM transactions WHERE workspace_id = $1)",
    )
    .bind(ws)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(left, 0);
}

#[sqlx::test]
async fn ledger_accounts_only_use_currencies_visible_in_their_workspace(db: PgPool) {
    let (ws, asset, _, _) = ledger(&db, "db-currency@example.com").await;
    let other = Fin::new(&db, "db-currency-other@example.com").await;
    other
        .post(
            "/currencies",
            serde_json::json!({ "code": "PTS", "name": "Points", "kind": "custom", "scale": 0 }),
        )
        .await;

    let err = sqlx::query(
        "INSERT INTO ledger_accounts (id, workspace_id, kind, currency, name) VALUES ($1, $2, 'asset', 'PTS', 'x')",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .execute(&db)
    .await
    .unwrap_err();
    assert!(db_message(err).contains("unknown currency"));

    let err = sqlx::query("UPDATE ledger_accounts SET currency = 'EUR' WHERE id = $1")
        .bind(asset)
        .execute(&db)
        .await
        .unwrap_err();
    assert!(db_message(err).contains("immutable"));
}

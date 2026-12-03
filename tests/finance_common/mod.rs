//! Atajos de las pruebas de Finance sobre el router real: un workspace con su
//! cliente y operaciones de alto nivel (cuentas, movimientos, saldos, informes).
#![allow(dead_code)]

use std::str::FromStr;

use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::common::{Client, Session, personal_workspace_id, register};

pub fn dec(raw: &str) -> Decimal {
    Decimal::from_str(raw).unwrap_or_else(|_| panic!("not a decimal: {raw}"))
}

/// Un usuario con su workspace personal y un cliente autenticado.
pub struct Fin {
    pub db: PgPool,
    pub session: Session,
    pub workspace_id: String,
    pub client: Client,
}

impl Fin {
    pub async fn new(db: &PgPool, email: &str) -> Self {
        let session = register(db, email).await;
        let workspace_id = personal_workspace_id(db, &session).await;
        let client = Client::with_token(db, &session.access);
        Self {
            db: db.clone(),
            session,
            workspace_id,
            client,
        }
    }

    /// Mismo usuario sobre otro workspace suyo.
    pub fn in_workspace(&self, workspace_id: &str) -> Self {
        Self {
            db: self.db.clone(),
            session: Session {
                access: self.session.access.clone(),
                refresh: self.session.refresh.clone(),
                user_id: self.session.user_id.clone(),
            },
            workspace_id: workspace_id.to_owned(),
            client: Client::with_token(&self.db, &self.session.access),
        }
    }

    pub fn url(&self, suffix: &str) -> String {
        format!("/api/v1/workspaces/{}/finance{suffix}", self.workspace_id)
    }

    pub async fn get(&self, suffix: &str) -> (StatusCode, Value) {
        self.client.get(&self.url(suffix)).await
    }

    pub async fn post(&self, suffix: &str, body: Value) -> (StatusCode, Value) {
        self.client.post(&self.url(suffix), body).await
    }

    pub async fn post_with_key(&self, suffix: &str, body: Value, key: &str) -> (StatusCode, Value) {
        let (status, _, value) = self
            .client
            .send_full(
                Method::POST,
                &self.url(suffix),
                Some(body),
                &[("Idempotency-Key", key)],
            )
            .await;
        (status, value)
    }

    pub async fn patch(&self, suffix: &str, body: Value) -> (StatusCode, Value) {
        self.client.patch(&self.url(suffix), body).await
    }

    pub async fn delete(&self, suffix: &str) -> (StatusCode, Value) {
        self.client.delete(&self.url(suffix)).await
    }

    /// Crea una cuenta y devuelve su id.
    pub async fn account(
        &self,
        name: &str,
        kind: &str,
        currency: &str,
        opening: Option<&str>,
    ) -> String {
        let mut body = json!({ "name": name, "kind": kind, "currency": currency });
        if let Some(amount) = opening {
            body["opening_balance"] = json!(amount);
        }
        let (status, value) = self.post("/accounts", body).await;
        assert_eq!(
            status,
            StatusCode::CREATED,
            "create account failed: {value}"
        );
        value["id"].as_str().unwrap().to_owned()
    }

    pub async fn category(&self, name: &str, kind: &str) -> String {
        let (status, value) = self
            .post("/categories", json!({ "name": name, "kind": kind }))
            .await;
        assert_eq!(
            status,
            StatusCode::CREATED,
            "create category failed: {value}"
        );
        value["id"].as_str().unwrap().to_owned()
    }

    pub async fn income(&self, account: &str, amount: &str) -> Value {
        self.movement("income", account, amount, None).await
    }

    pub async fn expense(&self, account: &str, amount: &str) -> Value {
        self.movement("expense", account, amount, None).await
    }

    pub async fn movement(
        &self,
        kind: &str,
        account: &str,
        amount: &str,
        category: Option<&str>,
    ) -> Value {
        let mut body = json!({ "kind": kind, "account_id": account, "amount": amount });
        if let Some(category) = category {
            body["category_id"] = json!(category);
        }
        let (status, value) = self.post("/transactions", body).await;
        assert_eq!(status, StatusCode::CREATED, "{kind} failed: {value}");
        value
    }

    pub async fn transfer(&self, from: &str, to: &str, amount: &str) -> Value {
        let (status, value) = self
            .post(
                "/transfers",
                json!({ "from_account_id": from, "to_account_id": to, "amount": amount }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "transfer failed: {value}");
        value
    }

    pub async fn exchange(&self, from: &str, to: &str, amount: &str, rate: &str) -> Value {
        let (status, value) = self
            .post(
                "/exchanges",
                json!({
                    "from_account_id": from,
                    "to_account_id": to,
                    "from_amount": amount,
                    "fx_rate": rate
                }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "exchange failed: {value}");
        value
    }

    pub async fn reverse(&self, transaction: &str) -> (StatusCode, Value) {
        self.post(&format!("/transactions/{transaction}/reverse"), json!({}))
            .await
    }

    /// Saldo de una cuenta, como decimal.
    pub async fn balance(&self, account: &str) -> Decimal {
        let (status, value) = self.get(&format!("/accounts/{account}")).await;
        assert_eq!(status, StatusCode::OK, "get account failed: {value}");
        dec(value["balance"].as_str().unwrap())
    }

    /// Cashflow por divisa: `(ingresos, gastos)`.
    pub async fn cashflow(
        &self,
        query: &str,
    ) -> std::collections::BTreeMap<String, (Decimal, Decimal)> {
        let (status, value) = self.get(&format!("/cashflow{query}")).await;
        assert_eq!(status, StatusCode::OK, "cashflow failed: {value}");
        value["currencies"]
            .as_array()
            .unwrap()
            .iter()
            .map(|line| {
                (
                    line["currency"].as_str().unwrap().to_owned(),
                    (
                        dec(line["income"].as_str().unwrap()),
                        dec(line["expense"].as_str().unwrap()),
                    ),
                )
            })
            .collect()
    }

    /// Patrimonio por divisa.
    pub async fn net_worth(&self) -> std::collections::BTreeMap<String, Decimal> {
        let (status, value) = self.get("/net-worth").await;
        assert_eq!(status, StatusCode::OK, "net worth failed: {value}");
        value["balances"]
            .as_array()
            .unwrap()
            .iter()
            .map(|line| {
                (
                    line["currency"].as_str().unwrap().to_owned(),
                    dec(line["amount"].as_str().unwrap()),
                )
            })
            .collect()
    }

    /// Todas las transacciones (recorre todas las páginas).
    pub async fn all_transactions(&self, query: &str) -> Vec<Value> {
        let mut all = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let separator = if query.is_empty() { "?" } else { "&" };
            let url = match &cursor {
                None => format!("/transactions{query}{separator}limit=100"),
                Some(c) => format!("/transactions{query}{separator}limit=100&cursor={c}"),
            };
            let (status, value) = self.get(&url).await;
            assert_eq!(status, StatusCode::OK, "list transactions failed: {value}");
            all.extend(value["data"].as_array().unwrap().iter().cloned());
            match value["next_cursor"].as_str() {
                Some(next) => cursor = Some(next.to_owned()),
                None => return all,
            }
        }
    }
}

/// Débitos menos créditos por divisa de una transacción (debe ser cero).
pub fn imbalance_per_currency(transaction: &Value) -> std::collections::BTreeMap<String, Decimal> {
    let mut totals = std::collections::BTreeMap::new();
    for entry in transaction["entries"].as_array().unwrap() {
        let amount = dec(entry["amount"].as_str().unwrap());
        assert!(
            amount > Decimal::ZERO,
            "entry amounts are positive: {entry}"
        );
        let signed = if entry["side"] == "debit" {
            amount
        } else {
            -amount
        };
        *totals
            .entry(entry["currency"].as_str().unwrap().to_owned())
            .or_insert(Decimal::ZERO) += signed;
    }
    totals
}

impl Fin {
    /// Usuario ya registrado sobre un workspace concreto.
    pub fn new_from(db: &PgPool, session: Session, workspace_id: &str) -> Self {
        let client = Client::with_token(db, &session.access);
        Self {
            db: db.clone(),
            session,
            workspace_id: workspace_id.to_owned(),
            client,
        }
    }
}

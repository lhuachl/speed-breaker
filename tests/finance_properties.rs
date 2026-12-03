//! Propiedades del ledger con secuencias aleatorias de operaciones (proptest)
//! contra la API y PostgreSQL reales.
//!
//! Para cualquier secuencia válida de ingresos, gastos, transferencias, cambios
//! de divisa y reversiones:
//!
//! - cada transacción cuadra (débitos = créditos) en cada divisa;
//! - el saldo de cada cuenta es la suma de sus asientos y coincide con un modelo
//!   en memoria;
//! - el flujo de caja y el patrimonio por divisa coinciden con el modelo y entre
//!   sí: patrimonio = ingresos − gastos + neto de los cambios de divisa.
//!
//! Las operaciones inválidas que genera la estrategia (divisas cruzadas en una
//! transferencia, una segunda reversión...) deben rechazarse sin dejar rastro.
//!
//! Los casos se generan con un `TestRunner` determinista y se ejecutan en la
//! prueba asíncrona; si uno falla, el mensaje incluye la secuencia completa.

mod common;
mod finance_common;

use std::collections::BTreeMap;

use axum::http::StatusCode;
use common::{Session, create_shared, register};
use finance_common::*;
use proptest::collection::vec;
use proptest::prelude::*;
use proptest::strategy::ValueTree;
use proptest::test_runner::TestRunner;
use rust_decimal::{Decimal, RoundingStrategy};
use serde_json::json;
use sqlx::PgPool;

const CASES: usize = 40;

/// Cuentas de cada caso: `(nombre, tipo, divisa, es pasivo)`.
const ACCOUNTS: [(&str, &str, &str, bool); 4] = [
    ("USD bank", "bank", "USD", false),
    ("USD card", "card", "USD", true),
    ("BOB cash", "cash", "BOB", false),
    ("EUR savings", "savings", "EUR", false),
];

#[derive(Debug, Clone)]
enum Op {
    Income {
        account: usize,
        cents: i64,
    },
    Expense {
        account: usize,
        cents: i64,
    },
    Transfer {
        from: usize,
        to: usize,
        cents: i64,
    },
    Exchange {
        from: usize,
        to: usize,
        cents: i64,
        rate_micros: i64,
    },
    Reverse {
        pick: usize,
    },
}

fn op() -> impl Strategy<Value = Op> {
    let account = 0..ACCOUNTS.len();
    let cents = 1i64..1_000_000;
    prop_oneof![
        3 => (account.clone(), cents.clone()).prop_map(|(account, cents)| Op::Income { account, cents }),
        3 => (account.clone(), cents.clone()).prop_map(|(account, cents)| Op::Expense { account, cents }),
        2 => (account.clone(), account.clone(), cents.clone())
            .prop_map(|(from, to, cents)| Op::Transfer { from, to, cents }),
        2 => (account.clone(), account, cents, 1i64..20_000_000)
            .prop_map(|(from, to, cents, rate_micros)| Op::Exchange { from, to, cents, rate_micros }),
        2 => (0usize..64).prop_map(|pick| Op::Reverse { pick }),
    ]
}

/// Efecto de una transacción en el modelo.
#[derive(Debug, Clone, Default)]
struct Effect {
    /// Débitos menos créditos por cuenta (índice en `ACCOUNTS`).
    accounts: Vec<(usize, Decimal)>,
    /// Ingreso y gasto por divisa.
    income: Vec<(&'static str, Decimal)>,
    expense: Vec<(&'static str, Decimal)>,
    /// Neto que entra (+) o sale (−) por cambios de divisa, por divisa.
    exchanged: Vec<(&'static str, Decimal)>,
}

impl Effect {
    fn negated(&self) -> Self {
        let neg =
            |items: &[(&'static str, Decimal)]| items.iter().map(|(c, a)| (*c, -*a)).collect();
        Self {
            accounts: self.accounts.iter().map(|(i, a)| (*i, -*a)).collect(),
            income: neg(&self.income),
            expense: neg(&self.expense),
            exchanged: neg(&self.exchanged),
        }
    }
}

#[derive(Debug)]
struct Posted {
    id: String,
    effect: Effect,
    is_reversal: bool,
    reversed: bool,
}

#[derive(Debug, Default)]
struct Model {
    debit_balance: [Decimal; ACCOUNTS.len()],
    income: BTreeMap<&'static str, Decimal>,
    expense: BTreeMap<&'static str, Decimal>,
    exchanged: BTreeMap<&'static str, Decimal>,
    posted: Vec<Posted>,
}

impl Model {
    fn apply(&mut self, effect: &Effect) {
        for (index, amount) in &effect.accounts {
            self.debit_balance[*index] += *amount;
        }
        for (currency, amount) in &effect.income {
            *self.income.entry(currency).or_default() += *amount;
        }
        for (currency, amount) in &effect.expense {
            *self.expense.entry(currency).or_default() += *amount;
        }
        for (currency, amount) in &effect.exchanged {
            *self.exchanged.entry(currency).or_default() += *amount;
        }
    }

    fn record(&mut self, id: &str, effect: Effect, is_reversal: bool) {
        self.apply(&effect);
        self.posted.push(Posted {
            id: id.to_owned(),
            effect,
            is_reversal,
            reversed: false,
        });
    }
}

fn money(cents: i64) -> Decimal {
    Decimal::new(cents, 2)
}

fn currency(index: usize) -> &'static str {
    ACCOUNTS[index].2
}

/// Ejecuta una operación contra la API y la aplica al modelo si debe aceptarse.
async fn run_op(fin: &Fin, ids: &[String], model: &mut Model, op: &Op) {
    match *op {
        Op::Income { account, cents } | Op::Expense { account, cents } => {
            let income = matches!(op, Op::Income { .. });
            let kind = if income { "income" } else { "expense" };
            let amount = money(cents);
            let (status, body) = fin
                .post(
                    "/transactions",
                    json!({ "kind": kind, "account_id": ids[account], "amount": amount.to_string() }),
                )
                .await;
            assert_eq!(status, StatusCode::CREATED, "{op:?}: {body}");
            let code = currency(account);
            let effect = Effect {
                accounts: vec![(account, if income { amount } else { -amount })],
                income: if income { vec![(code, amount)] } else { vec![] },
                expense: if income { vec![] } else { vec![(code, amount)] },
                exchanged: vec![],
            };
            model.record(body["id"].as_str().unwrap(), effect, false);
        }
        Op::Transfer { from, to, cents } => {
            let amount = money(cents);
            let (status, body) = fin
                .post(
                    "/transfers",
                    json!({ "from_account_id": ids[from], "to_account_id": ids[to], "amount": amount.to_string() }),
                )
                .await;
            if from == to || currency(from) != currency(to) {
                assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{op:?}: {body}");
                return;
            }
            assert_eq!(status, StatusCode::CREATED, "{op:?}: {body}");
            let effect = Effect {
                accounts: vec![(to, amount), (from, -amount)],
                ..Effect::default()
            };
            model.record(body["id"].as_str().unwrap(), effect, false);
        }
        Op::Exchange {
            from,
            to,
            cents,
            rate_micros,
        } => {
            let amount = money(cents);
            let rate = Decimal::new(rate_micros, 6);
            let (status, body) = fin
                .post(
                    "/exchanges",
                    json!({
                        "from_account_id": ids[from],
                        "to_account_id": ids[to],
                        "from_amount": amount.to_string(),
                        "fx_rate": rate.to_string()
                    }),
                )
                .await;
            let to_amount =
                (amount * rate).round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero);
            if from == to || currency(from) == currency(to) || to_amount.is_zero() {
                assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{op:?}: {body}");
                return;
            }
            assert_eq!(status, StatusCode::CREATED, "{op:?}: {body}");
            assert_eq!(dec(body["fx_rate"].as_str().unwrap()), rate);
            let effect = Effect {
                accounts: vec![(to, to_amount), (from, -amount)],
                exchanged: vec![(currency(to), to_amount), (currency(from), -amount)],
                ..Effect::default()
            };
            model.record(body["id"].as_str().unwrap(), effect, false);
        }
        Op::Reverse { pick } => {
            if model.posted.is_empty() {
                return;
            }
            let index = pick % model.posted.len();
            let target = &model.posted[index];
            let (status, body) = fin.reverse(&target.id).await;
            if target.is_reversal || target.reversed {
                assert_eq!(status, StatusCode::CONFLICT, "{op:?}: {body}");
                return;
            }
            assert_eq!(status, StatusCode::CREATED, "{op:?}: {body}");
            let effect = target.effect.negated();
            model.posted[index].reversed = true;
            model.record(body["id"].as_str().unwrap(), effect, true);
        }
    }
}

/// Comprueba todas las propiedades contra el estado de la API.
async fn check(fin: &Fin, ids: &[String], model: &Model) {
    let transactions = fin.all_transactions("").await;
    assert_eq!(transactions.len(), model.posted.len());

    // 1. Cada transacción cuadra en cada divisa.
    for transaction in &transactions {
        assert!(
            imbalance_per_currency(transaction)
                .values()
                .all(Decimal::is_zero),
            "unbalanced: {transaction}"
        );
    }

    // 2. Saldo de cada cuenta = suma de sus asientos = modelo.
    for (index, id) in ids.iter().enumerate() {
        let from_entries: Decimal = transactions
            .iter()
            .flat_map(|t| t["entries"].as_array().unwrap().iter())
            .filter(|entry| entry["account_id"] == id.as_str())
            .map(|entry| {
                let amount = dec(entry["amount"].as_str().unwrap());
                if entry["side"] == "debit" {
                    amount
                } else {
                    -amount
                }
            })
            .sum();
        let natural = |debit_balance: Decimal| {
            if ACCOUNTS[index].3 {
                -debit_balance
            } else {
                debit_balance
            }
        };
        let reported = fin.balance(id).await;
        assert_eq!(
            reported,
            natural(from_entries),
            "account {index} vs its entries"
        );
        assert_eq!(
            reported,
            natural(model.debit_balance[index]),
            "account {index} vs model"
        );
    }

    // 3. Flujo de caja y patrimonio por divisa, y su relación.
    let cashflow = fin.cashflow("").await;
    let worth = fin.net_worth().await;
    for code in ["USD", "BOB", "EUR"] {
        let income = model.income.get(code).copied().unwrap_or_default();
        let expense = model.expense.get(code).copied().unwrap_or_default();
        let (api_income, api_expense) = cashflow.get(code).copied().unwrap_or_default();
        assert_eq!(
            (api_income, api_expense),
            (income, expense),
            "cashflow {code}"
        );

        let expected_worth: Decimal = ACCOUNTS
            .iter()
            .enumerate()
            .filter(|(_, account)| account.2 == code)
            .map(|(index, _)| model.debit_balance[index])
            .sum();
        let api_worth = worth.get(code).copied().unwrap_or_default();
        assert_eq!(api_worth, expected_worth, "net worth {code}");

        let exchanged = model.exchanged.get(code).copied().unwrap_or_default();
        assert_eq!(
            api_worth,
            api_income - api_expense + exchanged,
            "worth = income - expense + fx ({code})"
        );
    }
}

#[sqlx::test]
async fn random_operation_sequences_keep_the_ledger_consistent(db: PgPool) {
    let owner = register(&db, "fin-properties@example.com").await;
    let mut runner = TestRunner::deterministic();
    let strategy = vec(op(), 1..16);

    for case in 0..CASES {
        let ops = strategy
            .new_tree(&mut runner)
            .expect("generate case")
            .current();
        let workspace = create_shared(&db, &owner, &format!("Case {case}")).await;
        let fin = Fin::new_from(
            &db,
            Session {
                access: owner.access.clone(),
                refresh: owner.refresh.clone(),
                user_id: owner.user_id.clone(),
            },
            &workspace,
        );
        let case_ops = ops.clone();
        let run = async move {
            let mut ids = Vec::new();
            for (name, kind, code, _) in ACCOUNTS {
                ids.push(fin.account(name, kind, code, None).await);
            }
            let mut model = Model::default();
            for op in &case_ops {
                run_op(&fin, &ids, &mut model, op).await;
            }
            check(&fin, &ids, &model).await;
        };
        // Si algo falla, la secuencia completa queda en el mensaje.
        if let Err(panic) = futures_catch(run).await {
            panic!("case {case} failed with ops {ops:#?}: {panic}");
        }
    }
}

/// Ejecuta el futuro y convierte un pánico en `Err` con su mensaje.
async fn futures_catch<F: std::future::Future<Output = ()> + Send + 'static>(
    future: F,
) -> Result<(), String> {
    tokio::spawn(future)
        .await
        .map_err(|err| match err.try_into_panic() {
            Ok(payload) => payload
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| payload.downcast_ref::<&str>().map(|s| (*s).to_owned()))
                .unwrap_or_else(|| "panic".to_owned()),
            Err(err) => err.to_string(),
        })
}

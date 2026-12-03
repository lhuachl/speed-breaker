//! Finance: ledger de doble entrada multi-divisa (ADR 0002 y 0003). Divisas,
//! tipos de cambio, cuentas, categorías, transacciones (ingresos, gastos,
//! transferencias, cambios de divisa y reversiones), presupuestos, flujo de caja
//! y patrimonio.
//!
//! Fachada pública del módulo: `application`. `domain` y `repository` son
//! internos; otros módulos solo usan los casos de uso y la fachada de enlaces
//! (`application::transaction_summary`, `application::account_summary`).

pub mod application;
pub(crate) mod domain;
pub(crate) mod http;
pub(crate) mod repository;

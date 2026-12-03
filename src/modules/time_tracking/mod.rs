//! Time Tracking: temporizadores y entradas de tiempo de los miembros de un
//! workspace, con resumen de horas por proyecto y día. Las horas no entran al
//! ledger (ADR 0005).
//!
//! Fachada pública del módulo: `application`. `repository` es interno.

pub mod application;
pub mod domain;
pub(crate) mod http;
pub(crate) mod repository;

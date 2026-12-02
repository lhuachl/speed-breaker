//! Speed-Breaker: monolito modular. La API es el núcleo; las UI son clientes.

#![warn(missing_docs)]

/// Capa HTTP común: router, extractores, errores y OpenAPI.
pub mod api;
pub mod bootstrap;
pub mod config;
/// Infraestructura: base de datos, cola de jobs, correo y telemetría.
pub mod infrastructure;
pub mod modules;
/// Tipos compartidos: errores, dinero, paginación e identificadores.
pub mod shared;

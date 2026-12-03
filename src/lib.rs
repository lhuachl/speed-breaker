//! Speed-Breaker: monolito modular. La API es el núcleo; las UI son clientes.

#![warn(missing_docs)]

/// Capa HTTP común: router, extractores, errores y OpenAPI.
pub mod api;
pub mod bootstrap;
pub mod config;
/// Infraestructura: base de datos, cola de jobs, correo y telemetría.
pub mod infrastructure;
/// Composición entre módulos: adaptadores de puertos sobre fachadas ajenas.
pub mod integration;
pub mod modules;
/// Tipos compartidos: errores, dinero, paginación e identificadores.
pub mod shared;

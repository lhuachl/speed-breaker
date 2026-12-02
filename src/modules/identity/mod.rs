//! Identity & tenancy: usuarios, sesiones, autenticación, workspaces, roles,
//! invitaciones y API keys.
//!
//! Fachada pública del módulo. `domain`, `repository` y `tokens` son internos;
//! otros módulos solo deben depender de `application` (cuando exista un caso de uso
//! que necesiten) y de los tipos de `domain::Role`.

pub mod application;
pub mod domain;
pub(crate) mod google;
pub(crate) mod http;
pub mod jobs;
pub(crate) mod repository;
pub(crate) mod tokens;

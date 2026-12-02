//! Identity & tenancy: usuarios, sesiones, autenticación, workspaces, roles,
//! invitaciones y API keys.
//!
//! Fachada pública del módulo. `domain`, `repository` y `tokens` son internos;
//! otros módulos solo deben depender de `application` (cuando exista un caso de uso
//! que necesiten) y de los tipos de `domain::Role`.

pub mod application;
pub mod domain;
pub mod google;
pub mod http;
pub mod jobs;
pub mod repository;
pub mod tokens;

//! Projects: proyectos y tareas (con subtareas) de un workspace.
//!
//! Fachada pública del módulo: `application`. `repository` es interno; los
//! tipos de `domain` (estados, prioridades) se exponen porque forman parte de
//! las vistas y del contrato de la API.

pub mod application;
pub mod domain;
pub(crate) mod http;
pub(crate) mod repository;

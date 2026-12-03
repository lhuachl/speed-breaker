//! Pages: páginas tipo Notion con árbol, bloques ordenados por índice
//! fraccionario, enlaces entre entidades, backlinks y búsqueda de texto completo.
//!
//! Fachada pública: `application` (casos de uso y el puerto `LinkTarget`, con el
//! que otros módulos registran sus entidades enlazables) y `domain` (reglas
//! puras). `repository` y `http` son internos.

pub mod application;
pub mod domain;
pub(crate) mod http;
pub mod jobs;
pub(crate) mod repository;

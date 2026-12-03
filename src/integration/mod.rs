//! Capa de composición entre módulos (ADR 0011).
//!
//! Aquí se conectan los puertos que un módulo define con las fachadas de otros,
//! sin que ninguno de los dos dependa del otro: pages define `LinkTarget` y no
//! conoce projects ni finance; projects y finance no conocen pages. Esta capa
//! vive fuera de `src/modules` y solo usa las fachadas `application`.

pub mod link_targets;

pub use link_targets::link_targets;

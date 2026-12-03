//! Analytics: informes de solo lectura que combinan datos de varios módulos.
//! En la Fase 4b, la economía de un proyecto (ADR 0011); la Fase 6 lo amplía.
//!
//! No tiene tablas ni guarda copias de datos ajenos: lee a través de las
//! fachadas de `projects`, `finance` y `time_tracking`. Fachada pública del
//! módulo: `application`; las reglas puras viven en `domain`.

pub mod application;
pub mod domain;
pub(crate) mod http;

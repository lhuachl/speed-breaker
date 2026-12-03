//! Módulos de negocio. Cada uno es dueño de sus tablas y expone su API a través
//! de su fachada. Los módulos no leen tablas ajenas.

pub mod analytics;
pub mod finance;
pub mod identity;
pub mod pages;
pub mod projects;
pub mod time_tracking;

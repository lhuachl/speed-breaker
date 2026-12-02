//! Identificadores públicos e internos. Todos son UUID v7 (ordenables por tiempo).

use uuid::Uuid;

/// Identificador de cualquier entidad: UUID v7.
pub type EntityId = Uuid;

/// Nuevo identificador UUID v7, ordenable por tiempo.
pub fn new_id() -> EntityId {
    Uuid::now_v7()
}

//! Identificadores públicos e internos. Todos son UUID v7 (ordenables por tiempo).

use uuid::Uuid;

pub type EntityId = Uuid;

pub fn new_id() -> EntityId {
    Uuid::now_v7()
}

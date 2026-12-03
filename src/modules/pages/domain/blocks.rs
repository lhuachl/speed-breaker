//! Bloques de una página: tipos, contenido validado por tipo y aplicación
//! atómica de un lote de operaciones sobre el árbol de bloques en memoria.
//!
//! [`apply_batch`] es puro: recibe los bloques actuales de la página y las
//! operaciones, y devuelve qué insertar, actualizar y borrar. Si una sola
//! operación es inválida o usa una versión antigua, devuelve error y no se
//! aplica nada.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::modules::pages::domain::fractional_index::key_between;
use crate::modules::pages::domain::validate_entity_type;
use crate::shared::errors::AppError;

/// Máximo de caracteres del texto de un bloque.
pub const MAX_TEXT_CHARS: usize = 10_000;
/// Máximo de operaciones en un lote.
pub const MAX_OPERATIONS: usize = 200;
/// Máximo de bloques en una página.
pub const MAX_BLOCKS_PER_PAGE: usize = 5_000;
/// Máximo de caracteres del lenguaje de un bloque de código.
pub const MAX_LANGUAGE_CHARS: usize = 40;

/// Tipo de bloque. Define qué forma tiene su `content`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
pub enum BlockType {
    /// Párrafo: `{"text"}`.
    #[serde(rename = "paragraph")]
    Paragraph,
    /// Título de nivel 1: `{"text"}`.
    #[serde(rename = "heading_1")]
    Heading1,
    /// Título de nivel 2: `{"text"}`.
    #[serde(rename = "heading_2")]
    Heading2,
    /// Título de nivel 3: `{"text"}`.
    #[serde(rename = "heading_3")]
    Heading3,
    /// Elemento de lista con viñetas: `{"text"}`.
    #[serde(rename = "bulleted_list")]
    BulletedList,
    /// Elemento de lista numerada: `{"text"}`.
    #[serde(rename = "numbered_list")]
    NumberedList,
    /// Casilla: `{"text", "checked"}`.
    #[serde(rename = "checklist")]
    Checklist,
    /// Cita: `{"text"}`.
    #[serde(rename = "quote")]
    Quote,
    /// Código: `{"text", "language"?}`.
    #[serde(rename = "code")]
    Code,
    /// Separador: `{}`.
    #[serde(rename = "divider")]
    Divider,
    /// Mención de otra entidad: `{"target_type", "target_id"}`. Crea un enlace.
    #[serde(rename = "mention")]
    Mention,
}

impl BlockType {
    /// Nombre del tipo en la API y en la base de datos.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Paragraph => "paragraph",
            Self::Heading1 => "heading_1",
            Self::Heading2 => "heading_2",
            Self::Heading3 => "heading_3",
            Self::BulletedList => "bulleted_list",
            Self::NumberedList => "numbered_list",
            Self::Checklist => "checklist",
            Self::Quote => "quote",
            Self::Code => "code",
            Self::Divider => "divider",
            Self::Mention => "mention",
        }
    }

    /// Tipo a partir de su nombre; `None` si no existe.
    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == raw)
    }

    /// Todos los tipos.
    pub const ALL: [BlockType; 11] = [
        Self::Paragraph,
        Self::Heading1,
        Self::Heading2,
        Self::Heading3,
        Self::BulletedList,
        Self::NumberedList,
        Self::Checklist,
        Self::Quote,
        Self::Code,
        Self::Divider,
        Self::Mention,
    ];
}

/// Destino de un bloque de mención.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct MentionTarget {
    /// Tipo de entidad, por ejemplo `page`.
    pub entity_type: String,
    /// Identificador de la entidad.
    pub id: Uuid,
}

fn text_field(object: &Map<String, Value>) -> Result<String, String> {
    match object.get("text") {
        None => Ok(String::new()),
        Some(Value::String(text)) if text.chars().count() <= MAX_TEXT_CHARS => Ok(text.clone()),
        Some(Value::String(_)) => Err(format!(
            "text must have at most {MAX_TEXT_CHARS} characters"
        )),
        Some(_) => Err("text must be a string".to_owned()),
    }
}

fn only_keys(object: &Map<String, Value>, allowed: &[&str]) -> Result<(), String> {
    match object.keys().find(|key| !allowed.contains(&key.as_str())) {
        Some(key) => Err(format!("unexpected field `{key}`")),
        None => Ok(()),
    }
}

/// Valida `content` para `block_type` y lo devuelve normalizado (campos opcionales
/// con su valor por defecto). El error describe el problema para el cliente.
pub fn validate_content(block_type: BlockType, content: &Value) -> Result<Value, String> {
    let object = content
        .as_object()
        .ok_or_else(|| "content must be a JSON object".to_owned())?;
    match block_type {
        BlockType::Paragraph
        | BlockType::Heading1
        | BlockType::Heading2
        | BlockType::Heading3
        | BlockType::BulletedList
        | BlockType::NumberedList
        | BlockType::Quote => {
            only_keys(object, &["text"])?;
            Ok(json!({ "text": text_field(object)? }))
        }
        BlockType::Checklist => {
            only_keys(object, &["text", "checked"])?;
            let checked = match object.get("checked") {
                None => false,
                Some(Value::Bool(checked)) => *checked,
                Some(_) => return Err("checked must be a boolean".to_owned()),
            };
            Ok(json!({ "text": text_field(object)?, "checked": checked }))
        }
        BlockType::Code => {
            only_keys(object, &["text", "language"])?;
            let language = match object.get("language") {
                None | Some(Value::Null) => Value::Null,
                Some(Value::String(lang))
                    if (1..=MAX_LANGUAGE_CHARS).contains(&lang.chars().count()) =>
                {
                    Value::String(lang.clone())
                }
                Some(_) => {
                    return Err(format!(
                        "language must be a string of 1 to {MAX_LANGUAGE_CHARS} characters"
                    ));
                }
            };
            Ok(json!({ "text": text_field(object)?, "language": language }))
        }
        BlockType::Divider => {
            only_keys(object, &[])?;
            Ok(json!({}))
        }
        BlockType::Mention => {
            only_keys(object, &["target_type", "target_id"])?;
            let target = mention_fields(object)?;
            Ok(json!({ "target_type": target.entity_type, "target_id": target.id }))
        }
    }
}

fn mention_fields(object: &Map<String, Value>) -> Result<MentionTarget, String> {
    let entity_type = object
        .get("target_type")
        .and_then(Value::as_str)
        .ok_or_else(|| "target_type must be a string".to_owned())?;
    let entity_type = validate_entity_type("target_type", entity_type)
        .map_err(|_| "target_type must match ^[a-z][a-z0-9_]{0,39}$".to_owned())?;
    let id = object
        .get("target_id")
        .and_then(Value::as_str)
        .and_then(|raw| Uuid::parse_str(raw).ok())
        .ok_or_else(|| "target_id must be a UUID".to_owned())?;
    Ok(MentionTarget { entity_type, id })
}

/// Destino de un bloque si es una mención con contenido ya validado.
pub fn mention_target(block_type: BlockType, content: &Value) -> Option<MentionTarget> {
    match (block_type, content.as_object()) {
        (BlockType::Mention, Some(object)) => mention_fields(object).ok(),
        _ => None,
    }
}

// ------------------------------------------------------------------- lotes

/// Estado de un bloque tal como se guarda.
#[derive(Debug, Clone, PartialEq)]
pub struct BlockState {
    /// Identificador del bloque.
    pub id: Uuid,
    /// Bloque padre dentro de la misma página; `None` en el primer nivel.
    pub parent_block_id: Option<Uuid>,
    /// Clave de orden entre hermanos (índice fraccionario).
    pub position: String,
    /// Tipo de bloque.
    pub block_type: BlockType,
    /// Contenido validado para su tipo.
    pub content: Value,
    /// Versión para bloqueo optimista.
    pub version: i32,
}

/// Dónde colocar un bloque entre sus hermanos.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Placement {
    /// Al final de los hermanos.
    End,
    /// Justo después del hermano indicado.
    After(Uuid),
    /// Justo antes del hermano indicado.
    Before(Uuid),
}

/// Operación de un lote sobre los bloques de una página.
#[derive(Debug, Clone, PartialEq)]
pub enum BlockOp {
    /// Crea un bloque. `id` permite referirse a él en operaciones posteriores del lote.
    Insert {
        /// Identificador elegido por el cliente o `None` para generarlo.
        id: Option<Uuid>,
        /// Bloque padre; `None` en el primer nivel.
        parent_block_id: Option<Uuid>,
        /// Posición entre los hermanos.
        placement: Placement,
        /// Tipo del bloque.
        block_type: BlockType,
        /// Contenido sin validar.
        content: Value,
    },
    /// Cambia el contenido y, opcionalmente, el tipo.
    Update {
        /// Bloque afectado.
        id: Uuid,
        /// Versión que conoce el cliente.
        version: i32,
        /// Nuevo tipo; `None` conserva el actual.
        block_type: Option<BlockType>,
        /// Nuevo contenido sin validar.
        content: Value,
    },
    /// Cambia el padre y la posición.
    Move {
        /// Bloque afectado.
        id: Uuid,
        /// Versión que conoce el cliente.
        version: i32,
        /// Nuevo padre; `None` en el primer nivel.
        parent_block_id: Option<Uuid>,
        /// Posición entre los nuevos hermanos.
        placement: Placement,
    },
    /// Borra el bloque y todos sus descendientes.
    Delete {
        /// Bloque afectado.
        id: Uuid,
        /// Versión que conoce el cliente.
        version: i32,
    },
}

/// Cambios que produce un lote válido.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct BatchOutcome {
    /// Bloques nuevos, con cada padre antes que sus hijos.
    pub inserted: Vec<BlockState>,
    /// Bloques existentes modificados, ya con la versión incrementada.
    pub updated: Vec<BlockState>,
    /// Bloques existentes borrados (incluidos los descendientes).
    pub deleted: Vec<Uuid>,
    /// Bloques de la página tras el lote, inserciones incluidas, sin orden concreto.
    pub blocks: Vec<BlockState>,
    /// Bloques nuevos o modificados en el lote (para validar sus menciones).
    pub touched: HashSet<Uuid>,
}

#[derive(Debug, Clone)]
struct Working {
    state: BlockState,
    /// Versión guardada al empezar el lote; `None` si el bloque es nuevo.
    stored_version: Option<i32>,
    touched: bool,
}

fn op_invalid(index: usize, reason: impl Into<String>) -> AppError {
    AppError::Validation {
        details: json!({ "operation": index, "reason": reason.into() }),
    }
}

fn op_conflict(index: usize, reason: &str) -> AppError {
    AppError::Conflict {
        message: format!("operation {index}: {reason}"),
    }
}

struct Batch {
    blocks: HashMap<Uuid, Working>,
    /// Ids borrados en este lote: una operación posterior sobre ellos es inválida.
    deleted_in_batch: HashSet<Uuid>,
}

impl Batch {
    fn live(&self, id: Uuid) -> Option<&Working> {
        self.blocks.get(&id)
    }

    /// Bloque existente con la versión esperada, o el error adecuado.
    fn checked(&self, index: usize, id: Uuid, version: i32) -> Result<&Working, AppError> {
        if self.deleted_in_batch.contains(&id) {
            return Err(op_invalid(
                index,
                "the block was deleted by an earlier operation",
            ));
        }
        let working = self
            .live(id)
            .ok_or_else(|| op_conflict(index, "the block does not exist; reload the page"))?;
        let expected = working.stored_version.unwrap_or(1);
        if version != expected {
            return Err(op_conflict(
                index,
                "the block was modified by someone else; reload the page",
            ));
        }
        Ok(working)
    }

    fn check_parent(&self, index: usize, parent: Option<Uuid>) -> Result<(), AppError> {
        match parent {
            Some(parent) if self.live(parent).is_none() => Err(op_invalid(
                index,
                "parent_block_id is not a block of this page",
            )),
            _ => Ok(()),
        }
    }

    /// Hermanos bajo `parent` ordenados por posición, excluyendo `except`.
    fn siblings(&self, parent: Option<Uuid>, except: Option<Uuid>) -> Vec<&BlockState> {
        let mut siblings: Vec<&BlockState> = self
            .blocks
            .values()
            .map(|w| &w.state)
            .filter(|b| b.parent_block_id == parent && Some(b.id) != except)
            .collect();
        siblings.sort_by(|a, b| a.position.cmp(&b.position));
        siblings
    }

    fn position_for(
        &self,
        index: usize,
        parent: Option<Uuid>,
        placement: Placement,
        moving: Option<Uuid>,
    ) -> Result<String, AppError> {
        let siblings = self.siblings(parent, moving);
        let find = |anchor: Uuid| {
            if Some(anchor) == moving {
                return Err(op_invalid(index, "a block cannot be placed next to itself"));
            }
            siblings.iter().position(|b| b.id == anchor).ok_or_else(|| {
                op_invalid(
                    index,
                    "the anchor block is not a sibling under the target parent",
                )
            })
        };
        let (before, after) = match placement {
            Placement::End => (siblings.last().map(|b| b.position.as_str()), None),
            Placement::After(anchor) => {
                let at = find(anchor)?;
                (
                    Some(siblings[at].position.as_str()),
                    siblings.get(at + 1).map(|b| b.position.as_str()),
                )
            }
            Placement::Before(anchor) => {
                let at = find(anchor)?;
                (
                    at.checked_sub(1).map(|i| siblings[i].position.as_str()),
                    Some(siblings[at].position.as_str()),
                )
            }
        };
        key_between(before, after).map_err(|_| {
            op_invalid(
                index,
                "no room left at this position; move the siblings first",
            )
        })
    }

    fn descendants(&self, root: Uuid) -> Vec<Uuid> {
        let mut found = vec![root];
        let mut cursor = 0;
        while cursor < found.len() {
            let current = found[cursor];
            found.extend(
                self.blocks
                    .values()
                    .filter(|w| w.state.parent_block_id == Some(current))
                    .map(|w| w.state.id),
            );
            cursor += 1;
        }
        found
    }

    /// `true` si `candidate` es `block` o desciende de él.
    fn is_within(&self, candidate: Uuid, block: Uuid) -> bool {
        let mut current = Some(candidate);
        let mut steps = 0;
        while let Some(id) = current {
            if id == block {
                return true;
            }
            current = self.live(id).and_then(|w| w.state.parent_block_id);
            steps += 1;
            if steps > self.blocks.len() {
                return true;
            }
        }
        false
    }
}

/// Aplica `ops` en orden sobre `current` (los bloques de una página).
///
/// Reglas:
/// - `update`, `move` y `delete` llevan la versión que conoce el cliente. Debe
///   coincidir con la guardada al empezar el lote (o 1 si el bloque se insertó en
///   este mismo lote). Si no coincide, o el bloque ya no existe, es un conflicto (409).
/// - Un bloque modificado varias veces en el lote sube su versión una sola vez.
/// - Cualquier operación mal formada (contenido inválido, padre ajeno, ciclo,
///   ancla que no es hermana...) es un error de validación (422) con el índice
///   de la operación.
///
/// `new_id` genera los ids de las inserciones que no traen uno.
pub fn apply_batch(
    current: Vec<BlockState>,
    ops: Vec<BlockOp>,
    mut new_id: impl FnMut() -> Uuid,
) -> Result<BatchOutcome, AppError> {
    if ops.is_empty() || ops.len() > MAX_OPERATIONS {
        return Err(AppError::invalid_field(
            "operations",
            &format!("must contain between 1 and {MAX_OPERATIONS} operations"),
        ));
    }

    let original: HashSet<Uuid> = current.iter().map(|b| b.id).collect();
    let mut batch = Batch {
        blocks: current
            .into_iter()
            .map(|state| {
                (
                    state.id,
                    Working {
                        stored_version: Some(state.version),
                        state,
                        touched: false,
                    },
                )
            })
            .collect(),
        deleted_in_batch: HashSet::new(),
    };

    for (index, op) in ops.into_iter().enumerate() {
        match op {
            BlockOp::Insert {
                id,
                parent_block_id,
                placement,
                block_type,
                content,
            } => {
                let id = id.unwrap_or_else(&mut new_id);
                if batch.blocks.contains_key(&id)
                    || batch.deleted_in_batch.contains(&id)
                    || original.contains(&id)
                {
                    return Err(op_conflict(index, "a block with this id already exists"));
                }
                batch.check_parent(index, parent_block_id)?;
                let content =
                    validate_content(block_type, &content).map_err(|r| op_invalid(index, r))?;
                let position = batch.position_for(index, parent_block_id, placement, None)?;
                batch.blocks.insert(
                    id,
                    Working {
                        state: BlockState {
                            id,
                            parent_block_id,
                            position,
                            block_type,
                            content,
                            version: 1,
                        },
                        stored_version: None,
                        touched: true,
                    },
                );
            }
            BlockOp::Update {
                id,
                version,
                block_type,
                content,
            } => {
                let current_type = batch.checked(index, id, version)?.state.block_type;
                let block_type = block_type.unwrap_or(current_type);
                let content =
                    validate_content(block_type, &content).map_err(|r| op_invalid(index, r))?;
                let working = batch.blocks.get_mut(&id).ok_or(AppError::NotFound)?;
                working.state.block_type = block_type;
                working.state.content = content;
                working.touched = true;
            }
            BlockOp::Move {
                id,
                version,
                parent_block_id,
                placement,
            } => {
                batch.checked(index, id, version)?;
                batch.check_parent(index, parent_block_id)?;
                if let Some(parent) = parent_block_id
                    && batch.is_within(parent, id)
                {
                    return Err(op_invalid(
                        index,
                        "a block cannot be moved inside itself or its descendants",
                    ));
                }
                let position = batch.position_for(index, parent_block_id, placement, Some(id))?;
                let working = batch.blocks.get_mut(&id).ok_or(AppError::NotFound)?;
                working.state.parent_block_id = parent_block_id;
                working.state.position = position;
                working.touched = true;
            }
            BlockOp::Delete { id, version } => {
                batch.checked(index, id, version)?;
                for gone in batch.descendants(id) {
                    batch.blocks.remove(&gone);
                    batch.deleted_in_batch.insert(gone);
                }
            }
        }
    }

    if batch.blocks.len() > MAX_BLOCKS_PER_PAGE {
        return Err(AppError::invalid_field(
            "operations",
            &format!("a page can have at most {MAX_BLOCKS_PER_PAGE} blocks"),
        ));
    }

    let mut outcome = BatchOutcome {
        deleted: original
            .iter()
            .filter(|id| batch.deleted_in_batch.contains(id))
            .copied()
            .collect(),
        ..BatchOutcome::default()
    };
    outcome.deleted.sort();

    for working in batch.blocks.values() {
        if working.touched {
            outcome.touched.insert(working.state.id);
        }
        match working.stored_version {
            None => outcome.inserted.push(working.state.clone()),
            Some(stored) if working.touched => {
                let mut state = working.state.clone();
                state.version = stored + 1;
                outcome.updated.push(state);
            }
            Some(_) => {}
        }
    }

    // Padres antes que hijos: ordena las inserciones por profundidad.
    let depth = |id: Uuid| {
        let mut depth = 0;
        let mut current = batch.live(id).and_then(|w| w.state.parent_block_id);
        while let Some(parent) = current {
            depth += 1;
            current = batch.live(parent).and_then(|w| w.state.parent_block_id);
        }
        depth
    };
    outcome
        .inserted
        .sort_by_key(|block| (depth(block.id), block.id));
    outcome.updated.sort_by_key(|block| block.id);

    let updated: HashMap<Uuid, &BlockState> = outcome.updated.iter().map(|b| (b.id, b)).collect();
    outcome.blocks = batch
        .blocks
        .values()
        .map(|w| {
            updated
                .get(&w.state.id)
                .map_or_else(|| w.state.clone(), |b| (*b).clone())
        })
        .collect();
    Ok(outcome)
}

/// Bloque con sus hijos, para devolver el árbol ordenado.
#[derive(Debug, Clone, PartialEq)]
pub struct BlockNode {
    /// El bloque.
    pub block: BlockState,
    /// Hijos ordenados por posición.
    pub children: Vec<BlockNode>,
}

/// Construye el árbol ordenado por posición. Un bloque cuyo padre no está en la
/// lista se trata como raíz (no debería ocurrir: la FK lo impide).
pub fn build_tree(blocks: Vec<BlockState>) -> Vec<BlockNode> {
    let ids: HashSet<Uuid> = blocks.iter().map(|b| b.id).collect();
    let mut by_parent: HashMap<Option<Uuid>, Vec<BlockState>> = HashMap::new();
    for block in blocks {
        let parent = block.parent_block_id.filter(|p| ids.contains(p));
        by_parent.entry(parent).or_default().push(block);
    }
    for siblings in by_parent.values_mut() {
        siblings.sort_by(|a, b| a.position.cmp(&b.position).then(a.id.cmp(&b.id)));
    }

    fn attach(
        parent: Option<Uuid>,
        by_parent: &mut HashMap<Option<Uuid>, Vec<BlockState>>,
    ) -> Vec<BlockNode> {
        let Some(children) = by_parent.remove(&parent) else {
            return Vec::new();
        };
        children
            .into_iter()
            .map(|block| {
                let children = attach(Some(block.id), by_parent);
                BlockNode { block, children }
            })
            .collect()
    }
    attach(None, &mut by_parent)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(id: u128, parent: Option<u128>, position: &str) -> BlockState {
        BlockState {
            id: Uuid::from_u128(id),
            parent_block_id: parent.map(Uuid::from_u128),
            position: position.to_owned(),
            block_type: BlockType::Paragraph,
            content: json!({ "text": format!("b{id}") }),
            version: 1,
        }
    }

    fn ids() -> impl FnMut() -> Uuid {
        let mut next = 1_000u128;
        move || {
            next += 1;
            Uuid::from_u128(next)
        }
    }

    fn insert_end(id: u128, parent: Option<u128>, text: &str) -> BlockOp {
        BlockOp::Insert {
            id: Some(Uuid::from_u128(id)),
            parent_block_id: parent.map(Uuid::from_u128),
            placement: Placement::End,
            block_type: BlockType::Paragraph,
            content: json!({ "text": text }),
        }
    }

    fn ordered_ids(outcome: &BatchOutcome, parent: Option<u128>) -> Vec<u128> {
        let mut children: Vec<_> = outcome
            .blocks
            .iter()
            .filter(|b| b.parent_block_id == parent.map(Uuid::from_u128))
            .collect();
        children.sort_by(|a, b| a.position.cmp(&b.position));
        children.iter().map(|b| b.id.as_u128()).collect()
    }

    #[test]
    fn content_is_validated_per_type() {
        assert!(validate_content(BlockType::Paragraph, &json!({ "text": "hola" })).is_ok());
        assert_eq!(
            validate_content(BlockType::Paragraph, &json!({})).unwrap(),
            json!({ "text": "" })
        );
        assert!(validate_content(BlockType::Paragraph, &json!({ "text": 1 })).is_err());
        assert!(validate_content(BlockType::Paragraph, &json!({ "bold": true })).is_err());
        assert!(validate_content(BlockType::Paragraph, &json!("text")).is_err());
        assert!(
            validate_content(
                BlockType::Paragraph,
                &json!({ "text": "a".repeat(MAX_TEXT_CHARS + 1) })
            )
            .is_err()
        );
        assert_eq!(
            validate_content(BlockType::Checklist, &json!({ "text": "x" })).unwrap(),
            json!({ "text": "x", "checked": false })
        );
        assert!(validate_content(BlockType::Checklist, &json!({ "checked": "yes" })).is_err());
        assert!(
            validate_content(
                BlockType::Code,
                &json!({ "text": "fn", "language": "rust" })
            )
            .is_ok()
        );
        assert!(validate_content(BlockType::Code, &json!({ "language": "" })).is_err());
        assert!(validate_content(BlockType::Divider, &json!({})).is_ok());
        assert!(validate_content(BlockType::Divider, &json!({ "text": "x" })).is_err());
    }

    #[test]
    fn mentions_need_a_type_and_a_uuid() {
        let id = Uuid::now_v7();
        let ok = validate_content(
            BlockType::Mention,
            &json!({ "target_type": "page", "target_id": id }),
        )
        .unwrap();
        assert_eq!(
            mention_target(BlockType::Mention, &ok),
            Some(MentionTarget {
                entity_type: "page".to_owned(),
                id
            })
        );
        assert!(validate_content(BlockType::Mention, &json!({ "target_type": "page" })).is_err());
        assert!(
            validate_content(
                BlockType::Mention,
                &json!({ "target_type": "Page!", "target_id": id })
            )
            .is_err()
        );
        assert!(
            validate_content(
                BlockType::Mention,
                &json!({ "target_type": "page", "target_id": "nope" })
            )
            .is_err()
        );
        assert_eq!(mention_target(BlockType::Paragraph, &ok), None);
    }

    #[test]
    fn block_type_names_roundtrip() {
        for kind in BlockType::ALL {
            assert_eq!(BlockType::parse(kind.as_str()), Some(kind));
            let json = serde_json::to_value(kind).unwrap();
            assert_eq!(json, Value::String(kind.as_str().to_owned()));
        }
        assert_eq!(BlockType::parse("table"), None);
    }

    #[test]
    fn inserts_append_in_order_and_nest() {
        let outcome = apply_batch(
            vec![],
            vec![
                insert_end(1, None, "a"),
                insert_end(2, None, "b"),
                insert_end(3, Some(1), "a.1"),
                BlockOp::Insert {
                    id: Some(Uuid::from_u128(4)),
                    parent_block_id: None,
                    placement: Placement::Before(Uuid::from_u128(1)),
                    block_type: BlockType::Divider,
                    content: json!({}),
                },
                BlockOp::Insert {
                    id: None,
                    parent_block_id: None,
                    placement: Placement::After(Uuid::from_u128(1)),
                    block_type: BlockType::Quote,
                    content: json!({ "text": "q" }),
                },
            ],
            ids(),
        )
        .unwrap();
        assert_eq!(ordered_ids(&outcome, None), vec![4, 1, 1001, 2]);
        assert_eq!(ordered_ids(&outcome, Some(1)), vec![3]);
        assert_eq!(outcome.inserted.len(), 5);
        // El hijo va después de su padre.
        let parent_at = outcome.inserted.iter().position(|b| b.id.as_u128() == 1);
        let child_at = outcome.inserted.iter().position(|b| b.id.as_u128() == 3);
        assert!(parent_at < child_at);
        assert!(outcome.updated.is_empty() && outcome.deleted.is_empty());
    }

    #[test]
    fn update_and_move_bump_the_version_once() {
        let current = vec![block(1, None, "a0"), block(2, None, "a1")];
        let outcome = apply_batch(
            current,
            vec![
                BlockOp::Update {
                    id: Uuid::from_u128(1),
                    version: 1,
                    block_type: Some(BlockType::Heading1),
                    content: json!({ "text": "Title" }),
                },
                BlockOp::Move {
                    id: Uuid::from_u128(1),
                    version: 1,
                    parent_block_id: None,
                    placement: Placement::After(Uuid::from_u128(2)),
                },
            ],
            ids(),
        )
        .unwrap();
        assert_eq!(outcome.updated.len(), 1);
        assert_eq!(outcome.updated[0].version, 2);
        assert_eq!(outcome.updated[0].block_type, BlockType::Heading1);
        assert_eq!(ordered_ids(&outcome, None), vec![2, 1]);
    }

    #[test]
    fn stale_version_is_a_conflict() {
        let mut current = vec![block(1, None, "a0")];
        current[0].version = 3;
        let err = apply_batch(
            current,
            vec![BlockOp::Update {
                id: Uuid::from_u128(1),
                version: 2,
                block_type: None,
                content: json!({ "text": "x" }),
            }],
            ids(),
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict { .. }));
    }

    #[test]
    fn unknown_block_is_a_conflict_and_bad_content_is_invalid() {
        let err = apply_batch(
            vec![],
            vec![BlockOp::Delete {
                id: Uuid::from_u128(9),
                version: 1,
            }],
            ids(),
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict { .. }));

        let err = apply_batch(
            vec![block(1, None, "a0")],
            vec![
                insert_end(2, None, "ok"),
                BlockOp::Update {
                    id: Uuid::from_u128(1),
                    version: 1,
                    block_type: Some(BlockType::Divider),
                    content: json!({ "text": "x" }),
                },
            ],
            ids(),
        )
        .unwrap_err();
        match err {
            AppError::Validation { details } => assert_eq!(details["operation"], 1),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn moving_into_a_descendant_is_rejected() {
        let current = vec![
            block(1, None, "a0"),
            block(2, Some(1), "a0"),
            block(3, Some(2), "a0"),
        ];
        let err = apply_batch(
            current,
            vec![BlockOp::Move {
                id: Uuid::from_u128(1),
                version: 1,
                parent_block_id: Some(Uuid::from_u128(3)),
                placement: Placement::End,
            }],
            ids(),
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }));
    }

    #[test]
    fn delete_removes_descendants_but_not_blocks_moved_out() {
        let current = vec![
            block(1, None, "a0"),
            block(2, Some(1), "a0"),
            block(3, Some(1), "a1"),
            block(4, None, "a1"),
        ];
        let outcome = apply_batch(
            current,
            vec![
                BlockOp::Move {
                    id: Uuid::from_u128(3),
                    version: 1,
                    parent_block_id: Some(Uuid::from_u128(4)),
                    placement: Placement::End,
                },
                BlockOp::Delete {
                    id: Uuid::from_u128(1),
                    version: 1,
                },
            ],
            ids(),
        )
        .unwrap();
        assert_eq!(
            outcome.deleted,
            vec![Uuid::from_u128(1), Uuid::from_u128(2)]
        );
        assert_eq!(ordered_ids(&outcome, Some(4)), vec![3]);
    }

    #[test]
    fn operations_after_a_delete_cannot_use_the_deleted_block() {
        let err = apply_batch(
            vec![block(1, None, "a0")],
            vec![
                BlockOp::Delete {
                    id: Uuid::from_u128(1),
                    version: 1,
                },
                BlockOp::Update {
                    id: Uuid::from_u128(1),
                    version: 1,
                    block_type: None,
                    content: json!({}),
                },
            ],
            ids(),
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }));
    }

    #[test]
    fn anchors_must_be_siblings_and_parents_must_exist() {
        let current = vec![block(1, None, "a0"), block(2, Some(1), "a0")];
        let wrong_anchor = BlockOp::Insert {
            id: None,
            parent_block_id: None,
            placement: Placement::After(Uuid::from_u128(2)),
            block_type: BlockType::Paragraph,
            content: json!({}),
        };
        assert!(apply_batch(current.clone(), vec![wrong_anchor], ids()).is_err());
        assert!(apply_batch(current.clone(), vec![insert_end(5, Some(77), "x")], ids()).is_err());
        assert!(apply_batch(current, vec![insert_end(1, None, "dup")], ids()).is_err());
    }

    #[test]
    fn batch_size_is_bounded() {
        assert!(apply_batch(vec![], vec![], ids()).is_err());
        let ops = (0..=MAX_OPERATIONS as u128)
            .map(|i| insert_end(i + 1, None, "x"))
            .collect();
        assert!(apply_batch(vec![], ops, ids()).is_err());
    }

    #[test]
    fn tree_is_ordered_by_position() {
        let tree = build_tree(vec![
            block(3, Some(1), "a1"),
            block(2, None, "a1"),
            block(1, None, "a0"),
            block(4, Some(1), "a0"),
        ]);
        let roots: Vec<u128> = tree.iter().map(|n| n.block.id.as_u128()).collect();
        assert_eq!(roots, vec![1, 2]);
        let children: Vec<u128> = tree[0]
            .children
            .iter()
            .map(|n| n.block.id.as_u128())
            .collect();
        assert_eq!(children, vec![4, 3]);
    }
}

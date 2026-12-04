import type { Schema } from "@/lib/api/client";

/**
 * Modelo del editor de bloques, 1:1 con la API (ADR 0010).
 *
 * - El documento local (`Doc`) es inmutable: cada edición devuelve otro, así
 *   deshacer es guardar el anterior y el guardado es una diferencia pura.
 * - `diff(server, doc)` compara lo último que confirmó la API (con las
 *   versiones de cada bloque) con lo que hay en pantalla y produce el lote de
 *   `PATCH /pages/{id}/blocks`: inserciones, movimientos y cambios en orden de
 *   documento, y los borrados al final. Las posiciones las calcula la API; el
 *   cliente solo da el ancla (`after_block_id` / `before_block_id`).
 */

export type BlockType = Schema<"BlockType">;
export type BlockView = Schema<"BlockView">;
export type BlockTree = Schema<"BlockTreeView">;
export type BlockOperation = Schema<"BlockOperation">;

export interface TextContent {
	text: string;
}
export interface ChecklistContent {
	text: string;
	checked: boolean;
}
export interface CodeContent {
	text: string;
	language: string | null;
}
export interface MentionContent {
	target_type: string;
	target_id: string;
}
export type BlockContent =
	| TextContent
	| ChecklistContent
	| CodeContent
	| MentionContent
	| Record<string, never>;

export interface LocalBlock {
	id: string;
	type: BlockType;
	content: BlockContent;
	parentId: string | null;
}

/** Clave de la lista de hijos del primer nivel. */
export const ROOT = "";

export interface Doc {
	blocks: Readonly<Record<string, LocalBlock>>;
	/** Hijos en orden; `ROOT` para el primer nivel. */
	children: Readonly<Record<string, readonly string[]>>;
}

/** Lo último confirmado por la API: el documento y la versión de cada bloque. */
export interface ServerState {
	doc: Doc;
	versions: Readonly<Record<string, number>>;
}

export const MAX_TEXT = 10_000;
export const MAX_BATCH = 200;

export const TEXT_TYPES: readonly BlockType[] = [
	"paragraph",
	"heading_1",
	"heading_2",
	"heading_3",
	"bulleted_list",
	"numbered_list",
	"checklist",
	"quote",
	"code",
];

export function hasText(type: BlockType): boolean {
	return TEXT_TYPES.includes(type);
}

/** Bloques que continúan su tipo al pulsar Intro (listas y checklist). */
export function continuesOnEnter(type: BlockType): boolean {
	return (
		type === "bulleted_list" || type === "numbered_list" || type === "checklist"
	);
}

const key = (parentId: string | null) => parentId ?? ROOT;

// ------------------------------------------------------------- contenido

function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/** Contenido con la forma exacta que guarda la API para `type` (sin campos extra). */
export function normalizeContent(type: BlockType, raw: unknown): BlockContent {
	const object =
		raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	switch (type) {
		case "checklist":
			return { text: asString(object.text), checked: object.checked === true };
		case "code": {
			const language = object.language;
			return {
				text: asString(object.text),
				language:
					typeof language === "string" && language.length > 0 ? language : null,
			};
		}
		case "divider":
			return {};
		case "mention":
			return {
				target_type: asString(object.target_type),
				target_id: asString(object.target_id).toLowerCase(),
			};
		default:
			return { text: asString(object.text) };
	}
}

export function textOf(block: Pick<LocalBlock, "content">): string {
	const content = block.content as Partial<TextContent>;
	return typeof content.text === "string" ? content.text : "";
}

/** Contenido al cambiar de tipo: conserva el texto y lo que encaje. */
export function contentForType(
	type: BlockType,
	previous: BlockContent,
): BlockContent {
	return normalizeContent(type, previous);
}

function sameContent(a: BlockContent, b: BlockContent): boolean {
	const ka = Object.keys(a).sort();
	const kb = Object.keys(b).sort();
	if (ka.length !== kb.length) return false;
	return ka.every(
		(k, i) =>
			k === kb[i] &&
			(a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k],
	);
}

// --------------------------------------------------------- API ↔ modelo

/** Árbol de la API → estado del servidor (documento + versiones). */
export function fromTree(tree: Pick<BlockTree, "blocks">): ServerState {
	const blocks: Record<string, LocalBlock> = {};
	const children: Record<string, string[]> = { [ROOT]: [] };
	const versions: Record<string, number> = {};
	const walk = (nodes: BlockView[], parentId: string | null) => {
		const list: string[] = [];
		for (const node of nodes) {
			const id = node.id.toLowerCase();
			blocks[id] = {
				id,
				type: node.type,
				content: normalizeContent(node.type, node.content),
				parentId,
			};
			versions[id] = node.version;
			list.push(id);
			walk(node.children ?? [], id);
		}
		children[key(parentId)] = list;
	};
	walk(tree.blocks, null);
	return { doc: { blocks, children }, versions };
}

export function emptyDoc(): Doc {
	return { blocks: {}, children: { [ROOT]: [] } };
}

export function childrenOf(
	doc: Doc,
	parentId: string | null,
): readonly string[] {
	return doc.children[key(parentId)] ?? [];
}

export interface FlatBlock {
	block: LocalBlock;
	depth: number;
	/** Número de la lista numerada (1, 2, 3…) entre hermanos consecutivos. */
	number: number;
}

/** Recorrido en orden de documento (preorden) con profundidad. */
export function flatten(doc: Doc): FlatBlock[] {
	const out: FlatBlock[] = [];
	const walk = (parentId: string | null, depth: number) => {
		let number = 0;
		for (const id of childrenOf(doc, parentId)) {
			const block = doc.blocks[id];
			if (!block) continue;
			number = block.type === "numbered_list" ? number + 1 : 0;
			out.push({ block, depth, number });
			walk(id, depth + 1);
		}
	};
	walk(null, 0);
	return out;
}

// ----------------------------------------------------------- ediciones

function withChildren(
	doc: Doc,
	parentId: string | null,
	list: readonly string[],
): Doc["children"] {
	return { ...doc.children, [key(parentId)]: list };
}

export function newId(): string {
	return crypto.randomUUID();
}

export function makeBlock(
	type: BlockType,
	content: Partial<ChecklistContent & CodeContent & MentionContent> = {},
	id = newId(),
): Omit<LocalBlock, "parentId"> {
	return { id, type, content: normalizeContent(type, content) };
}

/** Inserta `block` junto a `anchorId` (después por defecto) bajo el mismo padre. */
export function insertNear(
	doc: Doc,
	anchorId: string | null,
	block: Omit<LocalBlock, "parentId">,
	where: "after" | "before" = "after",
	parentOverride?: string | null,
): Doc {
	const anchor = anchorId ? doc.blocks[anchorId] : undefined;
	const parentId =
		parentOverride !== undefined ? parentOverride : (anchor?.parentId ?? null);
	const siblings = [...childrenOf(doc, parentId)];
	const at = anchor ? siblings.indexOf(anchor.id) : -1;
	const index =
		at < 0 ? siblings.length : where === "after" ? at + 1 : Math.max(0, at);
	siblings.splice(index, 0, block.id);
	return {
		blocks: { ...doc.blocks, [block.id]: { ...block, parentId } },
		children: withChildren(doc, parentId, siblings),
	};
}

/** Añade al final de `parentId` (o del documento). */
export function append(
	doc: Doc,
	block: Omit<LocalBlock, "parentId">,
	parentId: string | null = null,
): Doc {
	return insertNear(doc, null, block, "after", parentId);
}

export function updateBlock(
	doc: Doc,
	id: string,
	change: { type?: BlockType; content?: BlockContent },
): Doc {
	const block = doc.blocks[id];
	if (!block) return doc;
	const type = change.type ?? block.type;
	const content = normalizeContent(
		type,
		change.content ?? contentForType(type, block.content),
	);
	if (type === block.type && sameContent(content, block.content)) return doc;
	return {
		...doc,
		blocks: { ...doc.blocks, [id]: { ...block, type, content } },
	};
}

export function setText(doc: Doc, id: string, text: string): Doc {
	const block = doc.blocks[id];
	if (!block || !hasText(block.type)) return doc;
	return updateBlock(doc, id, { content: { ...block.content, text } });
}

/**
 * Quita un bloque. Sus hijos no se pierden: suben al sitio que ocupaba, bajo
 * el mismo padre (la API borraría los descendientes con el bloque).
 */
export function removeBlock(doc: Doc, id: string): Doc {
	const block = doc.blocks[id];
	if (!block) return doc;
	const kids = childrenOf(doc, id);
	const siblings = [...childrenOf(doc, block.parentId)];
	const at = siblings.indexOf(id);
	siblings.splice(at, 1, ...kids);
	const blocks = { ...doc.blocks };
	delete blocks[id];
	for (const kid of kids) {
		const child = blocks[kid];
		if (child) blocks[kid] = { ...child, parentId: block.parentId };
	}
	const children = withChildren(doc, block.parentId, siblings);
	const { [id]: _removed, ...rest } = children;
	return { blocks, children: rest };
}

/** Mueve `id` (con su subárbol) a `parentId`, antes o después de `anchorId`, o al final. */
export function moveBlock(
	doc: Doc,
	id: string,
	parentId: string | null,
	anchorId: string | null,
	where: "after" | "before" = "after",
): Doc {
	const block = doc.blocks[id];
	if (!block || anchorId === id) return doc;
	// Nunca dentro de sí mismo o de un descendiente.
	for (let p = parentId; p; p = doc.blocks[p]?.parentId ?? null) {
		if (p === id) return doc;
	}
	const from = childrenOf(doc, block.parentId).filter((x) => x !== id);
	let children = withChildren(doc, block.parentId, from);
	const base = { ...doc, children };
	const target = [...childrenOf(base, parentId)];
	const at = anchorId ? target.indexOf(anchorId) : -1;
	const index =
		at < 0 ? target.length : where === "after" ? at + 1 : Math.max(0, at);
	target.splice(index, 0, id);
	children = withChildren(base, parentId, target);
	return {
		blocks: { ...doc.blocks, [id]: { ...block, parentId } },
		children,
	};
}

/** Tab: pasa a ser el último hijo del hermano anterior. */
export function indent(doc: Doc, id: string): Doc {
	const block = doc.blocks[id];
	if (!block) return doc;
	const siblings = childrenOf(doc, block.parentId);
	const at = siblings.indexOf(id);
	const previous = at > 0 ? doc.blocks[siblings[at - 1] ?? ""] : undefined;
	if (!previous || previous.type === "divider") return doc;
	return moveBlock(doc, id, previous.id, null);
}

/** Mayús+Tab: sale de su padre y queda justo después de él. */
export function outdent(doc: Doc, id: string): Doc {
	const block = doc.blocks[id];
	if (!block?.parentId) return doc;
	const parent = doc.blocks[block.parentId];
	if (!parent) return doc;
	return moveBlock(doc, id, parent.parentId, parent.id, "after");
}

/** Sube o baja un bloque entre sus hermanos (alternativa al arrastre). */
export function shift(doc: Doc, id: string, delta: -1 | 1): Doc {
	const block = doc.blocks[id];
	if (!block) return doc;
	const siblings = childrenOf(doc, block.parentId);
	const at = siblings.indexOf(id);
	const neighbour = siblings[at + delta];
	if (!neighbour) return doc;
	return moveBlock(
		doc,
		id,
		block.parentId,
		neighbour,
		delta < 0 ? "before" : "after",
	);
}

/** Bloque anterior y siguiente en orden de documento. */
export function neighbours(
	doc: Doc,
	id: string,
): { previous: LocalBlock | null; next: LocalBlock | null } {
	const flat = flatten(doc);
	const at = flat.findIndex((f) => f.block.id === id);
	return {
		previous: at > 0 ? (flat[at - 1]?.block ?? null) : null,
		next: at >= 0 ? (flat[at + 1]?.block ?? null) : null,
	};
}

// ------------------------------------------------------------ diferencia

/** Índices de la subsecuencia creciente más larga (bloques que no hace falta mover). */
function longestIncreasing(values: number[]): Set<number> {
	const tails: number[] = [];
	const previous: number[] = new Array(values.length).fill(-1);
	for (let i = 0; i < values.length; i++) {
		const v = values[i] ?? 0;
		let lo = 0;
		let hi = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if ((values[tails[mid] ?? 0] ?? 0) < v) lo = mid + 1;
			else hi = mid;
		}
		if (lo > 0) previous[i] = tails[lo - 1] ?? -1;
		tails[lo] = i;
	}
	const out = new Set<number>();
	let k = tails.length ? (tails[tails.length - 1] ?? -1) : -1;
	while (k >= 0) {
		out.add(k);
		k = previous[k] ?? -1;
	}
	return out;
}

/**
 * Lote que lleva el servidor al documento local. Vacío si no hay cambios.
 *
 * - Preorden: un padre siempre existe (insertado o movido) antes que sus hijos.
 * - Entre hermanos, los que ya estaban bajo el mismo padre en orden relativo
 *   correcto (subsecuencia creciente más larga) no se mueven; el resto se
 *   ancla tras su hermano anterior o, el primero, antes del primer estable.
 * - Los borrados van al final y solo para la raíz de cada subárbol borrado:
 *   la API borra los descendientes y un bloque ya borrado no se puede volver a
 *   usar en el mismo lote. Los hijos que se quedan ya se movieron antes.
 * - `update`, `move` y `delete` llevan la versión que confirmó el servidor (la
 *   misma para todas las operaciones de un bloque dentro del lote).
 */
export function diff(server: ServerState, doc: Doc): BlockOperation[] {
	const ops: BlockOperation[] = [];
	const visit = (parentId: string | null) => {
		const kids = childrenOf(doc, parentId);
		const serverKids = childrenOf(server.doc, parentId);
		const candidates: number[] = [];
		const order: number[] = [];
		kids.forEach((id, i) => {
			const s = server.doc.blocks[id];
			if (s && s.parentId === parentId) {
				candidates.push(i);
				order.push(serverKids.indexOf(id));
			}
		});
		const stable = new Set(
			[...longestIncreasing(order)].map((k) => candidates[k] ?? -1),
		);
		const firstStable = kids.findIndex((_, i) => stable.has(i));

		kids.forEach((id, i) => {
			const block = doc.blocks[id];
			if (!block) return;
			const previous = i > 0 ? kids[i - 1] : undefined;
			const anchor = previous
				? { after_block_id: previous }
				: firstStable > 0
					? { before_block_id: kids[firstStable] ?? null }
					: {};
			const known = server.doc.blocks[id];
			const version = server.versions[id] ?? 1;
			if (!known) {
				ops.push({
					op: "insert",
					id,
					type: block.type,
					content: block.content as unknown as Record<string, never>,
					parent_block_id: parentId,
					...anchor,
				});
			} else {
				if (!stable.has(i)) {
					ops.push({
						op: "move",
						id,
						version,
						parent_block_id: parentId,
						...anchor,
					});
				}
				if (
					known.type !== block.type ||
					!sameContent(known.content, block.content)
				) {
					ops.push({
						op: "update",
						id,
						version,
						...(known.type !== block.type ? { type: block.type } : {}),
						content: block.content as unknown as Record<string, never>,
					});
				}
			}
			visit(id);
		});
	};
	visit(null);

	for (const { block } of flatten(server.doc)) {
		if (doc.blocks[block.id]) continue;
		const parentGone = block.parentId !== null && !doc.blocks[block.parentId];
		if (parentGone) continue;
		ops.push({
			op: "delete",
			id: block.id,
			version: server.versions[block.id] ?? 1,
		});
	}
	return ops;
}

/** Texto local que el servidor no tiene (para no perderlo en un conflicto). */
export function unsavedTexts(
	server: Doc,
	doc: Doc,
): { id: string; type: BlockType; text: string }[] {
	const out: { id: string; type: BlockType; text: string }[] = [];
	for (const { block } of flatten(doc)) {
		const text = textOf(block);
		if (!hasText(block.type) || text.trim() === "") continue;
		const known = server.blocks[block.id];
		if (known && textOf(known) === text) continue;
		out.push({ id: block.id, type: block.type, text });
	}
	return out;
}

/**
 * ¿La respuesta de un lote trae cambios ajenos? Un bloque que el lote no tocó
 * con otra versión, uno nuevo que no insertamos o uno que desapareció sin que
 * lo borráramos (ni a un antepasado). Si es así, el estado local no puede
 * adoptar esas versiones sin más: pisaría el cambio de otra persona.
 */
export function remoteChanges(
	before: ServerState,
	after: ServerState,
	ops: readonly BlockOperation[],
): boolean {
	const touched = new Set<string>();
	const deleted = new Set<string>();
	for (const op of ops) {
		if (op.id) touched.add(op.id);
		if (op.op === "delete") deleted.add(op.id);
	}
	for (const [id, version] of Object.entries(after.versions)) {
		if (touched.has(id)) continue;
		if (before.versions[id] !== version) return true;
	}
	for (const id of Object.keys(before.doc.blocks)) {
		if (after.doc.blocks[id] || touched.has(id)) continue;
		let parent = before.doc.blocks[id]?.parentId ?? null;
		let ours = false;
		while (parent) {
			if (deleted.has(parent)) {
				ours = true;
				break;
			}
			parent = before.doc.blocks[parent]?.parentId ?? null;
		}
		if (!ours) return true;
	}
	return false;
}

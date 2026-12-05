import { routes } from "@/lib/routes";

/**
 * Tipos enlazables (ADR 0011) y adónde lleva cada mención. Algunas rutas de
 * destino (finanzas) pueden ser aún marcadores de su área: se enlaza igual.
 */
export const MENTION_TYPES = [
	"page",
	"project",
	"task",
	"finance_account",
	"finance_transaction",
] as const;

export type MentionType = (typeof MENTION_TYPES)[number];

export function isMentionType(value: string): value is MentionType {
	return (MENTION_TYPES as readonly string[]).includes(value);
}

export const MENTION_LABELS: Record<MentionType, string> = {
	page: "Página",
	project: "Proyecto",
	task: "Tarea",
	finance_account: "Cuenta",
	finance_transaction: "Transacción",
};

export interface MentionTarget {
	type: string;
	id: string;
	/** Proyecto de la tarea, si se conoce (la ruta de una tarea cuelga de su proyecto). */
	projectId?: string | null;
}

/** Ruta de la app para una entidad mencionada, o `null` si no tiene pantalla. */
export function mentionHref(ws: string, target: MentionTarget): string | null {
	switch (target.type) {
		case "page":
			return routes.page(ws, target.id);
		case "project":
			return routes.project(ws, target.id);
		case "task":
			return target.projectId
				? `${routes.project(ws, target.projectId)}?tarea=${encodeURIComponent(target.id)}`
				: null;
		case "finance_account":
			return `${routes.finance(ws)}/cuentas/${target.id}`;
		case "finance_transaction":
			return `${routes.finance(ws)}/movimientos?tx=${encodeURIComponent(target.id)}`;
		default:
			return null;
	}
}

/**
 * Lee el contenido de un bloque de mención. Devuelve `null` si no es una
 * mención válida (tipo con forma de identificador y un UUID).
 */
export function parseMention(content: unknown): MentionTarget | null {
	if (!content || typeof content !== "object") return null;
	const { target_type, target_id } = content as Record<string, unknown>;
	if (typeof target_type !== "string" || typeof target_id !== "string")
		return null;
	if (!/^[a-z][a-z0-9_]{0,39}$/.test(target_type)) return null;
	if (
		!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
			target_id,
		)
	)
		return null;
	return { type: target_type, id: target_id.toLowerCase() };
}

/** Filtro sin tildes por prefijo de palabra, para la lista de menciones. */
export function matchesQuery(label: string, query: string): boolean {
	const norm = (s: string) =>
		s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
	const terms = norm(query).split(/\s+/).filter(Boolean);
	if (terms.length === 0) return true;
	const words = norm(label).split(/[^\p{L}\p{N}]+/u);
	return terms.every((term) => words.some((word) => word.startsWith(term)));
}

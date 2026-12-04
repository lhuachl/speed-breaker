import type { BlockType } from "./model";

/**
 * Atajos de Markdown al principio de un párrafo: el prefijo cambia el tipo y
 * desaparece. Se comprueban al escribir el espacio (o la tercera tilde
 * invertida / el tercer guion), como en los editores de notas habituales.
 */
export interface ShortcutMatch {
	type: BlockType;
	/** Texto que queda tras quitar el prefijo. */
	text: string;
	checked?: boolean;
}

const RULES: { pattern: RegExp; type: BlockType; checked?: boolean }[] = [
	{ pattern: /^### /, type: "heading_3" },
	{ pattern: /^## /, type: "heading_2" },
	{ pattern: /^# /, type: "heading_1" },
	{ pattern: /^[-*+] /, type: "bulleted_list" },
	{ pattern: /^1[.)] /, type: "numbered_list" },
	{ pattern: /^\[ ?\] /, type: "checklist", checked: false },
	{ pattern: /^\[[xX]\] /, type: "checklist", checked: true },
	{ pattern: /^> /, type: "quote" },
	{ pattern: /^```/, type: "code" },
	{ pattern: /^---$/, type: "divider" },
];

/** Atajo que aplica al texto de un párrafo, o `null`. */
export function markdownShortcut(text: string): ShortcutMatch | null {
	for (const rule of RULES) {
		const match = rule.pattern.exec(text);
		if (!match) continue;
		const rest = text.slice(match[0].length);
		return {
			type: rule.type,
			text: rule.type === "divider" ? "" : rest,
			...(rule.checked !== undefined ? { checked: rule.checked } : {}),
		};
	}
	return null;
}

/**
 * Disparador de menú en el texto: `/` (tipos de bloque) o `@` (menciones),
 * al principio del bloque o tras un espacio, sin espacios entre el signo y el
 * cursor. Devuelve la consulta escrita tras el signo y dónde empieza.
 */
export interface Trigger {
	kind: "slash" | "mention";
	query: string;
	/** Índice del signo en el texto. */
	start: number;
	/** Índice del cursor (fin de la consulta). */
	end: number;
}

const MAX_QUERY = 40;

export function findTrigger(text: string, caret: number): Trigger | null {
	const before = text.slice(0, caret);
	const match = /(^|\s)([/@])([^\s/@]*)$/u.exec(before);
	if (!match) return null;
	const sign = match[2];
	const query = match[3] ?? "";
	if (query.length > MAX_QUERY) return null;
	const start = caret - query.length - 1;
	return {
		kind: sign === "/" ? "slash" : "mention",
		query,
		start,
		end: caret,
	};
}

/** Quita la consulta del disparador del texto. */
export function removeTrigger(
	text: string,
	trigger: Pick<Trigger, "start" | "end">,
): { text: string; caret: number } {
	return {
		text: text.slice(0, trigger.start) + text.slice(trigger.end),
		caret: trigger.start,
	};
}

/**
 * Presentación de las descripciones de transacción. La API guarda la de un
 * reverso como `"Reversal: <original>"` (dato en inglés, ADR 0013): la UI la
 * presenta siempre como «Reverso de «<original>»», en el libro, la ficha, las
 * transacciones de un proyecto, Hoy y las menciones.
 */

const REVERSAL_PREFIX = "Reversal: ";

/** Descripción para mostrar, o `null` si no hay ninguna. */
export function localizeDescription(
	kind: string,
	description: string | null | undefined,
): string | null {
	const text = description?.trim();
	if (!text) return null;
	if (kind === "reversal" && text.startsWith(REVERSAL_PREFIX)) {
		return `Reverso de «${text.slice(REVERSAL_PREFIX.length).trim()}»`;
	}
	return text;
}

/** Título de una transacción: su descripción localizada o, si no tiene, el tipo. */
export function transactionTitle(
	tx: { kind: string; description?: string | null },
	kindLabel: (kind: string) => string,
): string {
	return localizeDescription(tx.kind, tx.description) ?? kindLabel(tx.kind);
}

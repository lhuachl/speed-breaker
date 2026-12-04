import { parseSnippet, type SnippetPart } from "@/lib/search";

/**
 * Fragmento de búsqueda seguro. La API ya escapa el texto y solo marca con
 * `<b>`, pero por defensa se quita cualquier otra etiqueta antes de trocear,
 * y nunca se inyecta HTML: se pinta como texto y `<mark>`.
 */
export function snippetParts(
	snippet: string | null | undefined,
): SnippetPart[] {
	if (!snippet) return [];
	const onlyBold = snippet
		// Elementos peligrosos con su contenido.
		.replace(
			/<(script|style|iframe|object|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
			"",
		)
		// Cualquier otra etiqueta salvo <b> y </b> exactas.
		.replace(/<(?!\/?b>)[^>]*>/gi, "")
		// Un `<` suelto sin cerrar.
		.replace(/<(?!\/?b>)/gi, "");
	return parseSnippet(onlyBold)
		.map((part) => ({
			...part,
			// Un <b> o </b> sin pareja se queda como texto: se quita.
			text: part.text.replace(/<\/?b>/g, ""),
		}))
		.filter(
			(part) =>
				part.text !== "" && (part.text.trim() !== "" || !part.highlight),
		);
}

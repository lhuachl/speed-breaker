/**
 * Fragmentos de búsqueda. La API marca los términos con `<b>` y escapa el
 * resto (`&amp; &lt; &gt; &quot;`). En vez de inyectar HTML, se trocea en
 * texto normal y resaltado.
 */
export interface SnippetPart {
	text: string;
	highlight: boolean;
}

const ENTITIES: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&#39;": "'",
};

function decodeEntities(text: string): string {
	return text.replace(
		/&(amp|lt|gt|quot|#39);/g,
		(entity) => ENTITIES[entity] ?? entity,
	);
}

export function parseSnippet(snippet: string): SnippetPart[] {
	const parts: SnippetPart[] = [];
	const pattern = /<b>(.*?)<\/b>/gs;
	let last = 0;
	for (const match of snippet.matchAll(pattern)) {
		const index = match.index ?? 0;
		if (index > last)
			parts.push({
				text: decodeEntities(snippet.slice(last, index)),
				highlight: false,
			});
		parts.push({ text: decodeEntities(match[1] ?? ""), highlight: true });
		last = index + match[0].length;
	}
	if (last < snippet.length)
		parts.push({ text: decodeEntities(snippet.slice(last)), highlight: false });
	return parts.filter((part) => part.text.length > 0);
}

/** Minúsculas y sin tildes: «Páginas» → «paginas». */
export function normalizeText(text: string): string {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Filtro de la paleta ⌘K: cada palabra buscada debe ser el principio de alguna
 * palabra del comando (sin tildes). Más preciso que el filtro difuso de cmdk,
 * que con «pan» también encontraba «Tiempo».
 */
export function paletteFilter(
	value: string,
	search: string,
	keywords: string[] = [],
): number {
	const words = normalizeText([value, ...keywords].join(" ")).split(
		/[^a-z0-9]+/,
	);
	const terms = normalizeText(search).split(/\s+/).filter(Boolean);
	if (terms.length === 0) return 1;
	return terms.every((term) => words.some((word) => word.startsWith(term)))
		? 1
		: 0;
}

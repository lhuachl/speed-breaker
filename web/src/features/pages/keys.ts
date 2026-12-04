import { qk } from "@/lib/query";

/** Claves de TanStack Query del área de páginas (todas bajo `qk.area(ws, "pages")`). */
export const pageKeys = {
	all: (ws: string) => qk.area(ws, "pages"),
	roots: (ws: string, archived: boolean) =>
		[...qk.area(ws, "pages"), "roots", archived] as const,
	children: (ws: string, id: string) =>
		[...qk.area(ws, "pages"), "children", id] as const,
	detail: (ws: string, id: string) =>
		[...qk.area(ws, "pages"), "detail", id] as const,
	blocks: (ws: string, id: string) =>
		[...qk.area(ws, "pages"), "blocks", id] as const,
	backlinks: (ws: string, id: string) =>
		[...qk.area(ws, "pages"), "backlinks", id] as const,
	search: (ws: string, q: string, limit: number) =>
		[...qk.area(ws, "pages"), "search", q, limit] as const,
	mention: (ws: string, type: string, id: string) =>
		[...qk.area(ws, "pages"), "mention", type, id] as const,
	mentionOptions: (ws: string, kind: string) =>
		[...qk.area(ws, "pages"), "mention-options", kind] as const,
};

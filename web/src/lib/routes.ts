/**
 * Rutas de la app (en español). Toda la navegación pasa por estos
 * constructores: así un cambio de URL se hace en un solo sitio.
 */
export const routes = {
	login: (next?: string) =>
		next ? `/entrar?next=${encodeURIComponent(next)}` : "/entrar",
	register: (next?: string) =>
		next ? `/registro?next=${encodeURIComponent(next)}` : "/registro",
	invitation: (token: string) =>
		`/invitacion?token=${encodeURIComponent(token)}`,
	hoy: (ws: string) => `/w/${ws}/hoy`,
	projects: (ws: string) => `/w/${ws}/proyectos`,
	project: (ws: string, id: string) => `/w/${ws}/proyectos/${id}`,
	time: (ws: string) => `/w/${ws}/tiempo`,
	pages: (ws: string) => `/w/${ws}/paginas`,
	page: (ws: string, id: string) => `/w/${ws}/paginas/${id}`,
	search: (ws: string, q?: string) =>
		q ? `/w/${ws}/buscar?q=${encodeURIComponent(q)}` : `/w/${ws}/buscar`,
	finance: (ws: string) => `/w/${ws}/finanzas`,
	settings: (ws: string) => `/w/${ws}/ajustes`,
} as const;

/** Secciones de primer nivel bajo `/w/[ws]/`, en el orden del riel. */
export type Section =
	| "hoy"
	| "proyectos"
	| "tiempo"
	| "paginas"
	| "finanzas"
	| "ajustes"
	| "buscar";

/**
 * Destino seguro tras iniciar sesión: solo rutas internas de la app. Evita
 * redirecciones abiertas (`//evil.example`, `https:…`, `/\evil`).
 */
export function safeNext(
	next: string | null | undefined,
	fallback = "/",
): string {
	if (!next) return fallback;
	if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\"))
		return fallback;
	if (next.startsWith("/bff/")) return fallback;
	return next;
}

/** Workspace y sección de una ruta `/w/<ws>/<sección>/…`, o `null` fuera del área de trabajo. */
export function parseWorkspacePath(
	pathname: string,
): { ws: string; section: string } | null {
	const match = /^\/w\/([^/]+)(?:\/([^/]+))?/.exec(pathname);
	if (!match?.[1]) return null;
	return { ws: match[1], section: match[2] ?? "hoy" };
}

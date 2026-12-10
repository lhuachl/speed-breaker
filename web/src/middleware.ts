import { defineMiddleware } from "astro:middleware";
import { parseWorkspacePath, routes, safeNext } from "@/lib/routes";
import { readSession } from "@/lib/server/session";
import { errorEnvelope, getJson } from "@/lib/server/upstream";

/** Rutas que se ven sin sesión. Todo lo demás exige una cookie de sesión. */
const PUBLIC_PATHS = new Set([
	"/entrar",
	"/registro",
	"/verificar",
	"/invitations/accept",
	"/404",
	"/favicon.svg",
]);
const PUBLIC_PREFIXES = [
	"/bff/auth/",
	"/bff/health",
	"/_astro/",
	"/_image",
	"/fonts/",
];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CSRF (ADR 0014): además de SameSite=Strict, toda petición que cambia estado
 * debe venir del mismo origen. Se usa `Sec-Fetch-Site` y, si el navegador no
 * lo envía, `Origin` contra `Host` (detrás de Caddy el protocolo interno es
 * http, así que solo se compara el host).
 */
function isSameOrigin(request: Request): boolean {
	const site = request.headers.get("sec-fetch-site");
	if (site) return site === "same-origin";
	const origin = request.headers.get("origin");
	const host = request.headers.get("host");
	if (!origin || !host) return false;
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}

interface WorkspacePage {
	data: { id: string; kind: string }[];
}

export const onRequest = defineMiddleware(async (ctx, next) => {
	const { pathname } = ctx.url;
	const session = readSession(ctx.cookies);
	ctx.locals.hasSession = Boolean(session.refresh || session.access);

	if (pathname.startsWith("/bff/") && !SAFE_METHODS.has(ctx.request.method)) {
		if (!isSameOrigin(ctx.request)) {
			return errorEnvelope(403, "FORBIDDEN", "Cross-site request rejected.");
		}
	}

	const isPublic =
		PUBLIC_PATHS.has(pathname) ||
		PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));

	if (pathname === "/") {
		if (!ctx.locals.hasSession) return ctx.redirect(routes.login(), 302);
		const workspaces = await getJson<WorkspacePage>(
			ctx,
			"workspaces?limit=100",
		);
		if (!workspaces) return ctx.redirect(routes.login(), 302);
		const target =
			workspaces.data.find((w) => w.kind === "personal") ?? workspaces.data[0];
		if (!target) return ctx.redirect(routes.login(), 302);
		return ctx.redirect(routes.hoy(target.id), 302);
	}

	if (
		(pathname === "/entrar" || pathname === "/registro") &&
		ctx.locals.hasSession
	) {
		return ctx.redirect(safeNext(ctx.url.searchParams.get("next")), 302);
	}

	if (!isPublic && !ctx.locals.hasSession && !pathname.startsWith("/bff/")) {
		return ctx.redirect(routes.login(`${pathname}${ctx.url.search}`), 302);
	}

	// `/w/<ws>/…` solo con un id de workspace bien formado; si no, 404 sin
	// llegar a la API.
	const workspace = parseWorkspacePath(pathname);
	if (pathname.startsWith("/w/") && (!workspace || !UUID.test(workspace.ws))) {
		return ctx.rewrite("/404");
	}

	const response = await next();
	response.headers.set("x-content-type-options", "nosniff");
	response.headers.set("referrer-policy", "same-origin");
	// SAMEORIGIN y no DENY: en desarrollo el ClientRouter de Astro precarga las
	// páginas con islas client:only en un iframe del mismo origen. Ningún otro
	// origen puede enmarcar la app (clickjacking).
	response.headers.set("x-frame-options", "SAMEORIGIN");
	response.headers.set("content-security-policy", "frame-ancestors 'self'");
	if (!pathname.startsWith("/_astro/")) {
		response.headers.set("cache-control", "no-store");
	}
	return response;
});

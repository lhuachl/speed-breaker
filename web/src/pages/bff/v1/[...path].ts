import type { APIRoute } from "astro";
import {
	callApiAuthenticated,
	errorEnvelope,
	relayResponse,
	unauthenticated,
	upstreamHeaders,
} from "@/lib/server/upstream";

/**
 * Proxy autenticado: `/bff/v1/<ruta>` → `${API_URL}/api/v1/<ruta>` con el
 * access token de la cookie (ADR 0014). El navegador nunca ve un token.
 *
 * Las rutas de autenticación no pasan por aquí: devuelven tokens y tienen sus
 * propios endpoints en `/bff/auth/*`, que los guardan en cookies.
 */
const BLOCKED_PREFIXES = ["auth/"];

export const ALL: APIRoute = async (ctx) => {
	const path = ctx.params.path ?? "";
	const segments = path.split("/");
	if (
		!path ||
		segments.some((s) => s === "" || s === "." || s === "..") ||
		/%2f|%5c|%2e/i.test(path) ||
		BLOCKED_PREFIXES.some((prefix) => path.startsWith(prefix))
	) {
		return errorEnvelope(404, "RESOURCE_NOT_FOUND", "Unknown BFF route.");
	}

	const method = ctx.request.method.toUpperCase();
	const hasBody = !["GET", "HEAD"].includes(method);
	const body = hasBody ? await ctx.request.arrayBuffer() : null;

	try {
		const result = await callApiAuthenticated(ctx, {
			method,
			path: `${path}${ctx.url.search}`,
			body,
			headers: upstreamHeaders(ctx.request),
		});
		if (!result) return unauthenticated();
		return relayResponse(result.response, result.body);
	} catch {
		return errorEnvelope(
			503,
			"SERVICE_UNAVAILABLE",
			"The API is not reachable.",
		);
	}
};

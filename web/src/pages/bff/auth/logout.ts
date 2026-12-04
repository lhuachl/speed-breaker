import type { APIRoute } from "astro";
import { serverConfig } from "@/lib/server/config";
import { clearSession, readSession } from "@/lib/server/session";
import { upstreamHeaders } from "@/lib/server/upstream";

/**
 * `POST /bff/auth/logout`: cierra la sesión en la API (revoca la familia del
 * refresh token) y borra las cookies. Siempre responde 204: aunque la API no
 * conteste, el navegador queda sin sesión.
 */
export const POST: APIRoute = async (ctx) => {
	const { refresh } = readSession(ctx.cookies);
	if (refresh) {
		const headers = upstreamHeaders(ctx.request);
		headers.set("content-type", "application/json");
		try {
			await fetch(`${serverConfig().apiUrl}/api/v1/auth/logout`, {
				method: "POST",
				headers,
				body: JSON.stringify({ refresh_token: refresh }),
			});
		} catch {
			// La cookie se borra igualmente; la sesión caducará sola en la API.
		}
	}
	clearSession(ctx.cookies);
	return new Response(null, {
		status: 204,
		headers: { "cache-control": "no-store" },
	});
};

import type { APIRoute } from "astro";

/** Salud del proceso web, para el HEALTHCHECK de la imagen. No consulta la API. */
export const GET: APIRoute = () =>
	new Response(JSON.stringify({ status: "ok" }), {
		headers: {
			"content-type": "application/json",
			"cache-control": "no-store",
		},
	});

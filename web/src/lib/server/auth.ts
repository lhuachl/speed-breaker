import type { APIContext } from "astro";
import { serverConfig } from "./config";
import { storeSession, type TokenPair } from "./session";
import { errorEnvelope, relayResponse, upstreamHeaders } from "./upstream";

interface AuthOutcome {
	user: unknown;
	tokens: TokenPair;
}

/** Campos que acepta cada ruta de autenticación; el resto se descarta. */
const ALLOWED_FIELDS = {
	"auth/login": ["email", "password"],
	"auth/register": ["display_name", "email", "password", "timezone", "next"],
	"auth/verify-email": ["token"],
	"auth/resend-verification": ["email"],
} as const;

type AuthRoute = keyof typeof ALLOWED_FIELDS;

/** Envía a la API solo los campos permitidos del cuerpo JSON de la petición. */
async function callAuth(ctx: APIContext, route: AuthRoute): Promise<Response> {
	let input: Record<string, unknown>;
	try {
		input = (await ctx.request.json()) as Record<string, unknown>;
	} catch {
		return errorEnvelope(422, "VALIDATION_FAILED", "Body must be JSON.");
	}
	const payload: Record<string, unknown> = {};
	for (const field of ALLOWED_FIELDS[route]) {
		if (input[field] !== undefined) payload[field] = input[field];
	}

	const headers = upstreamHeaders(ctx.request);
	headers.set("content-type", "application/json");
	headers.set("accept", "application/json");

	try {
		return await fetch(`${serverConfig().apiUrl}/api/v1/${route}`, {
			method: "POST",
			headers,
			body: JSON.stringify(payload),
		});
	} catch {
		return errorEnvelope(
			503,
			"SERVICE_UNAVAILABLE",
			"The API is not reachable.",
		);
	}
}

/**
 * Registro y reenvío: no abren sesión. La respuesta de la API (la misma exista o
 * no la cuenta, o su sobre de error) vuelve tal cual.
 */
export async function relayAuth(
	ctx: APIContext,
	route: "auth/register" | "auth/resend-verification",
): Promise<Response> {
	const upstream = await callAuth(ctx, route);
	return relayResponse(upstream, await upstream.arrayBuffer());
}

/**
 * Login o verificación del correo. Si sale bien, guarda los tokens en cookies y
 * responde solo `{ user }`: los tokens nunca llegan al navegador. Los errores
 * de la API (422, 401, 403, 429) se devuelven tal cual, con su sobre común.
 */
export async function authenticate(
	ctx: APIContext,
	route: "auth/login" | "auth/verify-email",
): Promise<Response> {
	const upstream = await callAuth(ctx, route);
	if (!upstream.ok) {
		return relayResponse(upstream, await upstream.arrayBuffer());
	}

	const outcome = (await upstream.json()) as AuthOutcome;
	storeSession(ctx.cookies, ctx.url, outcome.tokens);
	return new Response(JSON.stringify({ user: outcome.user }), {
		status: upstream.status,
		headers: {
			"content-type": "application/json",
			"cache-control": "no-store",
		},
	});
}

import { createHash } from "node:crypto";
import type { APIContext } from "astro";
import { serverConfig } from "./config";
import {
	clearSession,
	readSession,
	storeSession,
	type TokenPair,
} from "./session";

type Ctx = Pick<APIContext, "cookies" | "url" | "request">;

/** Cabeceras de la petición del navegador que viajan a la API. */
const FORWARDED_REQUEST_HEADERS = [
	"accept",
	"content-type",
	"idempotency-key",
] as const;

/** Cabeceras de la respuesta de la API que vuelven al navegador. */
const FORWARDED_RESPONSE_HEADERS = [
	"content-type",
	"x-request-id",
	"retry-after",
	"location",
	"idempotency-replayed",
] as const;

/** Sobre de error común de la API (ADR 0013), para los errores que genera el propio BFF. */
export function errorEnvelope(
	status: number,
	code: string,
	message: string,
): Response {
	return new Response(
		JSON.stringify({ error: { code, message, details: {}, request_id: null } }),
		{
			status,
			headers: {
				"content-type": "application/json",
				"cache-control": "no-store",
			},
		},
	);
}

export function unauthenticated(): Response {
	return errorEnvelope(401, "UNAUTHENTICATED", "Session expired or missing.");
}

/**
 * Cabeceras comunes hacia la API. Detrás de Caddy (`TRUST_FORWARDED_FOR=true`)
 * reenvía la IP del cliente: la API usa la última entrada de `X-Forwarded-For`.
 */
export function upstreamHeaders(request: Request): Headers {
	const headers = new Headers();
	for (const name of FORWARDED_REQUEST_HEADERS) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}
	if (serverConfig().trustForwardedFor) {
		const forwarded = request.headers.get("x-forwarded-for");
		const client = forwarded?.split(",").pop()?.trim();
		if (client) headers.set("x-forwarded-for", client);
	}
	return headers;
}

/** Copia la respuesta de la API sin cabeceras de transporte ni cookies. */
export function relayResponse(
	upstream: Response,
	body: ArrayBuffer | null,
): Response {
	const headers = new Headers({ "cache-control": "no-store" });
	for (const name of FORWARDED_RESPONSE_HEADERS) {
		const value = upstream.headers.get(name);
		if (value) headers.set(name, value);
	}
	const empty =
		upstream.status === 204 || upstream.status === 304 || !body?.byteLength;
	return new Response(empty ? null : body, {
		status: upstream.status,
		headers,
	});
}

// ---------------------------------------------------------------- refresh

/**
 * Refrescos en curso o recién resueltos, por hash del refresh token.
 *
 * La API rota el refresh token en cada uso y, si alguien reutiliza uno ya
 * rotado, revoca toda la familia (ADR 0006). Si el navegador lanza varias
 * peticiones a la vez con el access token caducado, todas llegan con el mismo
 * refresh token: solo la primera llama a la API y las demás reciben el mismo
 * par nuevo. El resultado se guarda unos segundos para las que llegan tarde.
 */
const inflight = new Map<
	string,
	{ promise: Promise<TokenPair | null>; until: number }
>();
const REFRESH_REUSE_MS = 20_000;

function keyOf(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

export async function refreshTokens(
	refreshToken: string,
	request: Request,
): Promise<TokenPair | null> {
	const now = Date.now();
	for (const [key, entry] of inflight) {
		if (entry.until < now) inflight.delete(key);
	}
	const key = keyOf(refreshToken);
	const cached = inflight.get(key);
	if (cached) return cached.promise;

	const promise = (async () => {
		const headers = upstreamHeaders(request);
		headers.set("content-type", "application/json");
		headers.set("accept", "application/json");
		try {
			const response = await fetch(
				`${serverConfig().apiUrl}/api/v1/auth/refresh`,
				{
					method: "POST",
					headers,
					body: JSON.stringify({ refresh_token: refreshToken }),
				},
			);
			if (!response.ok) return null;
			return (await response.json()) as TokenPair;
		} catch {
			return null;
		}
	})();
	inflight.set(key, { promise, until: now + REFRESH_REUSE_MS });
	const result = await promise;
	// Un fallo no se cachea: el siguiente intento vuelve a preguntar a la API.
	if (!result) inflight.delete(key);
	return result;
}

// ----------------------------------------------------------- authenticated

export interface UpstreamInit {
	method: string;
	/** Ruta bajo /api/v1, sin barra inicial, con su query string. */
	path: string;
	body?: ArrayBuffer | null;
	headers?: Headers;
}

/**
 * Llama a la API con el access token de la cookie. Si no hay access token o la
 * API responde 401, refresca una vez (guardando el par rotado) y reintenta. Si
 * el refresco falla, borra la sesión y devuelve `null`.
 */
export async function callApiAuthenticated(
	ctx: Ctx,
	init: UpstreamInit,
): Promise<{ response: Response; body: ArrayBuffer | null } | null> {
	const { access, refresh } = readSession(ctx.cookies);
	if (!access && !refresh) return null;

	let token = access;
	let refreshed = false;

	const renew = async (): Promise<boolean> => {
		if (!refresh || refreshed) return false;
		refreshed = true;
		const pair = await refreshTokens(refresh, ctx.request);
		if (!pair) return false;
		storeSession(ctx.cookies, ctx.url, pair);
		token = pair.access_token;
		return true;
	};

	if (!token && !(await renew())) {
		clearSession(ctx.cookies);
		return null;
	}

	const send = async () => {
		const headers = new Headers(init.headers ?? upstreamHeaders(ctx.request));
		headers.set("authorization", `Bearer ${token}`);
		const response = await fetch(
			`${serverConfig().apiUrl}/api/v1/${init.path}`,
			{
				method: init.method,
				headers,
				body: init.body && init.body.byteLength > 0 ? init.body : null,
				redirect: "manual",
			},
		);
		const body = response.status === 204 ? null : await response.arrayBuffer();
		return { response, body };
	};

	let result = await send();
	if (result.response.status === 401) {
		if (!(await renew())) {
			clearSession(ctx.cookies);
			return null;
		}
		result = await send();
		if (result.response.status === 401) {
			clearSession(ctx.cookies);
			return null;
		}
	}
	return result;
}

/** Atajo para el servidor: GET JSON autenticado, o `null` sin sesión válida. */
export async function getJson<T>(ctx: Ctx, path: string): Promise<T | null> {
	const result = await callApiAuthenticated(ctx, {
		method: "GET",
		path,
		headers: new Headers({ accept: "application/json" }),
	});
	if (!result?.response.ok || !result.body) return null;
	return JSON.parse(new TextDecoder().decode(result.body)) as T;
}

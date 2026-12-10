/**
 * Llamadas sin sesión. Registrarse no abre sesión (ADR 0015): la API responde
 * lo mismo exista o no la cuenta, y el email se confirma en la web.
 */
import type { Schema } from "./client";
import { ApiError, toApiError } from "./errors";
import { type FetchFn, fetchWithTimeout, globalFetch, readJson } from "./http";

async function post(
	server: string,
	path: string,
	body: unknown,
	fetchFn: FetchFn,
): Promise<unknown> {
	let response: Response;
	try {
		response = await fetchWithTimeout(fetchFn, `${server}/api/v1${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
			},
			body: JSON.stringify(body),
		});
	} catch (cause) {
		throw new ApiError(0, "NETWORK_ERROR", String(cause));
	}
	const data = await readJson(response);
	if (!response.ok) throw toApiError(response, data);
	return data;
}

function isOutcome(value: unknown): value is Schema<"AuthOutcome"> {
	const tokens = (value as { tokens?: Record<string, unknown> } | null)?.tokens;
	return Boolean(tokens?.access_token && tokens.refresh_token);
}

export async function login(
	server: string,
	body: Schema<"LoginRequest">,
	fetchFn: FetchFn = globalFetch,
): Promise<Schema<"AuthOutcome">> {
	const data = await post(server, "/auth/login", body, fetchFn);
	if (!isOutcome(data)) {
		throw new ApiError(502, "UNKNOWN", "unexpected login response");
	}
	return data;
}

export async function register(
	server: string,
	body: Schema<"RegisterRequest">,
	fetchFn: FetchFn = globalFetch,
): Promise<void> {
	await post(server, "/auth/register", body, fetchFn);
}

export async function resendVerification(
	server: string,
	email: string,
	fetchFn: FetchFn = globalFetch,
): Promise<void> {
	await post(server, "/auth/resend-verification", { email }, fetchFn);
}

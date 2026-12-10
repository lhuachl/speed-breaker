/**
 * Llamadas sin sesión. El contrato de registro está cambiando (verificación de
 * email): `register` acepta tanto la respuesta nueva (202
 * `verification_sent`, sin tokens) como la actual (201 con tokens).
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

export type RegisterResult =
	| { kind: "session"; outcome: Schema<"AuthOutcome"> }
	| { kind: "verification_sent" };

export async function register(
	server: string,
	body: Schema<"RegisterRequest">,
	fetchFn: FetchFn = globalFetch,
): Promise<RegisterResult> {
	const data = await post(server, "/auth/register", body, fetchFn);
	return isOutcome(data)
		? { kind: "session", outcome: data }
		: { kind: "verification_sent" };
}

export async function resendVerification(
	server: string,
	email: string,
	fetchFn: FetchFn = globalFetch,
): Promise<void> {
	await post(server, "/auth/resend-verification", { email }, fetchFn);
}

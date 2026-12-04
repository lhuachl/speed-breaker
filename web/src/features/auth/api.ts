import { ApiError, toApiError } from "@/lib/api/client";

/**
 * POST JSON a una ruta de sesión del BFF (`/bff/auth/*`). Devuelve el cuerpo o
 * lanza `ApiError` con el sobre de la API. Nunca recibe tokens: el BFF los
 * guarda en cookies httpOnly.
 */
export async function postSession<T>(path: string, body: unknown): Promise<T> {
	let response: Response;
	try {
		response = await fetch(path, {
			method: "POST",
			credentials: "same-origin",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
			},
			body: JSON.stringify(body),
		});
	} catch (cause) {
		throw new ApiError(0, "NETWORK_ERROR", String(cause));
	}
	const text = await response.text();
	let data: unknown = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = null;
	}
	if (!response.ok) throw toApiError(response, data);
	return data as T;
}

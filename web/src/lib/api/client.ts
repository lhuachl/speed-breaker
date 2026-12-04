import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

/**
 * Rutas de la API sin el prefijo `/api/v1`: el navegador las pide al BFF en
 * `/bff/v1/...`, que añade el token y las reenvía (ADR 0014). Así las rutas del
 * cliente coinciden con las tablas del README: `/workspaces/{workspace_id}/projects`.
 */
export type ApiPaths = {
	[K in keyof paths as K extends `/api/v1${infer Rest}`
		? Rest
		: never]: paths[K];
};

/** Esquemas del contrato OpenAPI, por nombre: `Schema<"ProjectView">`. */
export type Schema<Name extends keyof components["schemas"]> =
	components["schemas"][Name];

export const BFF_BASE = "/bff/v1";

function baseUrl(): string {
	// En el navegador, relativo al origen. En SSR y en pruebas no hay origen: los
	// hooks no llaman a la API en el servidor, pero el cliente debe construirse.
	if (typeof window !== "undefined" && window.location?.origin) {
		return `${window.location.origin}${BFF_BASE}`;
	}
	return `http://localhost${BFF_BASE}`;
}

/** Cliente tipado. Úsalo siempre con `unwrap` (lanza `ApiError`) dentro de TanStack Query. */
export const api = createClient<ApiPaths>({
	baseUrl: baseUrl(),
	credentials: "same-origin",
	// Se resuelve en cada llamada (no al crear el cliente): las pruebas pueden simularlo.
	fetch: (request: Request) => globalThis.fetch(request),
	headers: { accept: "application/json" },
});

// ------------------------------------------------------------------ errores

/** Sobre de error común de la API (ADR 0013). */
export interface ErrorEnvelope {
	error: {
		code: string;
		message: string;
		details: Record<string, unknown>;
		request_id: string | null;
	};
}

/**
 * Error de una llamada a la API. El contrato es `code` (y `details.fields` en
 * `VALIDATION_FAILED`); `message` es texto en inglés para desarrolladores y la
 * UI nunca lo muestra sin traducir (ver `lib/errors.ts`).
 */
export class ApiError extends Error {
	readonly status: number;
	readonly code: string;
	readonly details: Record<string, unknown>;
	readonly requestId: string | null;

	constructor(
		status: number,
		code: string,
		message: string,
		details: Record<string, unknown> = {},
		requestId: string | null = null,
	) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
		this.details = details;
		this.requestId = requestId;
	}

	/** Errores por campo de `VALIDATION_FAILED`: `{ email: "must be ..." }`. */
	get fields(): Record<string, string> {
		const fields = this.details.fields;
		if (fields && typeof fields === "object")
			return fields as Record<string, string>;
		return {};
	}
}

export function isApiError(error: unknown): error is ApiError {
	return error instanceof ApiError;
}

function isEnvelope(value: unknown): value is ErrorEnvelope {
	if (!value || typeof value !== "object") return false;
	const inner = (value as { error?: unknown }).error;
	return Boolean(inner && typeof inner === "object" && "code" in inner);
}

/** Convierte una respuesta fallida en `ApiError`, con o sin sobre. */
export function toApiError(response: Response, body: unknown): ApiError {
	if (isEnvelope(body)) {
		const { code, message, details, request_id } = body.error;
		return new ApiError(
			response.status,
			code,
			message,
			details ?? {},
			request_id ?? response.headers.get("x-request-id"),
		);
	}
	return new ApiError(
		response.status,
		response.status >= 500 ? "INTERNAL_ERROR" : "UNKNOWN",
		`HTTP ${response.status}`,
		{},
		response.headers.get("x-request-id"),
	);
}

type FetchResult = { data?: unknown; error?: unknown; response: Response };

/**
 * Desenvuelve el resultado de `api.GET/POST/...`: devuelve `data` o lanza
 * `ApiError`. Un fallo de red se convierte en `NETWORK_ERROR` (estado 0).
 */
export async function unwrap<R extends FetchResult>(
	request: Promise<R>,
): Promise<Exclude<R["data"], undefined>> {
	let result: R;
	try {
		result = await request;
	} catch (cause) {
		if (cause instanceof ApiError) throw cause;
		throw new ApiError(0, "NETWORK_ERROR", String(cause));
	}
	if (!result.response.ok) throw toApiError(result.response, result.error);
	return result.data as Exclude<R["data"], undefined>;
}

/** Recorre todas las páginas de un listado por cursor (máximo 100 por página). */
export async function fetchAllPages<T>(
	fetchPage: (
		cursor: string | undefined,
	) => Promise<{ data: T[]; next_cursor?: string | null }>,
	maxPages = 20,
): Promise<T[]> {
	const items: T[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < maxPages; page++) {
		const result = await fetchPage(cursor);
		items.push(...result.data);
		if (!result.next_cursor) break;
		cursor = result.next_cursor;
	}
	return items;
}

/** Clave nueva para operaciones que no deben repetirse (ADR 0009). */
export function idempotencyKey(): string {
	return crypto.randomUUID();
}

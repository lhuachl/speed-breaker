/**
 * Cliente tipado generado desde `web/src/lib/api/openapi.json` (`pnpm gen:api`).
 * Habla directamente con la API: las rutas son las del README sin `/api/v1`.
 */
import createClient from "openapi-fetch";
import type { components, paths } from "../../generated/api";
import { ApiError, toApiError } from "./errors";

export type ApiPaths = {
	[K in keyof paths as K extends `/api/v1${infer Rest}`
		? Rest
		: never]: paths[K];
};

export type Schema<Name extends keyof components["schemas"]> =
	components["schemas"][Name];

export function createApi(
	server: string,
	fetchFn: (request: Request) => Promise<Response>,
) {
	return createClient<ApiPaths>({
		baseUrl: `${server}/api/v1`,
		fetch: fetchFn,
		headers: { accept: "application/json" },
	});
}

export type Api = ReturnType<typeof createApi>;

type FetchResult = { data?: unknown; error?: unknown; response: Response };

/** Devuelve `data` o lanza `ApiError`; un fallo de red es `NETWORK_ERROR`. */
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

/** Recorre las páginas de un listado por cursor (máximo 100 por página). */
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

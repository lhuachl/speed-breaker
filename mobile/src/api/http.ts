/** `fetch` con límite de tiempo: React Native no trae uno por defecto. */
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 30_000;

export async function fetchWithTimeout(
	fetchFn: FetchFn,
	url: string,
	init: RequestInit,
	timeoutMs = TIMEOUT_MS,
): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetchFn(url, { ...init, signal: controller.signal });
	} finally {
		clearTimeout(timer);
	}
}

/** `fetch` global, resuelto en cada llamada (las pruebas lo sustituyen). */
export const globalFetch: FetchFn = (url, init) => globalThis.fetch(url, init);

export async function readJson(response: Response): Promise<unknown> {
	const text = await response.text();
	try {
		return text ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

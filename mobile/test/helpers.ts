import type { SecureStorage } from "@/api/session";

/** Respuesta mínima de `fetch` para las pruebas. */
export function json(status: number, body: unknown): Response {
	const text = body === undefined ? "" : JSON.stringify(body);
	return new Response(status === 204 ? null : text, {
		status,
		headers: { "content-type": "application/json" },
	});
}

export function memoryStorage(): SecureStorage & {
	values: Map<string, string>;
} {
	const values = new Map<string, string>();
	return {
		values,
		getItem: async (key) => values.get(key) ?? null,
		setItem: async (key, value) => void values.set(key, value),
		deleteItem: async (key) => void values.delete(key),
	};
}

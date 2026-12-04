import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api/client";
import { routes } from "@/lib/routes";

/**
 * Claves de TanStack Query. Todo lo de un workspace empieza por
 * `["ws", wsId, área, ...]`, así se invalida por área sin conocer los detalles:
 * `queryClient.invalidateQueries({ queryKey: qk.area(ws, "time") })`.
 *
 * Cada área añade sus claves en su propio `src/features/<área>/keys.ts`
 * partiendo de `qk.area(ws, "<área>")`; no hace falta tocar este archivo.
 */
export const qk = {
	me: () => ["me"] as const,
	workspaces: () => ["workspaces"] as const,
	area: (ws: string, area: string) => ["ws", ws, area] as const,
	projects: (ws: string, filter: Record<string, unknown> = {}) =>
		["ws", ws, "projects", "list", filter] as const,
	project: (ws: string, id: string) =>
		["ws", ws, "projects", "detail", id] as const,
	tasks: (
		ws: string,
		projectId: string,
		filter: Record<string, unknown> = {},
	) => ["ws", ws, "tasks", "by-project", projectId, filter] as const,
	timer: (ws: string) => ["ws", ws, "time", "timer"] as const,
	timeSummary: (ws: string, from: string, to: string) =>
		["ws", ws, "time", "summary", from, to] as const,
	timeEntries: (ws: string, filter: Record<string, unknown>) =>
		["ws", ws, "time", "entries", filter] as const,
	currencies: (ws: string) => ["ws", ws, "finance", "currencies"] as const,
	economics: (ws: string, projectId: string, from: string, to: string) =>
		["ws", ws, "analytics", "economics", projectId, from, to] as const,
	projectTransactions: (ws: string, projectId: string) =>
		["ws", ws, "projects", "transactions", projectId] as const,
	search: (ws: string, q: string) => ["ws", ws, "search", q] as const,
};

let redirecting = false;

/** Sesión caducada (401 tras el refresco del BFF): vuelve a /entrar con `next`. */
export function handleUnauthenticated(error: unknown): void {
	if (!isApiError(error) || error.status !== 401) return;
	if (typeof window === "undefined" || redirecting) return;
	redirecting = true;
	const here = `${window.location.pathname}${window.location.search}`;
	window.location.assign(routes.login(here));
}

function createQueryClient(): QueryClient {
	return new QueryClient({
		queryCache: new QueryCache({ onError: handleUnauthenticated }),
		mutationCache: new MutationCache({ onError: handleUnauthenticated }),
		defaultOptions: {
			queries: {
				staleTime: 30_000,
				refetchOnWindowFocus: true,
				retry: (failureCount, error) => {
					if (isApiError(error) && error.status > 0 && error.status < 500)
						return false;
					return failureCount < 2;
				},
			},
			mutations: { retry: false },
		},
	});
}

let browserClient: QueryClient | undefined;

/**
 * Un solo `QueryClient` por pestaña, compartido por todas las islas React (el
 * riel, la barra superior y la pantalla): el estado del temporizador es uno.
 * En el servidor se crea uno por render para no mezclar datos de usuarios.
 */
export function getQueryClient(): QueryClient {
	if (typeof window === "undefined") return createQueryClient();
	browserClient ??= createQueryClient();
	return browserClient;
}

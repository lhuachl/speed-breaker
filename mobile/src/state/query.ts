import { focusManager, QueryClient } from "@tanstack/react-query";
import { AppState } from "react-native";
import { isApiError } from "@/api/errors";

/**
 * Claves como en la web: todo lo de un workspace empieza por
 * `["ws", ws, área, …]` y se invalida por área.
 */
export const qk = {
	me: () => ["me"] as const,
	workspaces: () => ["workspaces"] as const,
	area: (ws: string, area: string) => ["ws", ws, area] as const,
	timer: (ws: string) => ["ws", ws, "time", "timer"] as const,
};

export function createQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: 30_000,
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

/** Al volver a primer plano se refrescan los datos (temporizador incluido). */
export function watchAppFocus(): () => void {
	const sub = AppState.addEventListener("change", (state) => {
		focusManager.setFocused(state === "active");
	});
	return () => sub.remove();
}

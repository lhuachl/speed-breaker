import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";

/**
 * Renderiza con un QueryClient nuevo y sin reintentos. Para datos de la API,
 * siembra la caché con `client.setQueryData(qk.x(...), datos)` antes de
 * renderizar, o simula `fetch` con `vi.stubGlobal`.
 */
export function renderWithClient(ui: ReactElement, client = testQueryClient()) {
	return {
		client,
		...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
	};
}

export function testQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: {
			queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
			mutations: { retry: false },
		},
	});
}

import { useQuery } from "@tanstack/react-query";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";

export type Currency = Schema<"CurrencyView">;

/** Divisas visibles en el workspace: catálogo global más las propias. */
export function useCurrencies(ws: string) {
	const query = useQuery({
		queryKey: qk.currencies(ws),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/currencies", {
						params: {
							path: { workspace_id: ws },
							query: { limit: 100, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
		staleTime: 10 * 60_000,
	});
	const byCode = new Map((query.data ?? []).map((c) => [c.code, c]));
	return { ...query, byCode };
}

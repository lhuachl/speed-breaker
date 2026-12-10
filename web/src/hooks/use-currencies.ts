import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useWorkspace } from "@/hooks/use-workspaces";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";

export type Currency = Schema<"CurrencyView">;

/** Las de trabajo delante, en el orden en que se eligieron; el resto, igual. */
export function workingFirst(
	currencies: Currency[],
	working: readonly string[],
): Currency[] {
	const rank = (code: string) => {
		const at = working.indexOf(code);
		return at < 0 ? working.length : at;
	};
	return [...currencies].sort((a, b) => rank(a.code) - rank(b.code));
}

/**
 * Divisas visibles en el workspace (catálogo global más las propias), con las
 * de trabajo primero.
 */
export function useCurrencies(ws: string) {
	const working = useWorkspace(ws).workspace?.working_currencies;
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
	const data = useMemo(
		() => query.data && workingFirst(query.data, working ?? []),
		[query.data, working],
	);
	const byCode = new Map((data ?? []).map((c) => [c.code, c]));
	return { ...query, data, byCode };
}

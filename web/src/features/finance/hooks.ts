import {
	keepPreviousData,
	useInfiniteQuery,
	useMutation,
	useQueries,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { useProjects } from "@/hooks/use-projects";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";
import { addDays, startOfLocalDay } from "@/lib/time";
import { financeKeys } from "./keys";

export type Account = Schema<"AccountView">;
export type Category = Schema<"CategoryView">;
export type Budget = Schema<"BudgetView">;
export type BudgetStatus = Schema<"BudgetStatusView">;
export type ExchangeRate = Schema<"ExchangeRateView">;
export type NetWorth = Schema<"NetWorthView">;
export type Cashflow = Schema<"CashflowView">;
export type { Transaction } from "./movement";

const WS = (ws: string) => ({ workspace_id: ws });

// ------------------------------------------------------------------ lecturas

export function useAccounts(ws: string, includeArchived = false) {
	return useQuery({
		queryKey: financeKeys.accounts(ws, includeArchived),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/accounts", {
						params: {
							path: WS(ws),
							query: {
								limit: 100,
								...(includeArchived ? { include_archived: true } : {}),
								...(cursor ? { cursor } : {}),
							},
						},
					}),
				),
			),
	});
}

export function useAccount(ws: string, id: string) {
	return useQuery({
		queryKey: financeKeys.account(ws, id),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/accounts/{id}", {
					params: { path: { ...WS(ws), id } },
				}),
			),
	});
}

/** `true` si la cuenta tiene algún movimiento (también el saldo inicial): no se puede borrar. */
export function useAccountHasMovements(ws: string, id: string) {
	return useQuery({
		queryKey: financeKeys.accountHasMovements(ws, id),
		queryFn: async () => {
			const page = await unwrap(
				api.GET("/workspaces/{workspace_id}/finance/transactions", {
					params: { path: WS(ws), query: { account_id: id, limit: 1 } },
				}),
			);
			return page.data.length > 0;
		},
	});
}

export function useCategories(ws: string) {
	return useQuery({
		queryKey: financeKeys.categories(ws),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/categories", {
						params: {
							path: WS(ws),
							query: { limit: 100, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
	});
}

/** Filtros del ledger tal como viven en la URL (días locales del workspace). */
export interface LedgerFilter {
	account_id?: string | undefined;
	category_id?: string | undefined;
	kind?: string | undefined;
	status?: string | undefined;
	/** Día local `YYYY-MM-DD`, incluido. */
	from?: string | undefined;
	/** Día local `YYYY-MM-DD`, incluido entero. */
	to?: string | undefined;
	sort?: "occurred_at" | "-occurred_at" | undefined;
}

const PAGE = 50;

/**
 * Transacciones con filtros y paginación por cursor (`Cargar más`). Los días
 * se convierten a instantes con la zona del workspace: `to` incluye el día.
 */
export function useLedger(ws: string, filter: LedgerFilter, timeZone: string) {
	return useInfiniteQuery({
		queryKey: financeKeys.transactions(ws, { ...filter, timeZone }),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/transactions", {
					params: {
						path: WS(ws),
						query: {
							limit: PAGE,
							...(filter.account_id ? { account_id: filter.account_id } : {}),
							...(filter.category_id
								? { category_id: filter.category_id }
								: {}),
							...(filter.kind ? { kind: filter.kind } : {}),
							...(filter.status ? { status: filter.status } : {}),
							...(filter.from
								? {
										from: startOfLocalDay(filter.from, timeZone).toISOString(),
									}
								: {}),
							...(filter.to
								? {
										to: startOfLocalDay(
											addDays(filter.to, 1),
											timeZone,
										).toISOString(),
									}
								: {}),
							sort: filter.sort ?? "-occurred_at",
							...(pageParam ? { cursor: pageParam } : {}),
						},
					},
				}),
			),
		getNextPageParam: (last) => last.next_cursor ?? undefined,
	});
}

export function useTransaction(ws: string, id: string | null) {
	return useQuery({
		queryKey: financeKeys.transaction(ws, id ?? ""),
		enabled: Boolean(id),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/transactions/{id}", {
					params: { path: { ...WS(ws), id: id ?? "" } },
				}),
			),
	});
}

export function useNetWorth(ws: string, target: string | null) {
	return useQuery({
		queryKey: financeKeys.netWorth(ws, target),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/net-worth", {
					params: { path: WS(ws), query: target ? { target } : {} },
				}),
			),
	});
}

/**
 * Ingresos, gastos y neto por divisa y mes local, entre dos meses `YYYY-MM`
 * incluidos, con los totales de la serie: una sola petición.
 */
export function useMonthlyCashflow(ws: string, from: string, to: string) {
	return useQuery({
		queryKey: financeKeys.cashflow(ws, from, to),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/cashflow/monthly", {
					params: { path: WS(ws), query: { from, to } },
				}),
			),
	});
}

export function useBudgets(ws: string) {
	return useQuery({
		queryKey: financeKeys.budgets(ws),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/budgets", {
						params: {
							path: WS(ws),
							query: { limit: 100, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
	});
}

/** Estado de cada presupuesto en el periodo actual (una petición por presupuesto). */
export function useBudgetStatuses(ws: string, budgets: Budget[]) {
	return useQueries({
		queries: budgets.map((budget) => ({
			queryKey: financeKeys.budgetStatus(ws, budget.id),
			queryFn: () =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/budgets/{id}/status", {
						params: { path: { ...WS(ws), id: budget.id } },
					}),
				),
		})),
	});
}

export function useExchangeRates(ws: string) {
	return useQuery({
		queryKey: financeKeys.rates(ws),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/exchange-rates", {
						params: {
							path: WS(ws),
							query: { limit: 100, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
	});
}

/** La API admite hasta 200 transacciones por consulta de vínculos. */
const LOOKUP_BATCH = 200;

/**
 * Proyecto de cada una de las transacciones dadas que tenga vínculo, y los
 * proyectos del workspace para pintarlo con su nombre y tinta.
 */
export function useProjectLinks(ws: string, transactionIds: string[]) {
	const projects = useProjects(ws);
	const ids = [...new Set(transactionIds)];
	const query = useQuery({
		queryKey: [...financeKeys.projectLinks(ws), ids],
		enabled: ids.length > 0,
		// Al cargar más movimientos, los ya pintados conservan su proyecto.
		placeholderData: keepPreviousData,
		queryFn: async () => {
			const batches: string[][] = [];
			for (let at = 0; at < ids.length; at += LOOKUP_BATCH) {
				batches.push(ids.slice(at, at + LOOKUP_BATCH));
			}
			const links = await Promise.all(
				batches.map((batch) =>
					unwrap(
						api.POST("/workspaces/{workspace_id}/project-transactions/lookup", {
							params: { path: WS(ws) },
							body: { transaction_ids: batch },
						}),
					),
				),
			);
			return new Map(
				links.flat().map((link) => [link.transaction_id, link.project_id]),
			);
		},
	});
	return { ...query, projects: projects.data ?? [] };
}

// ---------------------------------------------------------------- escrituras

/** Tras mover dinero: Finanzas entera, la economía de proyectos y sus vínculos. */
export function useInvalidateFinance(ws: string) {
	const client = useQueryClient();
	return useCallback(
		() =>
			Promise.all([
				client.invalidateQueries({ queryKey: qk.area(ws, "finance") }),
				client.invalidateQueries({ queryKey: qk.area(ws, "analytics") }),
				client.invalidateQueries({ queryKey: qk.area(ws, "projects") }),
			]),
		[client, ws],
	);
}

const idem = (key: string) => ({ "Idempotency-Key": key });

export type NewAccount = Schema<"NewAccount">;
export type NewTransaction = Schema<"NewTransaction">;
export type NewTransfer = Schema<"NewTransfer">;
export type NewExchange = Schema<"NewExchange">;

export const moneyCalls = {
	createAccount: (ws: string, body: NewAccount, key: string) =>
		unwrap(
			api.POST("/workspaces/{workspace_id}/finance/accounts", {
				params: { path: WS(ws), header: idem(key) },
				body,
			}),
		),
	createTransaction: (ws: string, body: NewTransaction, key: string) =>
		unwrap(
			api.POST("/workspaces/{workspace_id}/finance/transactions", {
				params: { path: WS(ws), header: idem(key) },
				body,
			}),
		),
	createTransfer: (ws: string, body: NewTransfer, key: string) =>
		unwrap(
			api.POST("/workspaces/{workspace_id}/finance/transfers", {
				params: { path: WS(ws), header: idem(key) },
				body,
			}),
		),
	createExchange: (ws: string, body: NewExchange, key: string) =>
		unwrap(
			api.POST("/workspaces/{workspace_id}/finance/exchanges", {
				params: { path: WS(ws), header: idem(key) },
				body,
			}),
		),
	reverse: (
		ws: string,
		body: { id: string; note: string | null },
		key: string,
	) =>
		unwrap(
			api.POST("/workspaces/{workspace_id}/finance/transactions/{id}/reverse", {
				params: { path: { ...WS(ws), id: body.id }, header: idem(key) },
				body: body.note ? { note: body.note } : {},
			}),
		),
};

export function useUpdateAccount(ws: string, id: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (body: Schema<"AccountChanges">) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/finance/accounts/{id}", {
					params: { path: { ...WS(ws), id } },
					body,
				}),
			),
		onSuccess: invalidate,
	});
}

export function useDeleteAccount(ws: string, id: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: () =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/finance/accounts/{id}", {
					params: { path: { ...WS(ws), id } },
				}),
			),
		onSuccess: invalidate,
	});
}

export function useUpdateTransaction(ws: string, id: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (body: Schema<"TransactionChanges">) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/finance/transactions/{id}", {
					params: { path: { ...WS(ws), id } },
					body,
				}),
			),
		onSuccess: invalidate,
	});
}

export function useCreateCategory(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (body: Schema<"NewCategory">) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/finance/categories", {
					params: { path: WS(ws) },
					body,
				}),
			),
		onSuccess: invalidate,
	});
}

export function useRenameCategory(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: ({ id, name }: { id: string; name: string }) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/finance/categories/{id}", {
					params: { path: { ...WS(ws), id } },
					body: { name },
				}),
			),
		onSuccess: invalidate,
	});
}

export function useDeleteCategory(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/finance/categories/{id}", {
					params: { path: { ...WS(ws), id } },
				}),
			),
		onSuccess: invalidate,
	});
}

export function useCreateBudget(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (body: Schema<"NewBudget">) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/finance/budgets", {
					params: { path: WS(ws) },
					body,
				}),
			),
		onSuccess: invalidate,
	});
}

export function useUpdateBudget(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: ({ id, amount }: { id: string; amount: string }) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/finance/budgets/{id}", {
					params: { path: { ...WS(ws), id } },
					body: { amount },
				}),
			),
		onSuccess: invalidate,
	});
}

export function useDeleteBudget(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/finance/budgets/{id}", {
					params: { path: { ...WS(ws), id } },
				}),
			),
		onSuccess: invalidate,
	});
}

export function useCreateCurrency(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (body: Schema<"NewCurrency">) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/finance/currencies", {
					params: { path: WS(ws) },
					body,
				}),
			),
		onSuccess: invalidate,
	});
}

export function useCreateRate(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: (body: Schema<"NewExchangeRate">) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/finance/exchange-rates", {
					params: { path: WS(ws) },
					body,
				}),
			),
		onSuccess: invalidate,
	});
}

export function useLinkProject(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: ({
			projectId,
			transactionId,
		}: {
			projectId: string;
			transactionId: string;
		}) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/projects/{id}/transactions", {
					params: { path: { ...WS(ws), id: projectId } },
					body: { transaction_id: transactionId },
				}),
			),
		onSuccess: invalidate,
	});
}

export function useUnlinkProject(ws: string) {
	const invalidate = useInvalidateFinance(ws);
	return useMutation({
		mutationFn: ({
			projectId,
			transactionId,
		}: {
			projectId: string;
			transactionId: string;
		}) =>
			unwrap(
				api.DELETE(
					"/workspaces/{workspace_id}/projects/{id}/transactions/{transaction_id}",
					{
						params: {
							path: {
								...WS(ws),
								id: projectId,
								transaction_id: transactionId,
							},
						},
					},
				),
			),
		onSuccess: invalidate,
	});
}

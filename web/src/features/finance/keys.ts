import { qk } from "@/lib/query";

/**
 * Claves de TanStack Query de Finanzas. Todas cuelgan de `qk.area(ws, "finance")`
 * (también `qk.currencies`), así un movimiento invalida el área entera.
 */
export const financeKeys = {
	all: (ws: string) => qk.area(ws, "finance"),
	accounts: (ws: string, includeArchived = false) =>
		[...qk.area(ws, "finance"), "accounts", { includeArchived }] as const,
	account: (ws: string, id: string) =>
		[...qk.area(ws, "finance"), "account", id] as const,
	categories: (ws: string) =>
		[...qk.area(ws, "finance"), "categories"] as const,
	transactions: (ws: string, filter: Record<string, unknown>) =>
		[...qk.area(ws, "finance"), "transactions", filter] as const,
	transaction: (ws: string, id: string) =>
		[...qk.area(ws, "finance"), "transaction", id] as const,
	accountHasMovements: (ws: string, id: string) =>
		[...qk.area(ws, "finance"), "account-has-movements", id] as const,
	netWorth: (ws: string, target: string | null) =>
		[...qk.area(ws, "finance"), "net-worth", target] as const,
	cashflow: (ws: string, from: string, to: string) =>
		[...qk.area(ws, "finance"), "cashflow", from, to] as const,
	budgets: (ws: string) => [...qk.area(ws, "finance"), "budgets"] as const,
	budgetStatus: (ws: string, id: string) =>
		[...qk.area(ws, "finance"), "budget-status", id] as const,
	rates: (ws: string) => [...qk.area(ws, "finance"), "rates"] as const,
	projectLinks: (ws: string) =>
		[...qk.area(ws, "finance"), "project-links"] as const,
};

/**
 * Rutas de Finanzas. Solo las usa esta área; la sección (`routes.finance`)
 * sigue en `lib/routes.ts`.
 */
export type MovementTab = "ingreso" | "gasto" | "transferencia" | "cambio";

const base = (ws: string) => `/w/${ws}/finanzas`;

function withQuery(path: string, query: Record<string, string | undefined>) {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(query)) {
		if (value) params.set(key, value);
	}
	const text = params.toString();
	return text ? `${path}?${text}` : path;
}

export const financeRoutes = {
	overview: base,
	accounts: (ws: string) => `${base(ws)}/cuentas`,
	account: (ws: string, id: string) => `${base(ws)}/cuentas/${id}`,
	ledger: (ws: string, query: Record<string, string | undefined> = {}) =>
		withQuery(`${base(ws)}/movimientos`, query),
	transaction: (ws: string, id: string) =>
		withQuery(`${base(ws)}/movimientos`, { tx: id }),
	newMovement: (
		ws: string,
		tab: MovementTab = "gasto",
		query: Record<string, string | undefined> = {},
	) => withQuery(`${base(ws)}/nuevo`, { tipo: tab, ...query }),
	budgets: (ws: string) => `${base(ws)}/presupuestos`,
	categories: (ws: string) => `${base(ws)}/categorias`,
	currencies: (ws: string, query: Record<string, string | undefined> = {}) =>
		withQuery(`${base(ws)}/divisas`, query),
};

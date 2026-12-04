import { qk } from "@/lib/query";

/** Claves propias de Tiempo, bajo `qk.area(ws, "time")`. */
export const timeKeys = {
	summary: (
		ws: string,
		from: string,
		to: string,
		filter: Record<string, unknown>,
	) => [...qk.area(ws, "time"), "summary", from, to, filter] as const,
};

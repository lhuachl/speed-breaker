import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";
import { timeKeys } from "./keys";

export type CreateEntryInput = Schema<"CreateEntry">;
export type UpdateEntryInput = Schema<"UpdateEntry">;
export type TimeSummary = Schema<"TimeSummary">;

export interface EntryFilter {
	from?: string | null;
	to?: string | null;
	projectId?: string | null;
	userId?: string | null;
	billable?: boolean | null;
}

function clean(filter: EntryFilter) {
	return {
		...(filter.from ? { from: filter.from } : {}),
		...(filter.to ? { to: filter.to } : {}),
		...(filter.projectId ? { project_id: filter.projectId } : {}),
		...(filter.userId ? { user_id: filter.userId } : {}),
		...(typeof filter.billable === "boolean"
			? { billable: filter.billable }
			: {}),
	};
}

/**
 * Entradas de tiempo de un rango de días locales (todas las páginas, hasta
 * 2000). Cada miembro ve las suyas; admin, las de todos.
 */
export function useEntries(ws: string, filter: EntryFilter, enabled = true) {
	const query = clean(filter);
	return useQuery({
		queryKey: qk.timeEntries(ws, { ...query, view: "list" }),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/time/entries", {
						params: {
							path: { workspace_id: ws },
							query: {
								...query,
								sort: "-started_at",
								limit: 100,
								...(cursor ? { cursor } : {}),
							},
						},
					}),
				),
			),
		enabled,
		placeholderData: (previous) => previous,
	});
}

/** Resumen de horas (solo entradas cerradas) por proyecto y día local. */
export function useSummary(
	ws: string,
	from: string | null,
	to: string | null,
	filter: { userId?: string | null; projectId?: string | null } = {},
) {
	const extra = {
		...(filter.userId ? { user_id: filter.userId } : {}),
		...(filter.projectId ? { project_id: filter.projectId } : {}),
	};
	const plain = Object.keys(extra).length === 0;
	return useQuery({
		// Sin filtros comparte la caché con Hoy.
		queryKey: plain
			? qk.timeSummary(ws, from ?? "", to ?? "")
			: timeKeys.summary(ws, from ?? "", to ?? "", extra),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/time/summary", {
					params: {
						path: { workspace_id: ws },
						query: { from: from ?? "", to: to ?? "", ...extra },
					},
				}),
			),
		enabled: Boolean(from && to),
		placeholderData: (previous) => previous,
	});
}

function invalidateTime(client: ReturnType<typeof useQueryClient>, ws: string) {
	void client.invalidateQueries({ queryKey: qk.area(ws, "time") });
	void client.invalidateQueries({ queryKey: qk.area(ws, "analytics") });
}

export function useCreateEntry(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: CreateEntryInput) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/time/entries", {
					params: { path: { workspace_id: ws } },
					body,
				}),
			),
		onSuccess: () => invalidateTime(client, ws),
	});
}

export function useUpdateEntry(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ id, changes }: { id: string; changes: UpdateEntryInput }) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/time/entries/{id}", {
					params: { path: { workspace_id: ws, id } },
					body: changes,
				}),
			),
		onSuccess: () => invalidateTime(client, ws),
	});
}

export function useDeleteEntry(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/time/entries/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
		onSuccess: () => invalidateTime(client, ws),
	});
}

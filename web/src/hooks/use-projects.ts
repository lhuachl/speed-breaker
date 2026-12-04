import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";

export type Project = Schema<"ProjectView">;
export type ProjectStatus = Schema<"ProjectStatus">;
export type CreateProjectInput = Schema<"CreateProject">;

/** Todos los proyectos del workspace (opcionalmente por estado), del más antiguo al más nuevo. */
export function useProjects(ws: string, status?: ProjectStatus) {
	const filter = status ? { status } : {};
	return useQuery({
		queryKey: qk.projects(ws, filter),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/projects", {
						params: {
							path: { workspace_id: ws },
							query: {
								limit: 100,
								sort: "created_at",
								...(status ? { status } : {}),
								...(cursor ? { cursor } : {}),
							},
						},
					}),
				),
			),
	});
}

/** Busca un proyecto en la caché de la lista de activos (o de todos), sin pedirlo. */
export function useProjectLookup(ws: string) {
	const all = useProjects(ws);
	const byId = new Map((all.data ?? []).map((p) => [p.id, p]));
	return { byId, isLoading: all.isLoading };
}

export function useCreateProject(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: CreateProjectInput) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/projects", {
					params: { path: { workspace_id: ws } },
					body,
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "projects") }),
	});
}

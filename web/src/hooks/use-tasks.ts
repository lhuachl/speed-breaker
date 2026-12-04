import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";

export type Task = Schema<"TaskView">;
export type TaskStatus = Schema<"TaskStatus">;
export type UpdateTaskInput = Schema<"UpdateTask">;

export function useTask(ws: string, id: string | null | undefined) {
	return useQuery({
		queryKey: ["ws", ws, "tasks", "detail", id ?? ""] as const,
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/tasks/{id}", {
					params: { path: { workspace_id: ws, id: id ?? "" } },
				}),
			),
		enabled: Boolean(id),
		staleTime: 5 * 60_000,
	});
}

/**
 * Cambia una tarea (por ejemplo, `{ status: "done" }`). Al terminar invalida
 * todas las consultas de tareas del workspace.
 */
export function useUpdateTask(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ id, changes }: { id: string; changes: UpdateTaskInput }) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/tasks/{id}", {
					params: { path: { workspace_id: ws, id } },
					body: changes,
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "tasks") }),
	});
}

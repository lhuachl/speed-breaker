/** Consultas y mutaciones compartidas por las pantallas. */
import {
	useMutation,
	useQueries,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { fetchAllPages, type Schema, unwrap } from "@/api/client";
import { localDate } from "@/lib/time";
import { useAuth } from "@/state/auth";
import { qk } from "@/state/query";
import { useWorkspace } from "@/state/workspace";

export type Project = Schema<"ProjectView">;
export type Task = Schema<"TaskView">;
export type Account = Schema<"AccountView">;

const page = (cursor: string | undefined) => ({
	limit: 100,
	...(cursor ? { cursor } : {}),
});

export function useMe() {
	const { api } = useAuth();
	return useQuery({
		queryKey: qk.me(),
		queryFn: () => unwrap(api.GET("/users/me")),
	});
}

export function useProjects() {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "projects"), "list"],
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/projects", {
						params: {
							path: { workspace_id: ws },
							query: { ...page(cursor), sort: "created_at" },
						},
					}),
				),
			),
	});
}

export function useProject(id: string) {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "projects"), "detail", id],
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/projects/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
	});
}

export function useCreateProject() {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: Schema<"CreateProject">) =>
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

export function useProjectTasks(projectId: string) {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "tasks"), "project", projectId],
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/projects/{id}/tasks", {
						params: {
							path: { workspace_id: ws, id: projectId },
							query: page(cursor),
						},
					}),
				),
			),
	});
}

export function useTask(id: string | null | undefined) {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "tasks"), "detail", id ?? ""],
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/tasks/{id}", {
					params: { path: { workspace_id: ws, id: id ?? "" } },
				}),
			),
		enabled: Boolean(id),
	});
}

export function useUpdateTask() {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({
			id,
			changes,
		}: {
			id: string;
			changes: Schema<"UpdateTask">;
		}) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/tasks/{id}", {
					params: { path: { workspace_id: ws, id } },
					body: changes,
				}),
			),
		onSettled: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "tasks") }),
	});
}

export function useCreateTask(projectId: string) {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: Schema<"CreateTask">) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/projects/{id}/tasks", {
					params: { path: { workspace_id: ws, id: projectId } },
					body,
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "tasks") }),
	});
}

export interface TodayTask extends Task {
	project: Project;
	overdue: boolean;
}

const RANK: Record<string, number> = { in_progress: 0, todo: 1, done: 2 };

/**
 * Tareas de hoy en los proyectos activos: en curso, las que vencen hoy y las
 * atrasadas (hechas solo si vencían o se cerraron hoy). Como en la web.
 */
export function useTodayTasks(
	projects: Project[],
	today: string,
	timeZone: string,
) {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	const queries = useQueries({
		queries: projects.flatMap((project) =>
			[{ status: "in_progress" as const }, { due_to: today }].map((filter) => ({
				queryKey: [...qk.area(ws, "tasks"), "today", project.id, filter],
				queryFn: () =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/projects/{id}/tasks", {
							params: {
								path: { workspace_id: ws, id: project.id },
								query: { ...filter, limit: 100 },
							},
						}),
					),
			})),
		),
	});

	const byId = new Map<string, TodayTask>();
	queries.forEach((query, index) => {
		const project = projects[Math.floor(index / 2)];
		if (!project || !query.data) return;
		for (const task of query.data.data) {
			if (task.status === "cancelled") continue;
			if (task.status === "done") {
				const closedToday =
					task.completed_at &&
					localDate(new Date(task.completed_at), timeZone) === today;
				if (task.due_date !== today && !closedToday) continue;
			}
			const overdue = Boolean(
				task.due_date && task.due_date < today && task.status !== "done",
			);
			byId.set(task.id, { ...task, project, overdue });
		}
	});
	const tasks = [...byId.values()].sort(
		(a, b) =>
			(RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) ||
			(a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
			a.position - b.position,
	);
	return {
		tasks,
		isLoading: queries.some((q) => q.isLoading),
		error: queries.find((q) => q.error)?.error ?? null,
		refetch: () => Promise.all(queries.map((q) => q.refetch())),
	};
}

/** Horas propias (un admin vería las de todos si no se pide `user_id`). */
export function useTimeSummary(
	from: string,
	to: string,
	userId: string | undefined,
) {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "time"), "summary", from, to, userId],
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/time/summary", {
					params: {
						path: { workspace_id: ws },
						query: { from, to, user_id: userId },
					},
				}),
			),
		enabled: Boolean(userId),
	});
}

export function useEconomics(projectId: string, from: string, to: string) {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "analytics"), projectId, from, to],
		queryFn: () =>
			unwrap(
				api.GET(
					"/workspaces/{workspace_id}/analytics/projects/{project_id}/economics",
					{
						params: {
							path: { workspace_id: ws, project_id: projectId },
							query: { from, to },
						},
					},
				),
			),
	});
}

export function useCurrencies() {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	const query = useQuery({
		queryKey: [...qk.area(ws, "finance"), "currencies"],
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/currencies", {
						params: { path: { workspace_id: ws }, query: page(cursor) },
					}),
				),
			),
		staleTime: 10 * 60_000,
	});
	const scaleOf = (code: string) =>
		query.data?.find((c) => c.code === code)?.scale;
	return { ...query, scaleOf };
}

export function useAccounts() {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "finance"), "accounts"],
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/accounts", {
						params: { path: { workspace_id: ws }, query: page(cursor) },
					}),
				),
			),
	});
}

export function useCategories() {
	const { api } = useAuth();
	const { ws } = useWorkspace();
	return useQuery({
		queryKey: [...qk.area(ws, "finance"), "categories"],
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/categories", {
						params: { path: { workspace_id: ws }, query: page(cursor) },
					}),
				),
			),
	});
}

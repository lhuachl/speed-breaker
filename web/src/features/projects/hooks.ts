import {
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import type { Project } from "@/hooks/use-projects";
import type { Task } from "@/hooks/use-tasks";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";
import { projectKeys } from "./keys";
import type { ProjectStatus } from "./labels";

export type UpdateProjectInput = Schema<"UpdateProject">;
export type CreateTaskInput = Schema<"CreateTask">;
export type Member = Schema<"MemberView">;
export type LinkedTransaction = Schema<"LinkedTransactionView">;
export type Transaction = Schema<"TransactionView">;
export type Economics = Schema<"ProjectEconomicsView">;

export type ProjectSort = "-created_at" | "created_at";

const PAGE_SIZE = 25;

/** Proyectos por páginas de cursor, para la lista (filtro de estado y orden de la API). */
export function useProjectPages(
	ws: string,
	status: ProjectStatus | null,
	sort: ProjectSort,
) {
	return useInfiniteQuery({
		queryKey: projectKeys.pages(ws, { status, sort }),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/projects", {
					params: {
						path: { workspace_id: ws },
						query: {
							limit: PAGE_SIZE,
							sort,
							...(status ? { status } : {}),
							...(pageParam ? { cursor: pageParam } : {}),
						},
					},
				}),
			),
		getNextPageParam: (last) => last.next_cursor ?? undefined,
	});
}

export function useProject(ws: string, id: string) {
	return useQuery({
		queryKey: projectKeys.detail(ws, id),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/projects/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
	});
}

export function useUpdateProject(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({
			id,
			changes,
		}: {
			id: string;
			changes: UpdateProjectInput;
		}) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/projects/{id}", {
					params: { path: { workspace_id: ws, id } },
					body: changes,
				}),
			),
		onSuccess: (project) => {
			client.setQueryData<Project>(qk.project(ws, project.id), project);
			void client.invalidateQueries({ queryKey: qk.area(ws, "projects") });
			void client.invalidateQueries({ queryKey: qk.area(ws, "analytics") });
		},
	});
}

export function useDeleteProject(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/projects/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
		onSuccess: (_, id) => {
			client.removeQueries({ queryKey: qk.project(ws, id) });
			void client.invalidateQueries({ queryKey: qk.area(ws, "projects") });
			void client.invalidateQueries({ queryKey: qk.area(ws, "tasks") });
			void client.invalidateQueries({ queryKey: qk.area(ws, "time") });
		},
	});
}

// ------------------------------------------------------------------ tareas

/** Todas las tareas del proyecto (raíces y subtareas), por posición. */
export function useProjectTasks(ws: string, projectId: string) {
	return useQuery({
		queryKey: projectKeys.allTasks(ws, projectId),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/projects/{id}/tasks", {
						params: {
							path: { workspace_id: ws, id: projectId },
							query: {
								limit: 100,
								sort: "position",
								...(cursor ? { cursor } : {}),
							},
						},
					}),
				),
			),
		enabled: Boolean(projectId),
	});
}

export function useCreateTask(ws: string, projectId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: CreateTaskInput) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/projects/{id}/tasks", {
					params: { path: { workspace_id: ws, id: projectId } },
					body,
				}),
			),
		onSuccess: (task) => {
			client.setQueryData<Task[]>(projectKeys.allTasks(ws, projectId), (old) =>
				old ? [...old, task] : old,
			);
			void client.invalidateQueries({ queryKey: qk.area(ws, "tasks") });
		},
	});
}

export function useDeleteTask(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/tasks/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "tasks") }),
	});
}

/** Mueve una tarea entre sus hermanas: uno o dos PATCH de `position`. */
export function useMoveTask(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (moves: { id: string; position: number }[]) => {
			for (const move of moves) {
				await unwrap(
					api.PATCH("/workspaces/{workspace_id}/tasks/{id}", {
						params: { path: { workspace_id: ws, id: move.id } },
						body: { position: move.position },
					}),
				);
			}
		},
		onSettled: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "tasks") }),
	});
}

export function useMembers(ws: string) {
	return useQuery({
		queryKey: projectKeys.members(ws),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/members", {
						params: {
							path: { workspace_id: ws },
							query: { limit: 100, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
		staleTime: 5 * 60_000,
	});
}

// ------------------------------------------------------------ rentabilidad

export function useEconomics(
	ws: string,
	projectId: string,
	from: string | null,
	to: string | null,
) {
	return useQuery({
		queryKey: qk.economics(ws, projectId, from ?? "", to ?? ""),
		queryFn: () =>
			unwrap(
				api.GET(
					"/workspaces/{workspace_id}/analytics/projects/{project_id}/economics",
					{
						params: {
							path: { workspace_id: ws, project_id: projectId },
							query: { from: from ?? "", to: to ?? "" },
						},
					},
				),
			),
		enabled: Boolean(from && to),
		placeholderData: (previous) => previous,
	});
}

// ------------------------------------------------------- transacciones

export function useLinkedTransactions(ws: string, projectId: string) {
	return useQuery({
		queryKey: projectKeys.linked(ws, projectId),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/projects/{id}/transactions", {
						params: {
							path: { workspace_id: ws, id: projectId },
							query: { limit: 100, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
	});
}

function invalidateLinks(
	client: ReturnType<typeof useQueryClient>,
	ws: string,
	projectId: string,
) {
	void client.invalidateQueries({
		queryKey: qk.projectTransactions(ws, projectId),
	});
	void client.invalidateQueries({ queryKey: qk.area(ws, "analytics") });
}

export function useLinkTransaction(ws: string, projectId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (transactionId: string) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/projects/{id}/transactions", {
					params: { path: { workspace_id: ws, id: projectId } },
					body: { transaction_id: transactionId },
				}),
			),
		onSuccess: () => invalidateLinks(client, ws, projectId),
	});
}

export function useUnlinkTransaction(ws: string, projectId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (transactionId: string) =>
			unwrap(
				api.DELETE(
					"/workspaces/{workspace_id}/projects/{id}/transactions/{transaction_id}",
					{
						params: {
							path: {
								workspace_id: ws,
								id: projectId,
								transaction_id: transactionId,
							},
						},
					},
				),
			),
		onSuccess: () => invalidateLinks(client, ws, projectId),
	});
}

export interface TransactionFilter {
	kind: "income" | "expense" | null;
	from: string | null;
	to: string | null;
}

/** Transacciones de Finanzas para elegir cuál vincular (las 100 más recientes del filtro). */
export function useTransactionPicker(
	ws: string,
	filter: TransactionFilter,
	enabled: boolean,
) {
	return useQuery({
		queryKey: projectKeys.transactionPicker(ws, { ...filter }),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/transactions", {
					params: {
						path: { workspace_id: ws },
						query: {
							limit: 100,
							status: "posted",
							...(filter.kind ? { kind: filter.kind } : {}),
							...(filter.from ? { from: filter.from } : {}),
							...(filter.to ? { to: filter.to } : {}),
						},
					},
				}),
			),
		enabled,
		placeholderData: (previous) => previous,
	});
}

// ------------------------------------------------------------- páginas

export function useProjectBacklinks(ws: string, projectId: string) {
	return useQuery({
		queryKey: projectKeys.backlinks(ws, projectId),
		queryFn: () =>
			fetchAllPages(
				(cursor) =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/backlinks", {
							params: {
								path: { workspace_id: ws },
								query: {
									type: "project",
									id: projectId,
									limit: 100,
									...(cursor ? { cursor } : {}),
								},
							},
						}),
					),
				5,
			),
	});
}

export function useAttachedPages(ws: string, projectId: string) {
	return useQuery({
		queryKey: projectKeys.attachedPages(ws, projectId),
		queryFn: () =>
			fetchAllPages(
				(cursor) =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/pages", {
							params: {
								path: { workspace_id: ws },
								query: {
									attached_to_type: "project",
									attached_to_id: projectId,
									limit: 100,
									...(cursor ? { cursor } : {}),
								},
							},
						}),
					),
				5,
			),
	});
}

export function useCreateAttachedPage(ws: string, projectId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (title: string) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/pages", {
					params: { path: { workspace_id: ws } },
					body: { title, attached_to: { type: "project", id: projectId } },
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "pages") }),
	});
}

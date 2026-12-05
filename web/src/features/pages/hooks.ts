import {
	type QueryClient,
	useMutation,
	useQueries,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useProjects } from "@/hooks/use-projects";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { transactionTitle } from "@/lib/transactions";
import { pageKeys } from "./keys";
import { type MentionTarget, matchesQuery } from "./mentions";
import type { BlockOperation, BlockTree } from "./model";

export type Page = Schema<"PageView">;
export type Backlink = Schema<"BacklinkView">;
export type SearchHit = Schema<"SearchHit">;

const LIST_LIMIT = 100;

/** Páginas de primer nivel (o, con `archived`, las raíces de la papelera). */
export function useRootPages(ws: string, archived = false) {
	return useQuery({
		queryKey: pageKeys.roots(ws, archived),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/pages", {
						params: {
							path: { workspace_id: ws },
							query: {
								limit: LIST_LIMIT,
								...(archived ? { archived: true } : {}),
								...(cursor ? { cursor } : {}),
							},
						},
					}),
				),
			),
	});
}

/** Subpáginas activas de una página; se piden al desplegarla. */
export function useChildPages(ws: string, id: string, enabled = true) {
	return useQuery({
		queryKey: pageKeys.children(ws, id),
		queryFn: () => fetchChildren(ws, id),
		enabled,
	});
}

export function fetchChildren(ws: string, id: string): Promise<Page[]> {
	return fetchAllPages((cursor) =>
		unwrap(
			api.GET("/workspaces/{workspace_id}/pages/{id}/children", {
				params: {
					path: { workspace_id: ws, id },
					query: { limit: LIST_LIMIT, ...(cursor ? { cursor } : {}) },
				},
			}),
		),
	);
}

export function fetchPage(ws: string, id: string): Promise<Page> {
	return unwrap(
		api.GET("/workspaces/{workspace_id}/pages/{id}", {
			params: { path: { workspace_id: ws, id } },
		}),
	);
}

export function usePage(ws: string, id: string | null | undefined) {
	return useQuery({
		queryKey: pageKeys.detail(ws, id ?? ""),
		queryFn: () => fetchPage(ws, id ?? ""),
		enabled: Boolean(id),
	});
}

export function fetchBlocks(ws: string, id: string): Promise<BlockTree> {
	return unwrap(
		api.GET("/workspaces/{workspace_id}/pages/{id}/blocks", {
			params: { path: { workspace_id: ws, id } },
		}),
	);
}

/**
 * Bloques de una página. El editor los usa solo para arrancar: después manda
 * su propio estado y escribe aquí cada respuesta de la API.
 */
export function usePageBlocks(ws: string, id: string) {
	return useQuery({
		queryKey: pageKeys.blocks(ws, id),
		queryFn: () => fetchBlocks(ws, id),
		staleTime: Number.POSITIVE_INFINITY,
		refetchOnWindowFocus: false,
	});
}

/** Lote atómico de operaciones (ADR 0010). 409 si alguna versión ya no es la actual. */
export function patchBlocks(
	ws: string,
	id: string,
	operations: BlockOperation[],
): Promise<BlockTree> {
	return unwrap(
		api.PATCH("/workspaces/{workspace_id}/pages/{id}/blocks", {
			params: { path: { workspace_id: ws, id } },
			body: { operations },
		}),
	);
}

/** Quién enlaza o menciona esta página (orígenes ya resueltos por la API). */
export function useBacklinks(ws: string, id: string) {
	return useQuery({
		queryKey: pageKeys.backlinks(ws, id),
		queryFn: () =>
			fetchAllPages(
				(cursor) =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/pages/{id}/backlinks", {
							params: {
								path: { workspace_id: ws, id },
								query: { limit: 100, ...(cursor ? { cursor } : {}) },
							},
						}),
					),
				5,
			),
	});
}

export function useSearch(ws: string, q: string, limit = 20) {
	return useQuery({
		queryKey: pageKeys.search(ws, q, limit),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/search", {
					params: { path: { workspace_id: ws }, query: { q, limit } },
				}),
			),
		enabled: q.trim().length > 0 && q.length <= 200,
		staleTime: 10_000,
		placeholderData: (previous) => previous,
	});
}

// ------------------------------------------------------------- mutaciones

/** Vuelve a pedir las listas del árbol (raíces, hijas y papelera). */
export function invalidateTree(client: QueryClient, ws: string) {
	const all = pageKeys.all(ws);
	void client.invalidateQueries({ queryKey: [...all, "roots"] });
	void client.invalidateQueries({ queryKey: [...all, "children"] });
	void client.invalidateQueries({ queryKey: [...all, "search"] });
}

export interface CreatePageInput {
	title?: string;
	parent_id?: string | null;
	icon?: string | null;
}

export function createPage(ws: string, body: CreatePageInput): Promise<Page> {
	return unwrap(
		api.POST("/workspaces/{workspace_id}/pages", {
			params: { path: { workspace_id: ws } },
			body,
		}),
	);
}

export function useCreatePage(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: CreatePageInput) => createPage(ws, body),
		onSuccess: (page) => {
			client.setQueryData(pageKeys.detail(ws, page.id), page);
			invalidateTree(client, ws);
		},
	});
}

export type UpdatePageInput = Schema<"UpdatePageInput">;

export function useUpdatePage(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ id, changes }: { id: string; changes: UpdatePageInput }) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/pages/{id}", {
					params: { path: { workspace_id: ws, id } },
					body: changes,
				}),
			),
		onSuccess: (page) => {
			client.setQueryData(pageKeys.detail(ws, page.id), page);
			invalidateTree(client, ws);
		},
	});
}

export function useArchivePage(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/pages/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
		onSuccess: (_data, id) => {
			void client.invalidateQueries({ queryKey: pageKeys.detail(ws, id) });
			invalidateTree(client, ws);
		},
	});
}

export function useRestorePage(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/pages/{id}/restore", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
		onSuccess: (page) => {
			client.setQueryData(pageKeys.detail(ws, page.id), page);
			invalidateTree(client, ws);
		},
	});
}

/** Borrado definitivo del subárbol (solo admin). */
export function useDeletePagePermanently(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/pages/{id}", {
					params: {
						path: { workspace_id: ws, id },
						query: { permanent: true },
					},
				}),
			),
		onSuccess: (_data, id) => {
			client.removeQueries({ queryKey: pageKeys.detail(ws, id) });
			invalidateTree(client, ws);
		},
	});
}

// --------------------------------------------------------------- recientes

const RECENT_MAX = 8;
const recentKey = (ws: string) => `sb:pages:recent:${ws}`;

function readRecent(ws: string): string[] {
	try {
		const raw = window.localStorage.getItem(recentKey(ws));
		const parsed: unknown = raw ? JSON.parse(raw) : [];
		return Array.isArray(parsed)
			? parsed.filter((x): x is string => typeof x === "string")
			: [];
	} catch {
		return [];
	}
}

/** Anota una visita (preferencia de este navegador, no estado compartido). */
export function rememberVisit(ws: string, id: string) {
	try {
		const next = [id, ...readRecent(ws).filter((x) => x !== id)].slice(
			0,
			RECENT_MAX,
		);
		window.localStorage.setItem(recentKey(ws), JSON.stringify(next));
	} catch {
		// Sin almacenamiento (modo privado): no hay recientes, y no pasa nada.
	}
}

/** Páginas abiertas hace poco en este navegador, resueltas y sin archivadas. */
export function useRecentPages(ws: string) {
	const [ids, setIds] = useState<string[]>([]);
	useEffect(() => setIds(readRecent(ws)), [ws]);
	const results = useQueries({
		queries: ids.map((id) => ({
			queryKey: pageKeys.detail(ws, id),
			queryFn: () => fetchPage(ws, id),
			retry: false,
		})),
	});
	const pages = results
		.map((r) => r.data)
		.filter((p): p is Page => Boolean(p && !p.archived_at));
	return {
		pages,
		isLoading: results.some((r) => r.isLoading),
	};
}

// ---------------------------------------------------------------- menciones

export interface MentionOption {
	type: string;
	id: string;
	label: string;
	/** Detalle secundario: proyecto de la tarea, fecha de la transacción… */
	detail?: string;
	projectId?: string | null;
	color?: string | null;
}

function txLabel(tx: Schema<"TransactionView">): string {
	return transactionTitle(tx, (kind) => TX_KIND[kind] ?? "Transacción");
}

const TX_KIND: Record<string, string> = {
	income: "Ingreso",
	expense: "Gasto",
	transfer: "Transferencia",
	exchange: "Cambio de divisa",
	reversal: "Reversión",
	opening: "Saldo inicial",
};

/**
 * Lo mencionable para el menú `@`: páginas (por búsqueda, o las de primer
 * nivel sin consulta), proyectos, tareas de los proyectos activos, cuentas y
 * transacciones recientes. Cada lista sale de su endpoint de listado.
 */
export function useMentionOptions(ws: string, query: string, enabled: boolean) {
	const q = query.trim();
	const projects = useProjects(ws);
	const roots = useQuery({
		queryKey: pageKeys.roots(ws, false),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/pages", {
						params: {
							path: { workspace_id: ws },
							query: { limit: LIST_LIMIT, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
		enabled,
	});
	const search = useQuery({
		queryKey: pageKeys.search(ws, q, 8),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/search", {
					params: { path: { workspace_id: ws }, query: { q, limit: 8 } },
				}),
			),
		enabled: enabled && q.length >= 1,
		staleTime: 10_000,
		placeholderData: (previous) => previous,
	});
	const activeProjects = (projects.data ?? []).filter(
		(p) => p.status !== "archived",
	);
	const tasks = useQuery({
		queryKey: [
			...pageKeys.mentionOptions(ws, "tasks"),
			activeProjects.map((p) => p.id).join(","),
		],
		queryFn: async () => {
			const lists = await Promise.all(
				activeProjects.slice(0, 12).map(async (project) => {
					const page = await unwrap(
						api.GET("/workspaces/{workspace_id}/projects/{id}/tasks", {
							params: {
								path: { workspace_id: ws, id: project.id },
								query: { limit: 50 },
							},
						}),
					);
					return page.data.map((task) => ({ task, project }));
				}),
			);
			return lists.flat();
		},
		enabled: enabled && projects.isSuccess,
		staleTime: 60_000,
	});
	const accounts = useQuery({
		queryKey: pageKeys.mentionOptions(ws, "accounts"),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/accounts", {
					params: { path: { workspace_id: ws }, query: { limit: 100 } },
				}),
			),
		enabled,
		staleTime: 60_000,
		retry: false,
	});
	const transactions = useQuery({
		queryKey: pageKeys.mentionOptions(ws, "transactions"),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/finance/transactions", {
					params: { path: { workspace_id: ws }, query: { limit: 25 } },
				}),
			),
		enabled,
		staleTime: 60_000,
		retry: false,
	});

	const pages: MentionOption[] = (
		q.length >= 1
			? (search.data?.data ?? []).map((hit) => ({
					type: "page",
					id: hit.page_id,
					label: hit.title || "Sin título",
				}))
			: (roots.data ?? []).map((page) => ({
					type: "page",
					id: page.id,
					label: page.title || "Sin título",
				}))
	).slice(0, 8);

	const filter = (options: MentionOption[], max: number) =>
		options
			.filter(
				(o) =>
					matchesQuery(o.label, q) ||
					(o.detail ? matchesQuery(o.detail, q) : false),
			)
			.slice(0, max);

	const groups: { type: string; heading: string; options: MentionOption[] }[] =
		[
			{ type: "page", heading: "Páginas", options: pages },
			{
				type: "project",
				heading: "Proyectos",
				options: filter(
					activeProjects.map((p) => ({
						type: "project",
						id: p.id,
						label: p.name,
						color: p.color ?? null,
					})),
					6,
				),
			},
			{
				type: "task",
				heading: "Tareas",
				options: filter(
					(tasks.data ?? []).map(({ task, project }) => ({
						type: "task",
						id: task.id,
						label: task.title,
						detail: project.name,
						projectId: project.id,
						color: project.color ?? null,
					})),
					6,
				),
			},
			{
				type: "finance_account",
				heading: "Cuentas",
				options: filter(
					(accounts.data?.data ?? [])
						.filter((a) => !a.archived_at)
						.map((a) => ({
							type: "finance_account",
							id: a.id,
							label: a.name,
							detail: a.currency,
						})),
					5,
				),
			},
			{
				type: "finance_transaction",
				heading: "Transacciones recientes",
				options: filter(
					(transactions.data?.data ?? []).map((tx) => ({
						type: "finance_transaction",
						id: tx.id,
						label: txLabel(tx),
						detail: tx.occurred_at.slice(0, 10),
					})),
					5,
				),
			},
		];

	return {
		groups: groups.filter((g) => g.options.length > 0),
		isLoading:
			roots.isLoading ||
			projects.isLoading ||
			(q.length >= 1 && search.isFetching && !search.data),
	};
}

export interface ResolvedMention {
	title: string;
	/** La entidad ya no existe o no se puede leer. */
	missing: boolean;
	archived: boolean;
	projectId?: string | null;
	color?: string | null;
}

async function resolveMention(
	ws: string,
	target: MentionTarget,
): Promise<ResolvedMention> {
	const path = { workspace_id: ws, id: target.id };
	switch (target.type) {
		case "page": {
			const page = await fetchPage(ws, target.id);
			return {
				title: page.title || "Sin título",
				missing: false,
				archived: Boolean(page.archived_at),
			};
		}
		case "project": {
			const project = await unwrap(
				api.GET("/workspaces/{workspace_id}/projects/{id}", {
					params: { path },
				}),
			);
			return {
				title: project.name,
				missing: false,
				archived: project.status === "archived",
				projectId: project.id,
				color: project.color ?? null,
			};
		}
		case "task": {
			const task = await unwrap(
				api.GET("/workspaces/{workspace_id}/tasks/{id}", { params: { path } }),
			);
			// La tarea lleva la tinta de su proyecto: su `color` decide la tinta
			// (sin él, el hash del id, igual que `inkFor` en todas las vistas).
			const project = await unwrap(
				api.GET("/workspaces/{workspace_id}/projects/{id}", {
					params: { path: { workspace_id: ws, id: task.project_id } },
				}),
			).catch(() => null);
			return {
				title: task.title,
				missing: false,
				archived: false,
				projectId: task.project_id,
				color: project?.color ?? null,
			};
		}
		case "finance_account": {
			const account = await unwrap(
				api.GET("/workspaces/{workspace_id}/finance/accounts/{id}", {
					params: { path },
				}),
			);
			return {
				title: account.name,
				missing: false,
				archived: Boolean(account.archived_at),
			};
		}
		case "finance_transaction": {
			const tx = await unwrap(
				api.GET("/workspaces/{workspace_id}/finance/transactions/{id}", {
					params: { path },
				}),
			);
			return { title: txLabel(tx), missing: false, archived: false };
		}
		default:
			return { title: "Enlace", missing: true, archived: false };
	}
}

/** Título y estado de una entidad mencionada (caché de 5 minutos). */
export function useMention(ws: string, target: MentionTarget | null) {
	return useQuery({
		queryKey: pageKeys.mention(ws, target?.type ?? "", target?.id ?? ""),
		queryFn: (): Promise<ResolvedMention> =>
			target
				? resolveMention(ws, target)
				: Promise.resolve({ title: "", missing: true, archived: false }),
		enabled: Boolean(target),
		staleTime: 5 * 60_000,
		retry: false,
	});
}

/** `useState` que se guarda en este navegador (preferencias de vista). */
export function useLocalPreference<T>(key: string, initial: T) {
	const [value, setValue] = useState<T>(initial);
	useEffect(() => {
		try {
			const raw = window.localStorage.getItem(key);
			if (raw !== null) setValue(JSON.parse(raw) as T);
		} catch {
			// Sin almacenamiento: se queda el valor inicial.
		}
	}, [key]);
	const update = useCallback(
		(next: T) => {
			setValue(next);
			try {
				window.localStorage.setItem(key, JSON.stringify(next));
			} catch {
				// Ídem.
			}
		},
		[key],
	);
	return [value, update] as const;
}

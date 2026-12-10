import {
	useInfiniteQuery,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { api, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";
import type { Role } from "./roles";

export type Member = Schema<"MemberView">;
export type Invitation = Schema<"InvitationView">;
export type ApiKey = Schema<"ApiKeyView">;
export type CreatedApiKey = Schema<"CreatedApiKey">;

/** Tamaño de página de los listados de Ajustes (paginación con «Cargar más»). */
export const PAGE_SIZE = 25;

export const settingsKeys = {
	all: (ws: string) => qk.area(ws, "settings"),
	members: (ws: string) => [...qk.area(ws, "settings"), "members"] as const,
	invitations: (ws: string) =>
		[...qk.area(ws, "settings"), "invitations"] as const,
	apiKeys: (ws: string) => [...qk.area(ws, "settings"), "api-keys"] as const,
};

interface PageOf<T> {
	data: T[];
	next_cursor?: string | null;
}

function cursorQuery(cursor: string | undefined) {
	return { limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) };
}

/** Páginas por cursor aplanadas, con «hay más» y «cargar más». */
function flatten<T>(pages: PageOf<T>[] | undefined): T[] {
	return (pages ?? []).flatMap((page) => page.data);
}

// ------------------------------------------------------------------ listas

export function useMembers(ws: string) {
	const query = useInfiniteQuery({
		queryKey: settingsKeys.members(ws),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/members", {
					params: {
						path: { workspace_id: ws },
						query: cursorQuery(pageParam),
					},
				}),
			),
		getNextPageParam: (last) => last.next_cursor ?? undefined,
	});
	return { ...query, items: flatten(query.data?.pages) };
}

/** Invitaciones: solo admins (la API responde 403 al resto), así que va con `enabled`. */
export function useInvitations(ws: string, enabled: boolean) {
	const query = useInfiniteQuery({
		queryKey: settingsKeys.invitations(ws),
		initialPageParam: undefined as string | undefined,
		enabled,
		queryFn: ({ pageParam }) =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/invitations", {
					params: {
						path: { workspace_id: ws },
						query: cursorQuery(pageParam),
					},
				}),
			),
		getNextPageParam: (last) => last.next_cursor ?? undefined,
	});
	return { ...query, items: flatten(query.data?.pages) };
}

export function useApiKeys(ws: string, enabled: boolean) {
	const query = useInfiniteQuery({
		queryKey: settingsKeys.apiKeys(ws),
		initialPageParam: undefined as string | undefined,
		enabled,
		queryFn: ({ pageParam }) =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/api-keys", {
					params: {
						path: { workspace_id: ws },
						query: cursorQuery(pageParam),
					},
				}),
			),
		getNextPageParam: (last) => last.next_cursor ?? undefined,
	});
	return { ...query, items: flatten(query.data?.pages) };
}

// --------------------------------------------------------------- cambios

/** Perfil: nombre y zona. La API mueve también la zona del workspace personal (ADR 0012). */
export function useUpdateMe() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: { display_name?: string; timezone?: string }) =>
			unwrap(api.PATCH("/users/me", { body })),
		onSuccess: (user) => {
			client.setQueryData(qk.me(), user);
			// El workspace personal sigue la zona del perfil: Hoy corta el día en ella.
			void client.invalidateQueries({ queryKey: qk.workspaces() });
			void client.invalidateQueries({ queryKey: ["ws"] });
		},
	});
}

export function useUpdateWorkspace(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: Schema<"UpdateWorkspaceRequest">) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}", {
					params: { path: { workspace_id: ws } },
					body,
				}),
			),
		onSuccess: (updated) => {
			// La lista de workspaces se pinta al momento; luego se recarga.
			client.setQueryData<Schema<"WorkspaceView">[]>(qk.workspaces(), (list) =>
				list?.map((w) => (w.id === updated.id ? updated : w)),
			);
			void client.invalidateQueries({ queryKey: qk.workspaces() });
			// Los informes por días del workspace cambian con la zona.
			void client.invalidateQueries({ queryKey: ["ws", ws] });
		},
	});
}

export function useChangeRole(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
			unwrap(
				api.PATCH("/workspaces/{workspace_id}/members/{user_id}", {
					params: { path: { workspace_id: ws, user_id: userId } },
					body: { role },
				}),
			),
		onSettled: () =>
			client.invalidateQueries({ queryKey: settingsKeys.members(ws) }),
	});
}

/** Traspasa la propiedad: quien lo hace queda como admin. */
export function useTransferOwnership(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (userId: string) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/transfer-ownership", {
					params: { path: { workspace_id: ws } },
					body: { user_id: userId },
				}),
			),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: qk.workspaces() });
			void client.invalidateQueries({ queryKey: settingsKeys.members(ws) });
		},
	});
}

export function useRemoveMember(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (userId: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/members/{user_id}", {
					params: { path: { workspace_id: ws, user_id: userId } },
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: settingsKeys.members(ws) }),
	});
}

/** Salir de un workspace: quitarse a uno mismo de sus miembros. */
export function useLeaveWorkspace() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ ws, userId }: { ws: string; userId: string }) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/members/{user_id}", {
					params: { path: { workspace_id: ws, user_id: userId } },
				}),
			),
		onSuccess: (_data, { ws }) => {
			client.removeQueries({ queryKey: ["ws", ws] });
			return client.invalidateQueries({ queryKey: qk.workspaces() });
		},
	});
}

export function useCreateInvitation(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: { email: string; role: Role }) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/invitations", {
					params: { path: { workspace_id: ws } },
					body,
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: settingsKeys.invitations(ws) }),
	});
}

export function useRevokeInvitation(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/invitations/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: settingsKeys.invitations(ws) }),
	});
}

/**
 * Crear una API key. La respuesta trae el token completo, que se muestra una
 * sola vez: `gcTime: 0` para que el resultado no se quede en la caché de
 * mutaciones, y quien la usa llama a `reset()` al cerrar el diálogo.
 */
export function useCreateApiKey(ws: string) {
	const client = useQueryClient();
	return useMutation({
		gcTime: 0,
		mutationFn: (body: { name: string; role: Role }) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/api-keys", {
					params: { path: { workspace_id: ws } },
					body,
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: settingsKeys.apiKeys(ws) }),
	});
}

export function useRevokeApiKey(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			unwrap(
				api.DELETE("/workspaces/{workspace_id}/api-keys/{id}", {
					params: { path: { workspace_id: ws, id } },
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: settingsKeys.apiKeys(ws) }),
	});
}

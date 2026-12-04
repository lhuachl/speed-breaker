import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fetchAllPages, type Schema, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";

export type Workspace = Schema<"WorkspaceView">;
export type User = Schema<"UserView">;

/** Workspaces del usuario, con su rol en cada uno. */
export function useWorkspaces() {
	return useQuery({
		queryKey: qk.workspaces(),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces", {
						params: { query: { limit: 100, ...(cursor ? { cursor } : {}) } },
					}),
				),
			),
		staleTime: 5 * 60_000,
	});
}

/**
 * Un workspace por id. Lo toma de la lista (ya incluye zona y rol); si no está,
 * `notFound` es `true`: el usuario no es miembro o el id no existe.
 */
export function useWorkspace(ws: string) {
	const query = useWorkspaces();
	const workspace = query.data?.find((w) => w.id === ws);
	return {
		...query,
		workspace,
		notFound: query.isSuccess && !workspace,
	};
}

export function useMe() {
	return useQuery({
		queryKey: qk.me(),
		queryFn: () => unwrap(api.GET("/users/me")),
		staleTime: 5 * 60_000,
	});
}

export function useCreateWorkspace() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (name: string) =>
			unwrap(api.POST("/workspaces", { body: { name } })),
		onSuccess: () => client.invalidateQueries({ queryKey: qk.workspaces() }),
	});
}

const ROLE_LABELS: Record<string, string> = {
	owner: "propietario",
	admin: "admin",
	editor: "editor",
	viewer: "lector",
};

/** Rol en español, en minúsculas (se muestra en versalitas). */
export function roleLabel(role: string | null | undefined): string {
	return role ? (ROLE_LABELS[role] ?? role) : "";
}

/** `true` si el rol permite escribir (editor o superior). */
export function canWrite(role: string | null | undefined): boolean {
	return role === "editor" || role === "admin" || role === "owner";
}

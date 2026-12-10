import { useQuery } from "@tanstack/react-query";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";
import { View } from "react-native";
import { fetchAllPages, type Schema, unwrap } from "@/api/client";
import { Button } from "@/ui/controls";
import { ErrorNotice, Loading } from "@/ui/states";
import { color, space } from "@/ui/theme";
import { useAuth } from "./auth";
import { qk } from "./query";
import { secureStorage } from "./storage";

const KEY = "sb.workspace";

export type Workspace = Schema<"WorkspaceView">;

interface WorkspaceState {
	ws: string;
	workspace: Workspace;
	workspaces: Workspace[];
	select(id: string): void;
	/** `true` con rol de editor o superior. */
	canWrite: boolean;
}

export const WorkspaceContext = createContext<WorkspaceState | null>(null);

export function useWorkspace(): WorkspaceState {
	const value = useContext(WorkspaceContext);
	if (!value) throw new Error("useWorkspace fuera de WorkspaceProvider");
	return value;
}

/** Carga los workspaces antes de pintar la app: todas las rutas necesitan uno. */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
	const { api, signOut } = useAuth();
	const [selected, setSelected] = useState<string | null | undefined>(
		undefined,
	);
	const query = useQuery({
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

	useEffect(() => {
		void secureStorage
			.getItem(KEY)
			.catch(() => null)
			.then(setSelected);
	}, []);

	const workspaces = query.data;
	const workspace =
		workspaces?.find((w) => w.id === selected) ??
		workspaces?.find((w) => w.kind === "personal") ??
		workspaces?.[0];

	if (!workspace || !workspaces || selected === undefined) {
		return (
			<View
				style={{
					flex: 1,
					justifyContent: "center",
					padding: space.lg,
					gap: space.lg,
					backgroundColor: color.ground,
				}}
			>
				{query.error ? (
					<>
						<ErrorNotice error={query.error} onRetry={() => query.refetch()} />
						<Button
							label="Cerrar sesión"
							variant="ghost"
							onPress={() => void signOut()}
						/>
					</>
				) : (
					<Loading label="Cargando tu workspace" />
				)}
			</View>
		);
	}

	return (
		<WorkspaceContext.Provider
			value={{
				ws: workspace.id,
				workspace,
				workspaces,
				select: (id) => {
					setSelected(id);
					void secureStorage.setItem(KEY, id).catch(() => {});
				},
				canWrite: ["editor", "admin", "owner"].includes(workspace.role ?? ""),
			}}
		>
			{children}
		</WorkspaceContext.Provider>
	);
}

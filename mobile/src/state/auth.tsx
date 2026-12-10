import { useQueryClient } from "@tanstack/react-query";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import * as authApi from "@/api/auth";
import { type Api, createApi, type Schema } from "@/api/client";
import { DEFAULT_SERVER } from "@/api/server";
import { type Session, SessionManager } from "@/api/session";
import { secureStorage } from "./storage";

const SERVER_KEY = "sb.server";

export interface Auth {
	status: "loading" | "out" | "in";
	api: Api;
	/** Servidor de la sesión o, sin sesión, el último usado. */
	server: string;
	signIn(server: string, body: Schema<"LoginRequest">): Promise<void>;
	signUp(
		server: string,
		body: Schema<"RegisterRequest">,
	): Promise<authApi.RegisterResult["kind"]>;
	signOut(): Promise<void>;
}

export const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
	const value = useContext(AuthContext);
	if (!value) throw new Error("useAuth fuera de AuthProvider");
	return value;
}

export function AuthProvider({ children }: { children: ReactNode }) {
	const queryClient = useQueryClient();
	const [manager] = useState(() => new SessionManager(secureStorage));
	const [session, setSession] = useState<Session | null>(null);
	const [loading, setLoading] = useState(true);
	const [lastServer, setLastServer] = useState(DEFAULT_SERVER);

	useEffect(() => {
		const unsubscribe = manager.subscribe((next) => {
			// Al salir (o si la API revoca la sesión) no queda nada en memoria.
			if (!next) queryClient.clear();
			setSession(next);
		});
		void (async () => {
			const saved = await secureStorage.getItem(SERVER_KEY).catch(() => null);
			if (saved) setLastServer(saved);
			setSession(await manager.load());
			setLoading(false);
		})();
		return unsubscribe;
	}, [manager, queryClient]);

	const server = session?.server ?? lastServer;
	const api = useMemo(
		() => createApi(server, manager.authFetch),
		[server, manager],
	);

	const value = useMemo<Auth>(() => {
		const open = async (at: string, outcome: Schema<"AuthOutcome">) => {
			queryClient.clear();
			await manager.adopt(at, outcome.tokens);
		};
		const remember = async (at: string) => {
			setLastServer(at);
			await secureStorage.setItem(SERVER_KEY, at).catch(() => {});
		};
		return {
			status: loading ? "loading" : session ? "in" : "out",
			api,
			server,
			signIn: async (at, body) => {
				await remember(at);
				await open(at, await authApi.login(at, body));
			},
			signUp: async (at, body) => {
				await remember(at);
				const result = await authApi.register(at, body);
				if (result.kind === "session") await open(at, result.outcome);
				return result.kind;
			},
			signOut: () => manager.logout(),
		};
	}, [loading, session, api, server, manager, queryClient]);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

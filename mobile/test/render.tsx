/** Pinta una pantalla con sus proveedores y una API falsa. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { createApi } from "@/api/client";
import { TimerProvider } from "@/features/timer/TimerProvider";
import { type Auth, AuthContext } from "@/state/auth";
import { type Workspace, WorkspaceContext } from "@/state/workspace";
import { SnackbarProvider } from "@/ui/overlays";
import { json } from "./helpers";

export const WS = "ws-1";

export const workspace: Workspace = {
	id: WS,
	name: "Personal",
	kind: "personal",
	role: "owner",
	timezone: "America/La_Paz",
	working_currencies: [],
	created_at: "2026-01-01T00:00:00Z",
};

export interface Call {
	method: string;
	/** Ruta sin `/api/v1/workspaces/ws-1`. */
	path: string;
	query: URLSearchParams;
	headers: Headers;
	body: unknown;
}

type Reply = [status: number, body?: unknown] | "pending";
type Routes = Record<string, Reply | ((call: Call) => Reply)>;

const clients: QueryClient[] = [];
afterEach(() => {
	for (const client of clients.splice(0)) client.clear();
});

/** API falsa: `"GET /projects"` → `[200, cuerpo]`; lo no declarado es 404. */
export function fakeApi(routes: Routes) {
	const calls: Call[] = [];
	const fetchFn = async (request: Request): Promise<Response> => {
		const url = new URL(request.url);
		const text = await request.text();
		const call: Call = {
			method: request.method,
			path: url.pathname
				.replace("/api/v1", "")
				.replace(`/workspaces/${WS}`, ""),
			query: url.searchParams,
			headers: request.headers,
			body: text ? JSON.parse(text) : null,
		};
		calls.push(call);
		const route = routes[`${call.method} ${call.path}`];
		const reply = typeof route === "function" ? route(call) : route;
		if (reply === "pending") return new Promise<Response>(() => {});
		if (!reply) {
			return json(404, {
				error: { code: "RESOURCE_NOT_FOUND", message: "x" },
			});
		}
		return json(reply[0], reply[1]);
	};
	return { fetchFn, calls };
}

export const page = <T,>(data: T[]) => ({ data, next_cursor: null });

export const apiError = (code: string, details: object = {}) => ({
	error: { code, message: "x", details },
});

export const auth = (over: Partial<Auth> = {}): Auth => ({
	status: "in",
	api: createApi("https://api.test", async () => json(404, {})),
	server: "https://api.test",
	signIn: jest.fn(),
	signUp: jest.fn(),
	signOut: jest.fn(),
	...over,
});

const metrics = {
	frame: { x: 0, y: 0, width: 412, height: 915 },
	insets: { top: 24, left: 0, right: 0, bottom: 24 },
};

function Providers({
	children,
	value,
	client,
}: {
	children: ReactNode;
	value: Auth;
	client: QueryClient;
}) {
	return (
		<SafeAreaProvider initialMetrics={metrics}>
			<QueryClientProvider client={client}>
				<AuthContext.Provider value={value}>
					<SnackbarProvider>{children}</SnackbarProvider>
				</AuthContext.Provider>
			</QueryClientProvider>
		</SafeAreaProvider>
	);
}

function newClient() {
	const client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
			mutations: { retry: false, gcTime: Number.POSITIVE_INFINITY },
		},
	});
	clients.push(client);
	return client;
}

export function renderWithAuth(ui: ReactNode, value: Auth = auth()) {
	return render(
		<Providers value={value} client={newClient()}>
			{ui}
		</Providers>,
	);
}

/** Pantalla de la app: con workspace y temporizador. */
export function renderApp(ui: ReactNode, routes: Routes, role = "owner") {
	const api = fakeApi(routes);
	const current = { ...workspace, role: role as Workspace["role"] };
	const rendered = renderWithAuth(
		<WorkspaceContext.Provider
			value={{
				ws: WS,
				workspace: current,
				workspaces: [current],
				select: () => {},
				canWrite: role !== "viewer",
			}}
		>
			<TimerProvider>{ui}</TimerProvider>
		</WorkspaceContext.Provider>,
		auth({ api: createApi("https://api.test", api.fetchFn) }),
	);
	return { ...api, rendered };
}

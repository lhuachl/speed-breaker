import { vi } from "vitest";
import type { User, Workspace } from "@/hooks/use-workspaces";

export const WS = "11111111-1111-4111-8111-111111111111";

export const me: User = {
	id: "22222222-2222-4222-8222-222222222222",
	email: "ana@example.test",
	display_name: "Ana Prueba",
	timezone: "America/La_Paz",
	created_at: "2026-12-01T10:00:00Z",
};

export function workspace(role: Workspace["role"]): Workspace {
	return {
		id: WS,
		name: "Estudio Ejemplo",
		kind: "shared",
		timezone: "America/La_Paz",
		working_currencies: [],
		role,
		created_at: "2026-12-01T10:00:00Z",
	};
}

/** Props de una subsección de Ajustes para un rol (`role` es el del usuario, no ARIA). */
export function sectionProps(role: NonNullable<Workspace["role"]>) {
	return { ws: WS, workspace: workspace(role), me, role };
}

type Route = (request: Request) => unknown;

/**
 * `fetch` falso para el cliente tipado: `routes["GET members"]` responde a
 * `GET …/members`. Una ruta puede devolver `{ status, body }` o el cuerpo.
 */
export function stubApi(routes: Record<string, Route>) {
	const calls: Request[] = [];
	const fetch = vi.fn(async (input: Request) => {
		calls.push(input);
		const url = new URL(input.url);
		const path = url.pathname.replace(/^\/bff\/v1/, "");
		const match = Object.entries(routes).find(([key]) => {
			const [method, suffix] = key.split(" ");
			return input.method === method && path.endsWith(suffix ?? "");
		});
		if (!match) {
			return new Response(
				JSON.stringify({
					error: {
						code: "RESOURCE_NOT_FOUND",
						message: "no route",
						details: {},
						request_id: null,
					},
				}),
				{ status: 404, headers: { "content-type": "application/json" } },
			);
		}
		const result = (await match[1](input)) as
			| { status: number; body?: unknown }
			| unknown;
		const { status, body } =
			result && typeof result === "object" && "status" in result
				? (result as { status: number; body?: unknown })
				: { status: 200, body: result };
		return new Response(body === undefined ? null : JSON.stringify(body), {
			status,
			headers: { "content-type": "application/json" },
		});
	});
	vi.stubGlobal("fetch", fetch);
	return { fetch, calls };
}

export function envelope(code: string, status: number) {
	return {
		status,
		body: {
			error: {
				code,
				message: "english text",
				details: {},
				request_id: "req_test",
			},
		},
	};
}

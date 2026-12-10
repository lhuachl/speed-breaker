import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { ApiError } from "@/api/errors";
import { LoginScreen, RegisterScreen } from "@/features/auth/AuthScreens";
import { CaptureScreen } from "@/features/capture/CaptureScreen";
import { HoyScreen } from "@/features/hoy/HoyScreen";
import { ProjectScreen } from "@/features/projects/ProjectScreen";
import { ProjectsScreen } from "@/features/projects/ProjectsScreen";
import { TimerBar } from "@/features/timer/TimerBar";
import { elapsedSeconds } from "@/features/timer/TimerProvider";
import { apiError, auth, page, renderApp, renderWithAuth } from "./render";

jest.mock("expo-router", () => ({
	router: {
		push: jest.fn(),
		back: jest.fn(),
		navigate: jest.fn(),
		replace: jest.fn(),
		canGoBack: () => false,
		canDismiss: () => false,
	},
}));
let mockUuid = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `uuid-${++mockUuid}` }));
jest.mock("@react-native-community/datetimepicker", () => ({
	DateTimePickerAndroid: { open: jest.fn() },
}));

const project = {
	id: "p1",
	name: "Web Acme",
	status: "active",
	color: "#00c2ff",
	created_at: "2026-01-01T00:00:00Z",
	updated_at: "2026-01-01T00:00:00Z",
};
const task = {
	id: "t1",
	project_id: "p1",
	title: "Maquetar checkout",
	status: "in_progress",
	priority: "medium",
	position: 1,
	created_at: "2026-01-01T00:00:00Z",
	updated_at: "2026-01-01T00:00:00Z",
};
const entry = (over: object = {}) => ({
	id: "e1",
	user_id: "u1",
	project_id: "p1",
	task_id: "t1",
	running: true,
	billable: false,
	started_at: new Date(Date.now() - 6432_000).toISOString(),
	duration_seconds: 6432,
	created_at: "2026-01-01T00:00:00Z",
	updated_at: "2026-01-01T00:00:00Z",
	...over,
});
const idle = [200, { running: null }] as [number, unknown];

const hoyRoutes = {
	"GET /users/me": [200, { id: "u1", display_name: "A" }] as [number, unknown],
	"GET /projects": [200, page([project])] as [number, unknown],
	"GET /tasks": [200, page([task])] as [number, unknown],
	"GET /time/summary": [200, { total_seconds: 5400 }] as [number, unknown],
	"GET /time/timer": idle,
};

describe("Hoy", () => {
	it("shows a loading state", async () => {
		await renderApp(<HoyScreen />, {
			"GET /users/me": "pending",
			"GET /projects": "pending",
			"GET /time/timer": "pending",
		}).rendered;
		expect(screen.getByLabelText("Cargando las tareas de hoy")).toBeTruthy();
	});

	it("teaches the first step when there are no projects", async () => {
		await renderApp(<HoyScreen />, {
			...hoyRoutes,
			"GET /projects": [200, page([])],
			"GET /time/summary": [200, { total_seconds: 0 }],
		}).rendered;
		expect(await screen.findByText("Empieza por un proyecto.")).toBeTruthy();
		expect(screen.queryByLabelText(/Horas registradas hoy/)).toBeNull();
	});

	it("shows the error with a retry", async () => {
		await renderApp(<HoyScreen />, {
			...hoyRoutes,
			"GET /projects": [500, apiError("INTERNAL_ERROR")],
		}).rendered;
		expect(await screen.findByText(/Algo falló en el servidor/)).toBeTruthy();
		expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
	});

	it("prints today's own hours and marks a task done in one tap", async () => {
		const api = renderApp(<HoyScreen />, {
			...hoyRoutes,
			"PATCH /tasks/t1": [200, { ...task, status: "done" }],
		});
		await api.rendered;
		expect(
			await screen.findByLabelText("Horas registradas hoy: 1:30"),
		).toBeTruthy();
		const agenda = api.calls.find((c) => c.path === "/tasks");
		expect(agenda?.query.get("scope")).toBe("today");
		expect(agenda?.query.get("project_status")).toBe("active");
		const summary = api.calls.find((c) => c.path === "/time/summary");
		expect(summary?.query.get("user_id")).toBe("u1");
		await fireEvent.press(
			await screen.findByRole("checkbox", {
				name: "Marcar «Maquetar checkout» como hecha",
			}),
		);
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "PATCH")?.body).toEqual({
				status: "done",
			}),
		);
	});

	it("offers to replace a timer running in another workspace (409)", async () => {
		let starts = 0;
		let running: object | null = null;
		const api = renderApp(<HoyScreen />, {
			...hoyRoutes,
			"GET /time/timer": () => [200, { running }],
			"POST /time/timer/start": () => {
				if (++starts === 1) {
					return [409, apiError("CONFLICT", { workspace_id: "ws-2" })];
				}
				running = entry({ duration_seconds: 0 });
				return [201, running];
			},
			"POST /workspaces/ws-2/time/timer/stop": [200, entry()],
		});
		await api.rendered;
		await fireEvent.press(
			await screen.findByRole("button", {
				name: "Iniciar el temporizador en «Maquetar checkout»",
			}),
		);
		await fireEvent.press(
			await screen.findByRole("button", { name: "Detenerlo y empezar este" }),
		);
		await waitFor(() => expect(starts).toBe(2));
		expect(api.calls.some((c) => c.path.includes("ws-2/time/timer/stop"))).toBe(
			true,
		);
		expect(
			await screen.findByLabelText("Temporizador en marcha en esta tarea"),
		).toBeTruthy();
	});
});

describe("timer", () => {
	it("derives the clock from the entry, so background time counts", () => {
		const running = entry() as Parameters<typeof elapsedSeconds>[0];
		expect(elapsedSeconds(running, 1_000, 1_000)).toBe(6432);
		// Una hora con la app en segundo plano.
		expect(elapsedSeconds(running, 1_000, 3_601_000)).toBe(10_032);
		// El reloj del teléfono atrasado no resta.
		expect(elapsedSeconds(running, 10_000, 1_000)).toBe(6432);
		expect(elapsedSeconds(null, 0, 5_000)).toBe(0);
	});

	it("shows project, task, clock and stop; stopping clears it", async () => {
		let running: object | null = entry();
		const api = renderApp(<TimerBar />, {
			"GET /time/timer": () => [200, { running }],
			"GET /projects": [200, page([project])],
			"GET /tasks/t1": [200, task],
			"POST /time/timer/stop": () => {
				running = null;
				return [200, entry({ running: false })];
			},
		});
		await api.rendered;
		expect(
			await screen.findByText("Web Acme · Maquetar checkout"),
		).toBeTruthy();
		expect(screen.getByText(/^01:47:1\d$/)).toBeTruthy();
		await fireEvent.press(screen.getByRole("button", { name: "Detener" }));
		expect(
			await screen.findByRole("button", { name: "Iniciar temporizador" }),
		).toBeTruthy();
	});

	it("is hidden for a viewer with nothing running", async () => {
		await renderApp(<TimerBar />, { "GET /time/timer": idle }, "viewer")
			.rendered;
		expect(screen.queryByRole("button")).toBeNull();
	});
});

describe("Proyectos", () => {
	it("loading, empty and error", async () => {
		await renderApp(<ProjectsScreen />, {
			"GET /projects": "pending",
		}).rendered;
		expect(screen.getByLabelText("Cargando proyectos")).toBeTruthy();

		await screen.unmount();
		await renderApp(<ProjectsScreen />, {
			"GET /projects": [200, page([])],
		}).rendered;
		expect(await screen.findByText("Todavía no hay proyectos.")).toBeTruthy();

		await screen.unmount();
		await renderApp(<ProjectsScreen />, {
			"GET /projects": [403, apiError("FORBIDDEN")],
		}).rendered;
		expect(await screen.findByText(/Tu rol en este workspace/)).toBeTruthy();
	});

	it("project detail prints what it earns per currency", async () => {
		await renderApp(<ProjectScreen id="p1" />, {
			"GET /projects/p1": [200, project],
			"GET /projects/p1/tasks": [200, page([task])],
			"GET /time/timer": idle,
			"GET /finance/currencies": [200, page([{ code: "USD", scale: 2 }])],
			"GET /analytics/projects/p1/economics": [
				200,
				{
					currencies: [
						{
							currency: "USD",
							income: "1200.00",
							expense: "96.00",
							net: "1104.00",
							net_per_hour: "46.00",
						},
					],
					hours: { total_hours: "24.00", billable_hours: "20.00" },
					hours_from: "2025-12-10",
					hours_to: "2026-12-10",
					timezone: "America/La_Paz",
				},
			],
		}).rendered;
		expect(
			await screen.findByLabelText("46,00 USD por hora neta"),
		).toBeTruthy();
		expect(screen.getByText("Web Acme rinde")).toBeTruthy();
		expect(screen.getByText("+1.200,00 USD")).toBeTruthy();
		expect(screen.getByText("−96,00 USD")).toBeTruthy();
	});
});

describe("Capturar", () => {
	const account = {
		id: "a1",
		name: "Banco",
		currency: "USD",
		balance: "100.00",
	};
	const routes = {
		"GET /finance/accounts": [200, page([account])] as [number, unknown],
		"GET /finance/categories": [200, page([])] as [number, unknown],
		"GET /finance/currencies": [200, page([{ code: "USD", scale: 2 }])] as [
			number,
			unknown,
		],
		"GET /projects": [200, page([])] as [number, unknown],
		"GET /time/timer": idle,
	};

	it("keeps one Idempotency-Key per attempt", async () => {
		let attempts = 0;
		const api = renderApp(<CaptureScreen />, {
			...routes,
			"POST /finance/transactions": () =>
				++attempts === 1 ? [503, apiError("SERVICE_UNAVAILABLE")] : [201, {}],
		});
		await api.rendered;
		const amount = await screen.findByLabelText("Importe en USD");
		const send = () =>
			fireEvent.press(screen.getByRole("button", { name: "Registrar gasto" }));
		const posts = () => api.calls.filter((c) => c.method === "POST");

		await fireEvent.changeText(amount, "12,50");
		await send();
		expect(await screen.findByText(/no está disponible/)).toBeTruthy();
		await send();
		await waitFor(() => expect(posts()).toHaveLength(2));
		const keys = () => posts().map((c) => c.headers.get("idempotency-key"));
		expect(keys()[0]).toBe(keys()[1]);
		expect(posts()[0]?.body).toEqual({
			kind: "expense",
			account_id: "a1",
			amount: "12.50",
		});

		expect(await screen.findByText("Gasto registrado: 12,50 USD")).toBeTruthy();
		await fireEvent.changeText(amount, "12,50");
		await send();
		await waitFor(() => expect(posts()).toHaveLength(3));
		expect(keys()[2]).not.toBe(keys()[0]);
	});

	it("does not send an amount the currency cannot hold", async () => {
		const api = renderApp(<CaptureScreen />, routes);
		await api.rendered;
		await fireEvent.changeText(
			await screen.findByLabelText("Importe en USD"),
			"1,005",
		);
		await fireEvent.press(
			screen.getByRole("button", { name: "Registrar gasto" }),
		);
		expect(
			screen.getByText("Esta divisa admite como mucho 2 decimales."),
		).toBeTruthy();
		expect(api.calls.some((c) => c.method === "POST")).toBe(false);
	});

	it("explains itself without accounts and to viewers", async () => {
		await renderApp(<CaptureScreen />, {
			...routes,
			"GET /finance/accounts": [200, page([])],
		}).rendered;
		expect(await screen.findByText("No hay cuentas.")).toBeTruthy();

		await screen.unmount();
		await renderApp(<CaptureScreen />, routes, "viewer").rendered;
		expect(
			screen.getByText(
				"Tu rol en este workspace no permite registrar movimientos.",
			),
		).toBeTruthy();
	});
});

describe("auth screens", () => {
	const fill = async (label: string, value: string) =>
		fireEvent.changeText(screen.getByLabelText(label), value);

	it("offers to resend the email on EMAIL_NOT_VERIFIED", async () => {
		const signIn = jest.fn(async () => {
			throw new ApiError(403, "EMAIL_NOT_VERIFIED", "x");
		});
		await renderWithAuth(<LoginScreen />, auth({ signIn }));
		await fill("Email", "a@example.test");
		await fill("Contraseña", "correct-horse-battery");
		await fireEvent.press(screen.getByRole("button", { name: "Entrar" }));
		expect(
			await screen.findByRole("button", { name: "Reenviar correo" }),
		).toBeTruthy();
		expect(signIn).toHaveBeenCalledWith("https://api.test", {
			email: "a@example.test",
			password: "correct-horse-battery",
		});
	});

	it("asks to check the inbox after a 202 registration", async () => {
		const signUp = jest.fn(async () => {});
		await renderWithAuth(<RegisterScreen />, auth({ signUp }));
		await fill("Nombre", "Ana");
		await fill("Email", "ana@example.test");
		await fill("Contraseña", "correct-horse-battery");
		await fireEvent.press(screen.getByRole("button", { name: "Crear cuenta" }));
		expect(await screen.findByText("Revisa tu correo")).toBeTruthy();
		expect(signUp).toHaveBeenCalledWith(
			"https://api.test",
			expect.objectContaining({ timezone: expect.any(String) }),
		);
	});
});

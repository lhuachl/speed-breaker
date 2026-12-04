import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/hooks/use-projects";
import type { TimeEntry, TimerState } from "@/hooks/use-timer";
import { qk } from "@/lib/query";
import { renderWithClient, testQueryClient } from "@/test/render";
import { TimerStrip } from "./TimerStrip";

const ws = "11111111-1111-4111-8111-111111111111";
const project: Project = {
	id: "22222222-2222-4222-8222-222222222222",
	name: "Panadería Ejemplo",
	status: "active",
	color: "#ff2e93",
	created_at: "2026-12-01T10:00:00Z",
	updated_at: "2026-12-01T10:00:00Z",
};

function entry(overrides: Partial<TimeEntry> = {}): TimeEntry {
	return {
		id: "33333333-3333-4333-8333-333333333333",
		user_id: "44444444-4444-4444-8444-444444444444",
		project_id: project.id,
		task_id: null,
		started_at: "2026-12-04T14:00:00Z",
		stopped_at: null,
		running: true,
		duration_seconds: 6432,
		billable: false,
		created_at: "2026-12-04T14:00:00Z",
		updated_at: "2026-12-04T14:00:00Z",
		...overrides,
	};
}

function seeded(timer: TimerState) {
	const client = testQueryClient();
	client.setQueryData(qk.projects(ws, {}), [project]);
	client.setQueryData(qk.projects(ws, { status: "active" }), [project]);
	client.setQueryData(qk.timer(ws), timer);
	return client;
}

describe("TimerStrip", () => {
	it("shows an in-world skeleton while the timer loads", () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		);
		renderWithClient(<TimerStrip ws={ws} />);
		expect(
			screen.getByRole("status", { name: "Cargando el temporizador" }),
		).toBeInTheDocument();
	});

	it("offers to start when nothing is running", () => {
		renderWithClient(<TimerStrip ws={ws} />, seeded({ running: null }));
		expect(
			screen.getByRole("button", { name: /Iniciar temporizador/ }),
		).toBeInTheDocument();
		expect(screen.queryByTestId("timer-strip")).not.toBeInTheDocument();
	});

	it("prints project, clock and the stop action while running", () => {
		renderWithClient(<TimerStrip ws={ws} />, seeded({ running: entry() }));
		const strip = screen.getByTestId("timer-strip");
		expect(strip).toHaveTextContent("Panadería Ejemplo");
		expect(strip).toHaveTextContent("01:47:12");
		expect(screen.getByRole("button", { name: /Detener/ })).toBeEnabled();
		// Ya estaba en marcha al cargar: no se imprime de nuevo.
		expect(strip).toHaveAttribute("data-printing", "false");
	});

	it("sweeps the ink bands only when the timer starts during the session", async () => {
		vi.useFakeTimers();
		const client = seeded({ running: null });
		renderWithClient(<TimerStrip ws={ws} />, client);

		await act(async () => {
			client.setQueryData(qk.timer(ws), {
				running: entry({ duration_seconds: 0 }),
			});
			// TanStack Query notifica a los observadores en un setTimeout(0).
			vi.advanceTimersByTime(1);
		});
		const strip = screen.getByTestId("timer-strip");
		expect(strip).toHaveAttribute("data-printing", "true");

		await act(async () => {
			vi.advanceTimersByTime(600);
		});
		expect(strip).toHaveAttribute("data-printing", "false");
		vi.useRealTimers();
	});

	it("shows a translated error with a retry when the timer cannot be read", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json(
					{
						error: {
							code: "FORBIDDEN",
							message: "no",
							details: {},
							request_id: "req_1",
						},
					},
					{ status: 403 },
				),
			),
		);
		renderWithClient(<TimerStrip ws={ws} />);
		expect(
			await screen.findByText(
				"Tu rol en este workspace no permite hacer esto.",
			),
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Reintentar" }),
		).toBeInTheDocument();
	});
});

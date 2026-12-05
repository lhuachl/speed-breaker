import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/hooks/use-projects";
import type { TimerState } from "@/hooks/use-timer";
import { qk } from "@/lib/query";
import { renderWithClient, testQueryClient } from "@/test/render";
import { TimerControl } from "./TimerControl";

const ws = "11111111-1111-4111-8111-111111111111";
const project: Project = {
	id: "22222222-2222-4222-8222-222222222222",
	name: "Café Tunari · web",
	status: "active",
	color: "#ff2e93",
	created_at: "2026-12-01T10:00:00Z",
	updated_at: "2026-12-01T10:00:00Z",
};

function renderControl(timer: TimerState) {
	vi.stubGlobal(
		"fetch",
		vi.fn(() => new Promise(() => {})),
	);
	const client = testQueryClient();
	client.setQueryData(qk.timer(ws), timer);
	renderWithClient(
		<TimerControl
			ws={ws}
			projects={[project]}
			projectsById={new Map([[project.id, project]])}
			timeZone="America/La_Paz"
		/>,
		client,
	);
}

describe("TimerControl", () => {
	it("shows only the running entry's context: the top strip is the single clock and stop", () => {
		renderControl({
			running: {
				id: "33333333-3333-4333-8333-333333333333",
				user_id: "44444444-4444-4444-8444-444444444444",
				project_id: project.id,
				task_id: null,
				started_at: "2026-12-04T13:05:00Z",
				stopped_at: null,
				running: true,
				duration_seconds: 600,
				billable: false,
				created_at: "2026-12-04T13:05:00Z",
				updated_at: "2026-12-04T13:05:00Z",
			},
		});
		const card = screen.getByRole("region", { name: "Temporizador en marcha" });
		expect(card).toHaveTextContent("Café Tunari · web");
		expect(card).toHaveTextContent("desde las 09:05");
		expect(screen.queryByRole("button", { name: /Detener/ })).toBeNull();
		expect(card.querySelector(".ink-bands")).toBeNull();
		expect(
			screen.getByRole("link", { name: "Ver el proyecto" }),
		).toHaveAttribute("href", `/w/${ws}/proyectos/${project.id}`);
	});

	it("keeps the start affordance when idle", () => {
		renderControl({ running: null });
		expect(screen.getByRole("button", { name: /Iniciar/ })).toBeInTheDocument();
	});
});

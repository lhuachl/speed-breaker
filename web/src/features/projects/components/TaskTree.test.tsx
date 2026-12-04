import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/hooks/use-projects";
import type { Task } from "@/hooks/use-tasks";
import { qk } from "@/lib/query";
import { renderWithClient, testQueryClient } from "@/test/render";
import { projectKeys } from "../keys";
import { TaskTree } from "./TaskTree";

const ws = "11111111-1111-4111-8111-111111111111";
const project: Project = {
	id: "22222222-2222-4222-8222-222222222222",
	name: "Panadería Ejemplo",
	status: "active",
	color: "#ff2e93",
	created_at: "2026-12-01T10:00:00Z",
	updated_at: "2026-12-01T10:00:00Z",
};

function task(id: string, title: string, overrides: Partial<Task> = {}): Task {
	return {
		id,
		project_id: project.id,
		title,
		status: "todo",
		priority: "medium",
		position: 1024,
		parent_task_id: null,
		created_at: "2026-12-01T10:00:00Z",
		updated_at: "2026-12-01T10:00:00Z",
		...overrides,
	};
}

const parent = task(
	"33333333-3333-4333-8333-333333333331",
	"Maquetar checkout",
);
const child = task("33333333-3333-4333-8333-333333333332", "Botón de pago", {
	parent_task_id: parent.id,
});

function seeded(tasks: Task[]) {
	const client = testQueryClient();
	client.setQueryData(projectKeys.allTasks(ws, project.id), tasks);
	client.setQueryData(projectKeys.members(ws), []);
	client.setQueryData(qk.timer(ws), { running: null });
	client.setQueryData(qk.workspaces(), []);
	return client;
}

afterEach(() => vi.unstubAllGlobals());

describe("TaskTree", () => {
	it("shows subtasks under their task and lets an editor mark one done", async () => {
		const calls: { method: string; url: string; body: unknown }[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (request: Request) => {
				if (request.method === "GET") {
					return new Response(JSON.stringify({ data: [parent, child] }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				}
				const body = await request.json();
				calls.push({ method: request.method, url: request.url, body });
				return new Response(
					JSON.stringify({
						...child,
						status: "done",
						completed_at: "2026-12-04T12:00:00Z",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}),
		);
		renderWithClient(
			<TaskTree ws={ws} project={project} writable today="2026-12-04" />,
			seeded([parent, child]),
		);

		expect(
			screen.getByRole("button", { name: "Maquetar checkout" }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", {
				name: "Ocultar 1 subtareas de «Maquetar checkout»",
			}),
		).toHaveAttribute("aria-expanded", "true");

		await userEvent.click(
			screen.getByRole("checkbox", {
				name: "Marcar «Botón de pago» como hecha",
			}),
		);
		await waitFor(() => expect(calls).toHaveLength(1));
		expect(calls[0]?.method).toBe("PATCH");
		expect(calls[0]?.url).toContain(`/tasks/${child.id}`);
		expect(calls[0]?.body).toEqual({ status: "done" });
	});

	it("collapses a task's subtasks", async () => {
		renderWithClient(
			<TaskTree ws={ws} project={project} writable today="2026-12-04" />,
			seeded([parent, child]),
		);
		await userEvent.click(
			screen.getByRole("button", {
				name: "Ocultar 1 subtareas de «Maquetar checkout»",
			}),
		);
		expect(
			screen.queryByRole("button", { name: "Botón de pago" }),
		).not.toBeInTheDocument();
	});

	it("is read-only for a viewer", () => {
		renderWithClient(
			<TaskTree
				ws={ws}
				project={project}
				writable={false}
				today="2026-12-04"
			/>,
			seeded([parent]),
		);
		expect(
			screen.getByRole("checkbox", {
				name: "Marcar «Maquetar checkout» como hecha",
			}),
		).toBeDisabled();
		expect(
			screen.queryByRole("button", { name: /Añadir tarea/ }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Más acciones/ }),
		).not.toBeInTheDocument();
	});

	it("teaches the first step when there are no tasks", () => {
		renderWithClient(
			<TaskTree ws={ws} project={project} writable today="2026-12-04" />,
			seeded([]),
		);
		expect(
			screen.getByText("Este proyecto aún no tiene tareas."),
		).toBeInTheDocument();
		expect(screen.getByLabelText("Nueva tarea")).toBeInTheDocument();
	});
});

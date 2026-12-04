import { describe, expect, it } from "vitest";
import type { Task } from "@/hooks/use-tasks";
import {
	buildTaskTree,
	descendantCount,
	swapPositions,
	visibleRows,
} from "./tree";

function task(id: string, overrides: Partial<Task> = {}): Task {
	return {
		id,
		project_id: "p",
		title: id,
		status: "todo",
		priority: "medium",
		position: 1024,
		parent_task_id: null,
		created_at: "2026-12-01T10:00:00Z",
		updated_at: "2026-12-01T10:00:00Z",
		...overrides,
	};
}

const tasks: Task[] = [
	task("b", { position: 2048 }),
	task("a", { position: 1024 }),
	task("a2", { parent_task_id: "a", position: 2048, status: "done" }),
	task("a1", { parent_task_id: "a", position: 1024 }),
	task("a1x", { parent_task_id: "a1", priority: "urgent" }),
	task("orphan", { parent_task_id: "gone", position: 4096 }),
];

describe("task tree", () => {
	it("nests subtasks under their parent in position order", () => {
		const rows = visibleRows(buildTaskTree(tasks));
		expect(rows.map((r) => `${r.depth}:${r.task.id}`)).toEqual([
			"0:a",
			"1:a1",
			"2:a1x",
			"1:a2",
			"0:b",
			"0:orphan",
		]);
		expect(rows[0]?.childCount).toBe(2);
	});

	it("hides the children of collapsed tasks", () => {
		const rows = visibleRows(buildTaskTree(tasks), {
			collapsed: new Set(["a"]),
		});
		expect(rows.map((r) => r.task.id)).toEqual(["a", "b", "orphan"]);
	});

	it("keeps the ancestors of a match as context", () => {
		const rows = visibleRows(buildTaskTree(tasks), {
			matches: (t) => t.priority === "urgent",
		});
		expect(rows.map((r) => [r.task.id, r.contextOnly])).toEqual([
			["a", true],
			["a1", true],
			["a1x", false],
		]);
	});

	it("counts every descendant", () => {
		expect(descendantCount(tasks, "a")).toBe(3);
		expect(descendantCount(tasks, "b")).toBe(0);
	});

	it("swaps positions with the neighbour, or steps past an equal one", () => {
		const siblings = [task("x", { position: 10 }), task("y", { position: 20 })];
		expect(swapPositions(siblings, 1, -1)).toEqual([
			{ id: "y", position: 10 },
			{ id: "x", position: 20 },
		]);
		expect(swapPositions(siblings, 0, -1)).toEqual([]);
		const tied = [task("x", { position: 5 }), task("y", { position: 5 })];
		expect(swapPositions(tied, 1, -1)).toEqual([{ id: "y", position: 4 }]);
	});
});

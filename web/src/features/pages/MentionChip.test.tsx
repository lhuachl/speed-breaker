import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithClient, testQueryClient } from "@/test/render";
import type { ResolvedMention } from "./hooks";
import { pageKeys } from "./keys";
import { chipInk, MentionChip } from "./MentionChip";

const ws = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const taskId = "33333333-3333-4333-8333-333333333333";
const pageId = "44444444-4444-4444-8444-444444444444";

function render(type: string, id: string, resolved: ResolvedMention) {
	const client = testQueryClient();
	client.setQueryData(pageKeys.mention(ws, type, id), resolved);
	renderWithClient(<MentionChip ws={ws} target={{ type, id }} />, client);
	return screen.getByRole("link");
}

describe("MentionChip ink", () => {
	it("paints a task in the ink of its project", () => {
		const chip = render("task", taskId, {
			title: "Maquetar checkout",
			missing: false,
			archived: false,
			projectId,
			color: "#00c2ff",
		});
		expect(chip.getAttribute("style")).toContain("var(--ink-cian)");
		expect(chip).toHaveAttribute(
			"href",
			`/w/${ws}/proyectos/${projectId}?tarea=${taskId}`,
		);
	});

	it("paints a project in its own ink", () => {
		const chip = render("project", projectId, {
			title: "Café Tunari · web",
			missing: false,
			archived: false,
			projectId,
			color: "#ff2e93",
		});
		expect(chip.getAttribute("style")).toContain("var(--ink-fucsia)");
	});

	it("keeps pages, accounts and transactions as neutral paper chips", () => {
		const chip = render("page", pageId, {
			title: "Clientes",
			missing: false,
			archived: false,
		});
		expect(chip.getAttribute("style")).toBeNull();
		expect(chip).toHaveClass("border-paper-3", "text-paper");
		expect(chipInk("finance_transaction")).toBeNull();
		expect(chipInk("finance_account")).toBeNull();
	});

	it("uses the same ink for a task as for its project", () => {
		const project = { id: projectId, color: null };
		expect(chipInk("task", project)).toBe(chipInk("project", project));
	});
});

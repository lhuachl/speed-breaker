import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Project } from "@/hooks/use-projects";
import { qk } from "@/lib/query";
import { renderWithClient, testQueryClient } from "@/test/render";
import type { LinkedTransaction } from "../hooks";
import { projectKeys } from "../keys";
import { LinkedTransactions } from "./LinkedTransactions";

const ws = "11111111-1111-4111-8111-111111111111";
const project: Project = {
	id: "22222222-2222-4222-8222-222222222222",
	name: "Ferretería Ficticia",
	status: "active",
	color: "#00c2ff",
	created_at: "2026-12-01T10:00:00Z",
	updated_at: "2026-12-01T10:00:00Z",
};

function link(
	id: string,
	title: string,
	kind: "income" | "expense",
	amount: string,
	status: "posted" | "reversed" = "posted",
): LinkedTransaction {
	return {
		project_id: project.id,
		linked_at: "2026-12-02T10:00:00Z",
		transaction: {
			id,
			title,
			kind,
			status,
			amounts: [amount],
			occurred_at: "2026-12-02T10:00:00Z",
		},
	};
}

function seeded(links: LinkedTransaction[]) {
	const client = testQueryClient();
	client.setQueryData(projectKeys.linked(ws, project.id), links);
	client.setQueryData(qk.currencies(ws), [
		{ code: "USD", name: "Dólar", kind: "fiat", scale: 2, custom: false },
	]);
	return client;
}

describe("LinkedTransactions", () => {
	it("signs income and expense and strikes reversed ones", () => {
		renderWithClient(
			<LinkedTransactions
				ws={ws}
				project={project}
				writable
				timeZone="UTC"
				today="2026-12-04"
			/>,
			seeded([
				link("t1", "Anticipo de diseño", "income", "1200.00 USD"),
				link("t2", "Hosting anual", "expense", "96.00 USD"),
				link("t3", "Plantilla duplicada", "expense", "45.00 USD", "reversed"),
			]),
		);
		const table = screen.getByRole("table");
		expect(within(table).getByText("+1.200,00 USD")).toHaveClass(
			"text-ink-verde",
		);
		expect(within(table).getByText("−96,00 USD")).toHaveClass(
			"text-ink-fucsia",
		);
		const reversed = within(table).getByText("−45,00 USD");
		expect(reversed).toHaveClass("line-through", "decoration-ink-fucsia");
		expect(within(table).getByText("Revertida")).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Desvincular «Hosting anual»" }),
		).toBeInTheDocument();
	});

	it("hides writes from a viewer", () => {
		renderWithClient(
			<LinkedTransactions
				ws={ws}
				project={project}
				writable={false}
				timeZone="UTC"
				today="2026-12-04"
			/>,
			seeded([link("t1", "Anticipo", "income", "10.00 USD")]),
		);
		expect(
			screen.queryByRole("button", { name: /Vincular transacción/ }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Desvincular/ }),
		).not.toBeInTheDocument();
	});
});

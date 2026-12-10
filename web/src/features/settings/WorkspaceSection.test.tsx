import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderWithClient } from "@/test/render";
import { WorkspaceSection } from "./sections/WorkspaceSection";
import { sectionProps, stubApi, WS, workspace } from "./test-utils";

const currency = (code: string, name: string) => ({
	code,
	name,
	kind: "fiat",
	scale: 2,
	custom: false,
});

const catalogue = () => ({
	data: [currency("BOB", "Boliviano"), currency("USD", "US dollar")],
	next_cursor: null,
});

describe("WorkspaceSection working currencies", () => {
	it("saves them in the order the admin picks them", async () => {
		const { calls } = stubApi({
			"GET /finance/currencies": catalogue,
			"GET /workspaces": () => ({
				data: [workspace("admin")],
				next_cursor: null,
			}),
			[`PATCH /workspaces/${WS}`]: () => ({
				...workspace("admin"),
				working_currencies: ["USD", "BOB"],
			}),
		});
		const user = userEvent.setup();
		renderWithClient(<WorkspaceSection {...sectionProps("admin")} />);

		const usd = await screen.findByRole("checkbox", { name: /USD/ });
		const save = screen.getByRole("button", { name: "Guardar divisas" });
		expect(save).toBeDisabled();
		await user.click(usd);
		await user.click(screen.getByRole("checkbox", { name: /BOB/ }));
		expect(
			screen.getByText("Se ofrecen en este orden: USD, BOB."),
		).toBeInTheDocument();
		await user.click(save);

		await waitFor(() =>
			expect(calls.some((c) => c.method === "PATCH")).toBe(true),
		);
		const sent = calls.find((c) => c.method === "PATCH");
		await expect(sent?.clone().json()).resolves.toEqual({
			working_currencies: ["USD", "BOB"],
		});
	});

	it("only shows them to someone who cannot change them", async () => {
		stubApi({ "GET /finance/currencies": catalogue });
		const props = sectionProps("viewer");
		renderWithClient(
			<WorkspaceSection
				{...props}
				workspace={{ ...props.workspace, working_currencies: ["BOB"] }}
			/>,
		);
		expect(screen.getByText("BOB")).toBeInTheDocument();
		expect(screen.queryByRole("checkbox")).toBeNull();
		expect(
			screen.queryByRole("button", { name: "Guardar divisas" }),
		).toBeNull();
	});
});

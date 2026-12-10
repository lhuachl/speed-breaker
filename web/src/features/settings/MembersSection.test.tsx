import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithClient } from "@/test/render";
import type { Member } from "./hooks";
import { MembersSection } from "./sections/MembersSection";
import { me, sectionProps, stubApi } from "./test-utils";

function member(name: string, role: Member["role"], id: string): Member {
	return {
		user_id: id,
		display_name: name,
		email: `${name.toLowerCase().replaceAll(" ", ".")}@example.test`,
		role,
		joined_at: "2026-12-02T10:00:00Z",
	};
}

const owner = member(
	"Olga Dueña",
	"owner",
	"44444444-4444-4444-8444-444444444444",
);
const editor = member(
	"Eva Editora",
	"editor",
	"55555555-5555-4555-8555-555555555555",
);

describe("MembersSection", () => {
	it("gives a viewer a read-only list with role badges", async () => {
		stubApi({
			"GET /members": () => ({
				data: [owner, member(me.display_name, "viewer", me.id)],
				next_cursor: null,
			}),
		});
		renderWithClient(<MembersSection {...sectionProps("viewer")} />);
		expect(await screen.findByText("Olga Dueña")).toBeInTheDocument();
		expect(screen.getByTestId("read-only-notice")).toBeInTheDocument();
		expect(screen.queryByRole("combobox")).toBeNull();
		expect(screen.queryByRole("button", { name: /Quitar/ })).toBeNull();
		expect(
			within(screen.getByRole("table")).getByText("Propietario"),
		).toBeInTheDocument();
	});

	it("lets an admin manage editors but never the owner or themself", async () => {
		stubApi({
			"GET /members": () => ({
				data: [owner, member(me.display_name, "admin", me.id), editor],
				next_cursor: null,
			}),
		});
		renderWithClient(<MembersSection {...sectionProps("admin")} />);
		expect(
			await screen.findByRole("combobox", { name: "Rol de Eva Editora" }),
		).toBeInTheDocument();
		expect(screen.getAllByRole("combobox")).toHaveLength(1);
		expect(
			screen.getByRole("button", { name: "Quitar a Eva Editora" }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Quitar a Olga Dueña" }),
		).toBeNull();
		expect(
			screen.queryByRole("button", { name: `Quitar a ${me.display_name}` }),
		).toBeNull();
	});

	it("offers to load the next page when the API has more", async () => {
		stubApi({
			"GET /members": (request) =>
				new URL(request.url).searchParams.get("cursor")
					? { data: [editor], next_cursor: null }
					: { data: [owner], next_cursor: "next" },
		});
		renderWithClient(<MembersSection {...sectionProps("owner")} />);
		const more = await screen.findByRole("button", { name: "Cargar más" });
		more.click();
		expect(await screen.findByText("Eva Editora")).toBeInTheDocument();
	});

	it("lets only the owner of a shared workspace transfer it, with a warning", async () => {
		// Radix Select desplaza la opción activa; jsdom no lo implementa.
		Element.prototype.scrollIntoView = vi.fn();
		const { calls } = stubApi({
			"GET /members": () => ({
				data: [member(me.display_name, "owner", me.id), editor],
				next_cursor: null,
			}),
			"POST /transfer-ownership": () => ({}),
		});
		const user = userEvent.setup();
		renderWithClient(<MembersSection {...sectionProps("owner")} />);

		const submit = await screen.findByRole("button", {
			name: "Transferir propiedad",
		});
		expect(submit).toBeDisabled();
		screen.getByRole("combobox", { name: "Nuevo propietario" }).focus();
		await user.keyboard("{Enter}");
		await user.click(
			await screen.findByRole("option", { name: /Eva Editora/ }),
		);
		await user.click(submit);

		const dialog = await screen.findByRole("alertdialog");
		expect(dialog).toHaveTextContent("pasa a ser propietario");
		expect(dialog).toHaveTextContent("Tú quedas como admin");
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
		await user.click(
			within(dialog).getByRole("button", { name: "Transferir propiedad" }),
		);

		const sent = calls.find((c) => c.method === "POST");
		expect(sent?.url).toContain("/transfer-ownership");
		await expect(sent?.clone().json()).resolves.toEqual({
			user_id: editor.user_id,
		});
	});

	it("never offers the transfer to admins or in a personal workspace", async () => {
		stubApi({
			"GET /members": () => ({
				data: [owner, member(me.display_name, "admin", me.id), editor],
				next_cursor: null,
			}),
		});
		renderWithClient(<MembersSection {...sectionProps("admin")} />);
		await screen.findByText("Eva Editora");
		expect(screen.queryByText("Transferir propiedad")).toBeNull();

		const props = sectionProps("owner");
		renderWithClient(
			<MembersSection
				{...props}
				workspace={{ ...props.workspace, kind: "personal" }}
			/>,
		);
		await waitFor(() =>
			expect(screen.getAllByText("Eva Editora")).toHaveLength(2),
		);
		expect(screen.queryByText("Transferir propiedad")).toBeNull();
	});
});

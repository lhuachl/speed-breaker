import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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
});

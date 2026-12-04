import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderWithClient } from "@/test/render";
import { InvitationsSection } from "./sections/InvitationsSection";
import { envelope, sectionProps, stubApi } from "./test-utils";

describe("InvitationsSection", () => {
	it("explains that the server has no outgoing mail on a 503", async () => {
		const user = userEvent.setup();
		stubApi({
			"GET /invitations": () => ({ data: [], next_cursor: null }),
			"POST /invitations": () => envelope("SERVICE_UNAVAILABLE", 503),
		});
		renderWithClient(<InvitationsSection {...sectionProps("owner")} />);
		await screen.findByText(/No hay invitaciones esperando respuesta/);
		await user.type(screen.getByLabelText("Email"), "nueva@example.test");
		await user.click(screen.getByRole("button", { name: "Enviar invitación" }));
		expect(await screen.findByText("Sin correo saliente")).toBeInTheDocument();
		expect(
			screen.getByText(/no tiene correo saliente configurado/),
		).toBeInTheDocument();
		expect(screen.queryByText("english text")).toBeNull();
	});

	it("validates the email before calling the API", async () => {
		const user = userEvent.setup();
		const { fetch } = stubApi({
			"GET /invitations": () => ({ data: [], next_cursor: null }),
		});
		renderWithClient(<InvitationsSection {...sectionProps("admin")} />);
		await screen.findByText(/No hay invitaciones esperando respuesta/);
		await user.type(screen.getByLabelText("Email"), "no-es-un-email");
		await user.click(screen.getByRole("button", { name: "Enviar invitación" }));
		expect(screen.getByText(/Escribe un email válido/)).toBeInTheDocument();
		expect(
			fetch.mock.calls.every(([r]) => (r as Request).method === "GET"),
		).toBe(true);
	});

	it("lists pending invitations with a revoke action and hides the history", async () => {
		stubApi({
			"GET /invitations": () => ({
				data: [
					{
						id: "66666666-6666-4666-8666-666666666666",
						email: "pendiente@example.test",
						role: "editor",
						status: "pending",
						expires_at: "2026-12-11T10:00:00Z",
						created_at: "2026-12-04T10:00:00Z",
					},
					{
						id: "77777777-7777-4777-8777-777777777777",
						email: "vieja@example.test",
						role: "viewer",
						status: "accepted",
						expires_at: "2026-12-08T10:00:00Z",
						created_at: "2026-12-01T10:00:00Z",
					},
				],
				next_cursor: null,
			}),
		});
		renderWithClient(<InvitationsSection {...sectionProps("owner")} />);
		expect(
			await screen.findByRole("button", {
				name: "Revocar la invitación a pendiente@example.test",
			}),
		).toBeInTheDocument();
		expect(screen.getByText(/Historial \(1\)/)).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /vieja@example.test/ }),
		).toBeNull();
	});
});

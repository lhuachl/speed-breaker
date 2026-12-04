import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderWithClient } from "@/test/render";
import type { ApiKey } from "./hooks";
import { ApiKeysSection } from "./sections/ApiKeysSection";
import { sectionProps, stubApi } from "./test-utils";

const TOKEN = "sbk_0123456789abcdef_c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0";

const key: ApiKey = {
	id: "33333333-3333-4333-8333-333333333333",
	name: "Script de facturación",
	role: "viewer",
	prefix: "0123456789abcdef",
	created_at: "2026-12-04T10:00:00Z",
	last_used_at: null,
	revoked_at: null,
};

describe("ApiKeysSection", () => {
	it("shows the full secret once, then only the prefix", async () => {
		const user = userEvent.setup();
		let created = false;
		stubApi({
			"GET /api-keys": () => ({
				data: created ? [key] : [],
				next_cursor: null,
			}),
			"POST /api-keys": () => {
				created = true;
				return { status: 201, body: { key, token: TOKEN } };
			},
		});
		const { client } = renderWithClient(
			<ApiKeysSection {...sectionProps("owner")} />,
		);

		await screen.findByText("Sin API keys");
		await user.click(
			screen.getAllByRole("button", {
				name: /Crear API key/,
			})[0] as HTMLElement,
		);
		const dialog = await screen.findByRole("dialog");
		await user.type(within(dialog).getByLabelText("Nombre"), key.name);
		await user.click(
			within(dialog).getByRole("button", { name: "Crear API key" }),
		);

		const secret = await within(dialog).findByLabelText(`Clave «${key.name}»`);
		expect(secret).toHaveValue(TOKEN);
		expect(within(dialog).getByText(/Cópiala ahora/)).toBeInTheDocument();

		await user.click(
			within(dialog).getByRole("button", { name: "Ya la he guardado" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		// La lista muestra el prefijo, nunca el secreto.
		expect(await screen.findByText(`sbk_${key.prefix}_…`)).toBeInTheDocument();
		expect(document.body.textContent).not.toContain(TOKEN);
		expect(screen.queryByDisplayValue(TOKEN)).toBeNull();

		// Ni en la caché de TanStack Query ni en el almacenamiento del navegador.
		const cached = JSON.stringify([
			client
				.getQueryCache()
				.getAll()
				.map((q) => q.state.data),
			client
				.getMutationCache()
				.getAll()
				.map((m) => m.state.data),
		]);
		expect(cached).not.toContain(TOKEN);
		expect(JSON.stringify({ ...window.localStorage })).not.toContain(TOKEN);
		expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(TOKEN);
	});

	it("explains why editors cannot manage keys and never asks the API", async () => {
		const { fetch } = stubApi({});
		renderWithClient(<ApiKeysSection {...sectionProps("editor")} />);
		expect(screen.getByTestId("read-only-notice")).toHaveTextContent(
			/Solo los admins y el propietario/,
		);
		expect(screen.queryByRole("button", { name: /Crear API key/ })).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});
});

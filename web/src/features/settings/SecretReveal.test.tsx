import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SecretReveal } from "./SecretReveal";

const TOKEN = "sbk_0123456789abcdef_secreto";

describe("SecretReveal", () => {
	it("shows the whole token with a warning that it will not be shown again", () => {
		render(<SecretReveal token={TOKEN} name="CI" onDone={() => {}} />);
		expect(screen.getByLabelText("Clave «CI»")).toHaveValue(TOKEN);
		expect(screen.getByRole("alert")).toHaveTextContent(/única vez/);
	});

	it("copies the token to the clipboard", async () => {
		const user = userEvent.setup();
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		render(<SecretReveal token={TOKEN} name="CI" onDone={() => {}} />);
		await user.click(screen.getByRole("button", { name: "Copiar" }));
		expect(writeText).toHaveBeenCalledWith(TOKEN);
		expect(screen.getByRole("button", { name: "Copiada" })).toBeInTheDocument();
	});

	it("selects the token for manual copy when the clipboard is blocked", async () => {
		const user = userEvent.setup();
		Object.defineProperty(navigator, "clipboard", {
			value: {
				writeText: vi.fn(async () => {
					throw new Error("denied");
				}),
			},
			configurable: true,
		});
		render(<SecretReveal token={TOKEN} name="CI" onDone={() => {}} />);
		await user.click(screen.getByRole("button", { name: "Copiar" }));
		expect(screen.getByText(/cópiala con Ctrl\+C/)).toBeInTheDocument();
	});

	it("closes only when the user says the key is saved", async () => {
		const user = userEvent.setup();
		const onDone = vi.fn();
		render(<SecretReveal token={TOKEN} name="CI" onDone={onDone} />);
		await user.click(screen.getByRole("button", { name: "Ya la he guardado" }));
		expect(onDone).toHaveBeenCalledOnce();
	});
});

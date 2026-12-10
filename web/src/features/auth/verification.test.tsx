import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "./LoginForm";
import { RegisterForm } from "./RegisterForm";
import { VerifyEmail } from "./VerifyEmail";

/** Simula el BFF: registra cada llamada y responde lo que indique `reply`. */
function stubBff(reply: (path: string) => Response) {
	const calls: { path: string; body: unknown }[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (path: string, init: RequestInit) => {
			calls.push({ path, body: JSON.parse(String(init.body)) });
			return reply(path);
		}),
	);
	return calls;
}

const accepted = () =>
	new Response(JSON.stringify({ status: "verification_sent" }), {
		status: 202,
	});

const failure = (status: number, code: string) =>
	new Response(
		JSON.stringify({
			error: { code, message: "x", details: {}, request_id: "req_1" },
		}),
		{ status },
	);

afterEach(() => vi.unstubAllGlobals());

async function fillRegistration(email: string) {
	const user = userEvent.setup();
	await user.type(screen.getByLabelText("Nombre"), "Nadia");
	await user.type(screen.getByLabelText("Email"), email);
	await user.type(
		screen.getByLabelText("Contraseña", { selector: "input" }),
		"una frase bastante larga",
	);
	await user.click(screen.getByRole("button", { name: "Crear cuenta" }));
	return user;
}

describe("RegisterForm", () => {
	it("asks to check the email, sends next with the request and can resend", async () => {
		const calls = stubBff(accepted);
		render(<RegisterForm next="/invitacion?token=sbi_a" />);
		const user = await fillRegistration("nadia@example.test");

		expect(
			await screen.findByRole("heading", { name: "Revisa tu correo" }),
		).toHaveFocus();
		expect(screen.getByText("nadia@example.test")).toBeInTheDocument();
		expect(calls[0]).toMatchObject({
			path: "/bff/auth/register",
			body: { next: "/invitacion?token=sbi_a" },
		});

		await user.click(
			screen.getByRole("button", { name: "Reenviar el correo" }),
		);
		await waitFor(() =>
			expect(screen.getByRole("status")).toHaveTextContent("Pedido."),
		);
		expect(calls[1]).toEqual({
			path: "/bff/auth/resend-verification",
			body: { email: "nadia@example.test" },
		});
	});
});

describe("LoginForm", () => {
	const logIn = async () => {
		const user = userEvent.setup();
		await user.type(screen.getByLabelText("Email"), "pend@example.test");
		await user.type(
			screen.getByLabelText("Contraseña", { selector: "input" }),
			"una frase bastante larga",
		);
		await user.click(screen.getByRole("button", { name: "Entrar" }));
	};

	it("offers to resend the link when the email is not verified", async () => {
		stubBff((path) =>
			path.endsWith("/login") ? failure(403, "EMAIL_NOT_VERIFIED") : accepted(),
		);
		render(<LoginForm next={null} />);
		await logIn();

		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Todavía no confirmaste tu correo.",
		);
		expect(
			screen.getByRole("button", { name: "Reenviar el correo" }),
		).toBeInTheDocument();
	});

	it("does not offer it after a wrong password", async () => {
		stubBff(() => failure(401, "UNAUTHENTICATED"));
		render(<LoginForm next={null} />);
		await logIn();

		expect(await screen.findByRole("alert")).toHaveTextContent(
			"El email o la contraseña no coinciden.",
		);
		expect(
			screen.queryByRole("button", { name: "Reenviar el correo" }),
		).not.toBeInTheDocument();
	});
});

describe("VerifyEmail", () => {
	it("does not consume the token until the button is pressed", async () => {
		const calls = stubBff(() => failure(422, "VERIFICATION_TOKEN_INVALID"));
		render(<VerifyEmail token="sbv_abc" next={null} />);
		expect(calls).toHaveLength(0);

		await userEvent.click(
			screen.getByRole("button", { name: "Confirmar y entrar" }),
		);

		expect(
			await screen.findByRole("heading", { name: "Este enlace ya no sirve" }),
		).toHaveFocus();
		expect(calls).toEqual([
			{ path: "/bff/auth/verify-email", body: { token: "sbv_abc" } },
		]);
		expect(
			screen.getByRole("button", { name: "Enviar otro enlace" }),
		).toBeInTheDocument();
	});

	it("explains a link without a token", () => {
		render(<VerifyEmail token={null} next={null} />);
		expect(
			screen.getByRole("heading", { name: "Falta el enlace" }),
		).toBeInTheDocument();
	});
});

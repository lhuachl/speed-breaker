import { expect, type Page, test } from "@playwright/test";
import {
	confirmEmail,
	PASSWORD,
	registerViaUi,
	submitRegistration,
	uniqueEmail,
} from "./helpers";
import { mailsTo, verificationPath, waitForMail } from "./mailpit";

const HOY = /\/w\/[0-9a-f-]{36}\/hoy$/;

async function register(page: Page, email: string): Promise<void> {
	await page.goto("/registro");
	await submitRegistration(page, { name: "Persona de Prueba", email });
}

async function tryLogin(
	page: Page,
	email: string,
	password: string,
): Promise<void> {
	await page.goto("/entrar");
	await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Contraseña", { exact: true }).fill(password);
	await page.getByRole("button", { name: "Entrar" }).click();
}

test("registration shows the same screen for a new and an existing email", async ({
	page,
}) => {
	const { email: existing } = await registerViaUi(page);
	await page.getByRole("button", { name: "Salir" }).click();
	await expect(page).toHaveURL(/\/entrar$/);

	const screen = async (email: string) => {
		await register(page, email);
		const text = (await page.getByRole("main").textContent()) ?? "";
		return text.replace(email, "<email>");
	};
	const fresh = uniqueEmail("nueva");
	const forFresh = await screen(fresh);
	const forExisting = await screen(existing);
	expect(forExisting).toBe(forFresh);
	// La diferencia solo la ve el dueño del buzón: un aviso sin enlace de alta.
	const notice = await waitForMail(existing, "ya tiene una");
	expect(notice).toContain("/entrar");
	expect(notice).not.toContain("token=");
	await waitForMail(fresh, "/verificar?");
	expect(
		(await mailsTo(existing)).filter((t) => t.includes("/verificar?")),
	).toHaveLength(1);
});

test("logging in before confirming offers to resend the link", async ({
	page,
}) => {
	const email = uniqueEmail("pendiente");
	await register(page, email);
	await waitForMail(email, "/verificar?");

	await tryLogin(page, email, "not-the-password-1");
	await expect(page.getByRole("alert")).toHaveText(
		"El email o la contraseña no coinciden.",
	);
	await expect(
		page.getByRole("button", { name: "Reenviar el correo" }),
	).toHaveCount(0);

	await tryLogin(page, email, PASSWORD);
	await expect(page.getByRole("alert")).toContainText(
		"Todavía no confirmaste tu correo.",
	);
	await page.getByRole("button", { name: "Reenviar el correo" }).click();
	await expect(page.getByRole("status")).toContainText("Pedido.");

	await page.goto(await verificationPath(email, 2));
	await page.getByRole("button", { name: "Confirmar y entrar" }).click();
	await expect(page).toHaveURL(HOY);
});

test("a verification link needs a click and works only once", async ({
	page,
}) => {
	const email = uniqueEmail("enlace");
	await register(page, email);
	const link = await verificationPath(email);

	// Abrirlo (como hace un escáner de correo) no consume el token.
	await page.goto(link);
	await expect(
		page.getByRole("button", { name: "Confirmar y entrar" }),
	).toBeEnabled();
	await confirmEmail(page, email);
	await expect(page).toHaveURL(HOY);

	await page.goto("about:blank");
	await page.context().clearCookies();
	await page.goto(link);
	await page.getByRole("button", { name: "Confirmar y entrar" }).click();
	await expect(
		page.getByRole("heading", { name: "Este enlace ya no sirve" }),
	).toBeVisible();
	await expect(page).toHaveURL(/\/verificar\?token=/);
	await expect(
		page.getByRole("button", { name: "Enviar otro enlace" }),
	).toBeEnabled();
});

test("a verification address without a token says what is missing", async ({
	page,
}) => {
	await page.goto("/verificar");
	await expect(
		page.getByRole("heading", { name: "Falta el enlace" }),
	).toBeVisible();
});

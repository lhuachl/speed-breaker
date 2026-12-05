import { expect, test } from "@playwright/test";
import { loginViaUi, PASSWORD, registerViaUi, uniqueEmail } from "./helpers";

test("an anonymous visitor is sent to /entrar and back after logging in", async ({
	page,
}) => {
	const { email, workspaceUrl } = await registerViaUi(page);
	// Fuera de la app antes de borrar la sesión: si no, Hoy recibe un 401 y
	// redirige por su cuenta mientras navegamos.
	await page.goto("about:blank");
	await page.context().clearCookies();

	const target = `${workspaceUrl}/tiempo`;
	await page.goto(target);
	await expect(page).toHaveURL(/\/entrar\?next=/);
	expect(new URL(page.url()).searchParams.get("next")).toBe(
		new URL(target).pathname,
	);

	await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Contraseña", { exact: true }).fill(PASSWORD);
	await page.getByRole("button", { name: "Entrar" }).click();
	await expect(page).toHaveURL(target);
	await expect(
		page.getByRole("heading", { name: "Tiempo", level: 1 }),
	).toBeVisible();
});

test("registering lands on the empty Hoy of the personal workspace", async ({
	page,
}) => {
	await registerViaUi(page, { name: "Nadia de Prueba" });
	await expect(
		page.getByRole("heading", { name: "Hoy", level: 1 }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Tu primer proyecto" }),
	).toBeVisible();
	// Sin proyectos ni horas no hay «0:00» a escala de cartel: el primer paso
	// y su botón quedan en la primera vista.
	await expect(page.getByTestId("today-hours")).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Crear y empezar" }),
	).toBeInViewport();
	await expect(
		page.getByRole("button", { name: /Workspace: Personal/ }),
	).toBeVisible();
});

test("logout closes the session and login opens it again", async ({ page }) => {
	const { email } = await registerViaUi(page);
	await page.getByRole("button", { name: "Salir" }).click();
	await expect(page).toHaveURL(/\/entrar$/);

	await page.goto("/");
	await expect(page).toHaveURL(/\/entrar$/);

	await loginViaUi(page, email);
	await expect(
		page.getByRole("heading", { name: "Hoy", level: 1 }),
	).toBeVisible();
});

test("a wrong password shows the Spanish message, not the API text", async ({
	page,
}) => {
	await page.goto("/entrar");
	await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();
	await page.getByLabel("Email").fill(uniqueEmail("nadie"));
	await page
		.getByLabel("Contraseña", { exact: true })
		.fill("not-the-password-1");
	await page.getByRole("button", { name: "Entrar" }).click();
	await expect(page.getByRole("alert")).toHaveText(
		"El email o la contraseña no coinciden.",
	);
	await expect(page.getByText("authentication is required")).toHaveCount(0);
});

test("registration validates fields in Spanish", async ({ page }) => {
	await page.goto("/registro");
	await expect(
		page.getByRole("button", { name: "Crear cuenta" }),
	).toBeEnabled();
	await page.getByLabel("Nombre").fill("Corta");
	await page.getByLabel("Email").fill(uniqueEmail());
	await page.getByLabel("Contraseña", { exact: true }).fill("corta");
	await page.getByRole("button", { name: "Crear cuenta" }).click();
	await expect(page.getByText("Usa al menos 12 caracteres.")).toBeVisible();
	await expect(page).toHaveURL(/\/registro/);
});

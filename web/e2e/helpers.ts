import { expect, type Page } from "@playwright/test";

/** Datos sintéticos: emails únicos en example.test, nunca de personas reales. */
export function uniqueEmail(prefix = "e2e"): string {
	return `${prefix}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.test`;
}

export const PASSWORD = "e2e-password-1234";

/** Registro por la UI. Termina en Hoy del workspace personal. */
export async function registerViaUi(
	page: Page,
	options: { name?: string; email?: string } = {},
): Promise<{ email: string; workspaceUrl: string }> {
	const email = options.email ?? uniqueEmail();
	await page.goto("/registro");
	// El botón se habilita al hidratar: lo escrito antes se podría perder.
	await expect(
		page.getByRole("button", { name: "Crear cuenta" }),
	).toBeEnabled();
	await page.getByLabel("Nombre").fill(options.name ?? "Persona de Prueba");
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Contraseña", { exact: true }).fill(PASSWORD);
	await page.getByRole("button", { name: "Crear cuenta" }).click();
	await page.waitForURL(/\/w\/[0-9a-f-]{36}\/hoy$/);
	return { email, workspaceUrl: page.url().replace(/\/hoy$/, "") };
}

export async function loginViaUi(page: Page, email: string): Promise<void> {
	await page.goto("/entrar");
	await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Contraseña", { exact: true }).fill(PASSWORD);
	await page.getByRole("button", { name: "Entrar" }).click();
	await page.waitForURL(/\/w\/[0-9a-f-]{36}\/hoy$/);
}

/** Crea el primer proyecto desde el estado vacío de Hoy. */
export async function createFirstProject(
	page: Page,
	name: string,
): Promise<void> {
	const form = page.getByRole("region", { name: "Tu primer proyecto" });
	await expect(form).toBeVisible();
	await form.getByLabel("Nombre del proyecto").fill(name);
	await form.getByLabel("Tarifa por hora").fill("40");
	await form.getByRole("combobox", { name: "Divisa" }).click();
	await page.getByRole("option", { name: /^USD/ }).click();
	await form.getByRole("button", { name: "Crear y empezar" }).click();
}

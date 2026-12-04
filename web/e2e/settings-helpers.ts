import { expect, type Page } from "@playwright/test";

/**
 * Mailpit del stack de pruebas (web/e2e/compose.yml lo publica en 58026). En
 * local, contra `make up`: `E2E_MAILPIT_URL=http://localhost:8025`.
 */
const MAILPIT = (
	process.env.E2E_MAILPIT_URL ?? "http://localhost:58026"
).replace(/\/+$/, "");

/**
 * Token del correo de invitación enviado a `email`, leído de la API de Mailpit
 * como hace scripts/e2e/smoke.py.
 */
export async function invitationToken(email: string): Promise<string> {
	const deadline = Date.now() + 30_000;
	while (Date.now() < deadline) {
		const search = await fetch(
			`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
		);
		const found = (await search.json()) as { messages?: { ID: string }[] };
		const id = found.messages?.[0]?.ID;
		if (id) {
			const message = (await (
				await fetch(`${MAILPIT}/api/v1/message/${id}`)
			).json()) as { Text?: string; HTML?: string };
			const text = `${message.Text ?? ""}${message.HTML ?? ""}`;
			const match = /token=([A-Za-z0-9_\-.%]+)/.exec(text);
			if (match?.[1]) return decodeURIComponent(match[1]);
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	throw new Error(`No invitation email for ${email} in Mailpit (${MAILPIT})`);
}

/** Crea un workspace compartido desde Ajustes → Tus workspaces. Termina en sus Invitaciones. */
export async function createSharedWorkspace(
	page: Page,
	workspaceUrl: string,
	name: string,
): Promise<string> {
	await page.goto(`${workspaceUrl}/ajustes/workspaces`);
	const form = page.getByRole("form", {
		name: "Crear un workspace compartido",
	});
	await form.getByLabel("Nombre").fill(name);
	await form.getByRole("button", { name: "Crear workspace" }).click();
	await page.waitForURL(/\/w\/[0-9a-f-]{36}\/ajustes\/invitaciones$/);
	await expect(
		page.getByRole("heading", { name: "Invitaciones" }),
	).toBeVisible();
	return page.url().replace(/\/ajustes\/invitaciones$/, "");
}

/** Invita por email con un rol desde la sección Invitaciones abierta. */
export async function invite(
	page: Page,
	email: string,
	role: "Lector" | "Editor" | "Admin",
): Promise<void> {
	const form = page.getByRole("form", { name: "Invitar a alguien" });
	await form.getByLabel("Email").fill(email);
	await form.getByRole("combobox", { name: "Rol" }).click();
	await page.getByRole("option", { name: role }).click();
	await form.getByRole("button", { name: "Enviar invitación" }).click();
	await expect(
		page.getByRole("button", { name: `Revocar la invitación a ${email}` }),
	).toBeVisible();
}

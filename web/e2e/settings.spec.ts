import { type Browser, expect, type Page, test } from "@playwright/test";
import { PASSWORD, registerViaUi, uniqueEmail } from "./helpers";
import {
	createSharedWorkspace,
	invitationToken,
	invite,
} from "./settings-helpers";

test("changing the profile time zone moves Hoy to the new zone", async ({
	page,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	await expect(page.getByText("America/La Paz")).toBeVisible();

	await page.goto(`${workspaceUrl}/ajustes/perfil`);
	await page.getByRole("combobox", { name: "Zona horaria" }).click();
	await page.getByPlaceholder(/Busca una ciudad/).fill("Tokyo");
	await page.getByRole("option", { name: "Asia/Tokyo" }).click();
	await page.getByRole("button", { name: "Guardar perfil" }).click();
	await expect(page.getByText("Perfil guardado.")).toBeVisible();

	await page.goto(`${workspaceUrl}/hoy`);
	await expect(page.getByText("Asia/Tokyo")).toBeVisible();
	await expect(page.getByText("America/La Paz")).toHaveCount(0);
});

/** Segundo usuario en otro contexto: abre el enlace del correo sin sesión, crea su cuenta y acepta. */
async function acceptAsNewUser(
	browser: Browser,
	email: string,
	name: string,
): Promise<Page> {
	const token = await invitationToken(email);
	const context = await browser.newContext({
		locale: "es-ES",
		timezoneId: "America/La_Paz",
		viewport: { width: 1440, height: 900 },
	});
	const page = await context.newPage();
	// El enlace del correo: la web lo lleva a /invitacion y, sin sesión, a /entrar con next.
	await page.goto(`/invitations/accept?token=${encodeURIComponent(token)}`);
	await expect(page).toHaveURL(/\/entrar\?next=/);
	await expect(
		page.getByText("Entra o crea tu cuenta para aceptar la invitación."),
	).toBeVisible();
	await page.getByRole("link", { name: "Crear una cuenta" }).click();
	await expect(
		page.getByRole("button", { name: "Crear cuenta" }),
	).toBeEnabled();
	await page.getByLabel("Nombre").fill(name);
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Contraseña", { exact: true }).fill(PASSWORD);
	await page.getByRole("button", { name: "Crear cuenta" }).click();

	await expect(page).toHaveURL(/\/invitacion\?token=/);
	await expect(page.getByText(`Vas a aceptar como ${email}`)).toBeVisible();
	await page.getByRole("button", { name: "Aceptar invitación" }).click();
	await page.waitForURL(/\/w\/[0-9a-f-]{36}\/hoy$/);
	return page;
}

test("an invited person accepts by email and shows up in Miembros with the role", async ({
	page,
	browser,
}) => {
	const { workspaceUrl } = await registerViaUi(page, { name: "Olga Dueña" });
	const team = await createSharedWorkspace(page, workspaceUrl, "Equipo E2E");
	const guest = uniqueEmail("editora");
	await invite(page, guest, "Editor");

	const guestPage = await acceptAsNewUser(browser, guest, "Eva Editora");
	expect(guestPage.url()).toBe(`${team}/hoy`);
	await expect(
		guestPage.getByRole("button", { name: /Workspace: Equipo E2E/ }),
	).toBeVisible();

	await page.goto(`${team}/ajustes/miembros`);
	const row = page.getByRole("row", { name: /Eva Editora/ });
	await expect(row).toBeVisible();
	await expect(
		row.getByRole("combobox", { name: "Rol de Eva Editora" }),
	).toHaveText(/Editor/);
	await page.goto(`${team}/ajustes/invitaciones`);
	await expect(
		page.getByText(/No hay invitaciones esperando respuesta/),
	).toBeVisible();
	await guestPage.context().close();
});

test("a viewer sees members read-only and cannot change roles", async ({
	page,
	browser,
}) => {
	const { workspaceUrl } = await registerViaUi(page, { name: "Olga Dueña" });
	const team = await createSharedWorkspace(page, workspaceUrl, "Lectura E2E");
	const guest = uniqueEmail("lector");
	await invite(page, guest, "Lector");

	const viewer = await acceptAsNewUser(browser, guest, "Luis Lector");
	await viewer.goto(`${team}/ajustes/miembros`);
	await expect(viewer.getByRole("row", { name: /Olga Dueña/ })).toBeVisible();
	await expect(viewer.getByTestId("read-only-notice")).toContainText(
		"Solo los admins y el propietario",
	);
	await expect(viewer.getByRole("combobox")).toHaveCount(0);
	await expect(viewer.getByRole("button", { name: /^Quitar/ })).toHaveCount(0);

	// Invitaciones y API keys: explicación, no formularios.
	await viewer.goto(`${team}/ajustes/invitaciones`);
	await expect(viewer.getByTestId("read-only-notice")).toBeVisible();
	await expect(
		viewer.getByRole("button", { name: "Enviar invitación" }),
	).toHaveCount(0);
	await viewer.context().close();
});

test("a new API key shows its secret once and never again after reload", async ({
	page,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	await page.goto(`${workspaceUrl}/ajustes/api-keys`);
	await expect(
		page.getByRole("heading", { name: "Sin API keys" }),
	).toBeVisible();
	await page.getByRole("button", { name: "Crear API key" }).first().click();

	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("Nombre").fill("Script E2E");
	await dialog.getByRole("button", { name: "Crear API key" }).click();
	const secret = dialog.getByLabel("Clave «Script E2E»");
	await expect(secret).toHaveValue(/^sbk_[0-9a-f]{16}_.+/);
	const token = await secret.inputValue();
	await expect(dialog.getByText(/Cópiala ahora/)).toBeVisible();

	await dialog.getByRole("button", { name: "Ya la he guardado" }).click();
	await expect(dialog).toHaveCount(0);
	const prefix = token.slice(0, "sbk_".length + 16);
	await expect(page.getByText(`${prefix}_…`)).toBeVisible();

	await page.reload();
	await expect(page.getByText(`${prefix}_…`)).toBeVisible();
	expect(await page.content()).not.toContain(token);
	const stored = await page.evaluate(() =>
		JSON.stringify({ ...localStorage, ...sessionStorage }),
	);
	expect(stored).not.toContain(token);
});

test("the owner transfers a shared workspace and can then leave it", async ({
	page,
	browser,
}) => {
	const { workspaceUrl } = await registerViaUi(page, { name: "Olga Dueña" });
	const team = await createSharedWorkspace(page, workspaceUrl, "Traspaso E2E");
	const guest = uniqueEmail("heredera");
	await invite(page, guest, "Editor");
	const heir = await acceptAsNewUser(browser, guest, "Eva Editora");

	await page.goto(`${team}/ajustes/miembros`);
	await page.getByRole("combobox", { name: "Nuevo propietario" }).click();
	await page.getByRole("option", { name: /Eva Editora/ }).click();
	await page.getByRole("button", { name: "Transferir propiedad" }).click();
	const dialog = page.getByRole("alertdialog");
	await expect(dialog).toContainText("Tú quedas como admin");
	await dialog.getByRole("button", { name: "Transferir propiedad" }).click();

	await expect(
		page.getByText("Eva Editora es ahora propietario"),
	).toBeVisible();
	await expect(page.getByRole("row", { name: /Eva Editora/ })).toContainText(
		"Propietario",
	);
	await expect(
		page.getByRole("heading", { name: "Transferir propiedad" }),
	).toHaveCount(0);

	await heir.goto(`${team}/ajustes/miembros`);
	await expect(
		heir.getByRole("heading", { name: "Transferir propiedad" }),
	).toBeVisible();

	// Ya no es la dueña: ahora puede salir.
	await page.goto(`${workspaceUrl}/ajustes/workspaces`);
	await page.getByRole("button", { name: "Salir de Traspaso E2E" }).click();
	await page
		.getByRole("alertdialog")
		.getByRole("button", { name: "Salir" })
		.click();
	await expect(
		page.getByRole("button", { name: "Salir de Traspaso E2E" }),
	).toHaveCount(0);
	await heir.context().close();
});

test("working currencies are saved in the workspace", async ({ page }) => {
	const { workspaceUrl } = await registerViaUi(page);
	await page.goto(`${workspaceUrl}/ajustes/workspace`);
	await page.getByRole("checkbox", { name: /^BOB/ }).check();
	await page.getByRole("checkbox", { name: /^USD/ }).check();
	await page.getByRole("button", { name: "Guardar divisas" }).click();
	await expect(page.getByText("Divisas de trabajo guardadas.")).toBeVisible();

	await page.reload();
	await expect(
		page.getByText("Se ofrecen en este orden: BOB, USD."),
	).toBeVisible();
	await expect(page.getByRole("checkbox", { name: /^BOB/ })).toBeChecked();
});

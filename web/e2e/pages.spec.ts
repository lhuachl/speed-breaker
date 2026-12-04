import {
	type APIRequestContext,
	expect,
	type Page,
	test,
} from "@playwright/test";
import { registerViaUi, uniqueEmail } from "./helpers";

/**
 * Páginas: editor de bloques con atajos, menciones y backlinks, conflicto de
 * versión, búsqueda sin tildes y lectura para el rol lector. Los datos se
 * preparan por la API a través del BFF (mismo origen, cookies de la sesión).
 */

const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://localhost:58026";

function wsOf(workspaceUrl: string): string {
	const match = /\/w\/([0-9a-f-]{36})/.exec(workspaceUrl);
	if (!match?.[1]) throw new Error(`workspace sin id: ${workspaceUrl}`);
	return match[1];
}

/** Escrituras por el BFF: exige el mismo origen (CSRF). */
async function api<T>(
	page: Page,
	method: "GET" | "POST" | "PATCH",
	path: string,
	data?: unknown,
): Promise<T> {
	const origin = new URL(page.url()).origin;
	const response = await page.request.fetch(`/bff/v1${path}`, {
		method,
		headers: { origin },
		...(data !== undefined ? { data } : {}),
	});
	expect(response.ok(), `${method} ${path} → ${response.status()}`).toBe(true);
	return (await response.json()) as T;
}

interface PageView {
	id: string;
	title: string;
}
interface BlockView {
	id: string;
	version: number;
	content: { text?: string };
	children: BlockView[];
}

async function createPageWithBlocks(
	page: Page,
	ws: string,
	title: string,
	blocks: { type: string; content: Record<string, unknown> }[],
): Promise<PageView> {
	const created = await api<PageView>(page, "POST", `/workspaces/${ws}/pages`, {
		title,
	});
	if (blocks.length > 0) {
		await api(page, "PATCH", `/workspaces/${ws}/pages/${created.id}/blocks`, {
			operations: blocks.map((b) => ({ op: "insert", ...b })),
		});
	}
	return created;
}

async function waitSaved(page: Page) {
	await expect(page.locator("[data-save-state]")).toHaveAttribute(
		"data-save-state",
		"saved",
		{ timeout: 10_000 },
	);
}

test("create a page and write paragraph, heading and checklist with shortcuts", async ({
	page,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	await page.goto(`${workspaceUrl}/paginas`);

	await expect(
		page.getByRole("heading", { name: "Tu primera página" }),
	).toBeVisible();
	await page.getByRole("button", { name: "Crear página en blanco" }).click();
	await page.waitForURL(/\/paginas\/[0-9a-f-]{36}$/);

	const title = page.getByRole("textbox", { name: "Título de la página" });
	await title.fill("Plan de lanzamiento");
	await title.press("Enter");

	await page.keyboard.type("Primer párrafo del plan");
	await page.keyboard.press("Enter");
	await page.keyboard.type("# Objetivos");
	await page.keyboard.press("Enter");
	await page.keyboard.type("[] Revisar contrato");
	await waitSaved(page);

	await page.reload();
	await expect(
		page.getByRole("textbox", { name: "Título de la página" }),
	).toHaveValue("Plan de lanzamiento");
	await expect(
		page.getByRole("textbox", { name: "Párrafo" }).first(),
	).toHaveValue("Primer párrafo del plan");
	await expect(page.getByRole("textbox", { name: "Encabezado 1" })).toHaveValue(
		"Objetivos",
	);
	await expect(
		page.getByRole("textbox", { name: "Elemento de checklist" }),
	).toHaveValue("Revisar contrato");
	await expect(
		page.getByRole("checkbox", {
			name: "Marcar «Revisar contrato» como hecha",
		}),
	).not.toBeChecked();
});

test("mention a project and see the backlink on the project side", async ({
	page,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	const ws = wsOf(workspaceUrl);
	const project = await api<{ id: string }>(
		page,
		"POST",
		`/workspaces/${ws}/projects`,
		{
			name: "Panadería Mención",
		},
	);
	const created = await createPageWithBlocks(
		page,
		ws,
		"Notas de la reunión",
		[],
	);

	await page.goto(`${workspaceUrl}/paginas/${created.id}`);
	await page
		.getByRole("textbox", { name: "Primer bloque de la página" })
		.click();
	await page.keyboard.type("@panad");
	await page.getByRole("option", { name: /Panadería Mención/ }).click();

	const chip = page.locator('a[data-mention="project"]');
	await expect(chip).toContainText("Panadería Mención");
	await expect(chip).toHaveAttribute(
		"href",
		`/w/${ws}/proyectos/${project.id}`,
	);
	await waitSaved(page);
	await expect(
		page
			.getByRole("complementary", { name: "Enlaces de la página" })
			.locator('a[data-mention="project"]'),
	).toBeVisible();

	const backlinks = await api<{
		data: { source: { id: string }; origin: string }[];
	}>(page, "GET", `/workspaces/${ws}/backlinks?type=project&id=${project.id}`);
	expect(backlinks.data).toEqual([
		expect.objectContaining({
			source: expect.objectContaining({ id: created.id }),
			origin: "mention",
		}),
	]);
});

test("a stale version shows the conflict and keeps the unsaved text", async ({
	page,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	const ws = wsOf(workspaceUrl);
	const created = await createPageWithBlocks(page, ws, "Página compartida", [
		{ type: "paragraph", content: { text: "Texto original" } },
	]);

	await page.goto(`${workspaceUrl}/paginas/${created.id}`);
	const block = page.getByRole("textbox", { name: "Párrafo" });
	await expect(block).toHaveValue("Texto original");

	// Otra pestaña cambia el mismo bloque: su versión sube.
	const tree = await api<{ blocks: BlockView[] }>(
		page,
		"GET",
		`/workspaces/${ws}/pages/${created.id}/blocks`,
	);
	const first = tree.blocks[0];
	if (!first) throw new Error("sin bloques");
	await api(page, "PATCH", `/workspaces/${ws}/pages/${created.id}/blocks`, {
		operations: [
			{
				op: "update",
				id: first.id,
				version: first.version,
				content: { text: "Cambio desde otra pestaña" },
			},
		],
	});

	await block.click();
	await block.press("End");
	await page.keyboard.type(" con mi añadido");

	const notice = page
		.getByRole("alert")
		.filter({ hasText: "cambió en otra parte" });
	await expect(notice).toBeVisible({ timeout: 10_000 });
	await expect(notice).toContainText("Texto original con mi añadido");
	await expect(page.locator("[data-save-state]")).toHaveAttribute(
		"data-save-state",
		"conflict",
	);
	await expect(page.getByRole("textbox", { name: "Párrafo" })).toHaveValue(
		"Cambio desde otra pestaña",
	);

	// Recuperar el texto: vuelve como bloque nuevo al final y se guarda.
	await notice
		.getByRole("button", { name: "Añadir mi texto al final" })
		.click();
	await expect(
		page.getByRole("textbox", { name: "Párrafo" }).nth(1),
	).toHaveValue("Texto original con mi añadido");
	await waitSaved(page);
});

test("a change made elsewhere to another block is adopted, never overwritten", async ({
	page,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	const ws = wsOf(workspaceUrl);
	const created = await createPageWithBlocks(page, ws, "Dos bloques", [
		{ type: "paragraph", content: { text: "Bloque A" } },
		{ type: "paragraph", content: { text: "Bloque B" } },
	]);
	await page.goto(`${workspaceUrl}/paginas/${created.id}`);
	const blocks = page.getByRole("textbox", { name: "Párrafo" });
	await expect(blocks.nth(1)).toHaveValue("Bloque B");

	const tree = await api<{ blocks: BlockView[] }>(
		page,
		"GET",
		`/workspaces/${ws}/pages/${created.id}/blocks`,
	);
	const second = tree.blocks[1];
	if (!second) throw new Error("sin bloques");
	await api(page, "PATCH", `/workspaces/${ws}/pages/${created.id}/blocks`, {
		operations: [
			{
				op: "update",
				id: second.id,
				version: second.version,
				content: { text: "B cambiado en otra pestaña" },
			},
		],
	});

	// Editar A guarda bien y la respuesta delata el cambio en B: se adopta.
	await blocks.first().click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type(" editado");
	await expect(blocks.nth(1)).toHaveValue("B cambiado en otra pestaña", {
		timeout: 10_000,
	});
	await expect(blocks.first()).toHaveValue("Bloque A editado");
	await waitSaved(page);

	const saved = await api<{ blocks: BlockView[] }>(
		page,
		"GET",
		`/workspaces/${ws}/pages/${created.id}/blocks`,
	);
	expect(saved.blocks.map((b) => b.content.text)).toEqual([
		"Bloque A editado",
		"B cambiado en otra pestaña",
	]);
});

test("search ignores accents: «credito» finds «Crédito»", async ({ page }) => {
	const { workspaceUrl } = await registerViaUi(page);
	const ws = wsOf(workspaceUrl);
	const created = await createPageWithBlocks(page, ws, "Finanzas del hogar", [
		{
			type: "paragraph",
			content: { text: "Cuota del Crédito hipotecario en marzo" },
		},
	]);

	await page.goto(`${workspaceUrl}/buscar?q=credito`);
	const result = page.getByRole("link", { name: "Finanzas del hogar" });
	await expect(result).toBeVisible();
	await expect(result).toHaveAttribute(
		"href",
		`/w/${ws}/paginas/${created.id}`,
	);
	await expect(page.locator("mark", { hasText: "Crédito" })).toBeVisible();

	// Teclado: ↓ desde el campo enfoca el primer resultado.
	await page
		.getByRole("searchbox", { name: "Buscar en las páginas" })
		.press("ArrowDown");
	await expect(result).toBeFocused();
});

async function invitationToken(
	request: APIRequestContext,
	email: string,
): Promise<string> {
	let token: string | undefined;
	await expect
		.poll(
			async () => {
				const search = await request.get(
					`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
				);
				const body = (await search.json()) as { messages?: { ID: string }[] };
				const id = body.messages?.[0]?.ID;
				if (!id) return false;
				const message = await request.get(`${MAILPIT}/api/v1/message/${id}`);
				const text = ((await message.json()) as { Text?: string }).Text ?? "";
				token = /token=([A-Za-z0-9_\-.%]+)/.exec(text)?.[1];
				return Boolean(token);
			},
			{ timeout: 15_000 },
		)
		.toBe(true);
	return decodeURIComponent(token ?? "");
}

test("a viewer reads the page but cannot edit it", async ({
	page,
	browser,
	request,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	const ws = wsOf(workspaceUrl);
	const created = await createPageWithBlocks(page, ws, "Brief del cliente", [
		{ type: "heading_1", content: { text: "Alcance" } },
		{ type: "paragraph", content: { text: "Tres pantallas y un informe." } },
		{ type: "checklist", content: { text: "Firmar contrato", checked: true } },
	]);
	const viewerEmail = uniqueEmail("lector");
	await api(page, "POST", `/workspaces/${ws}/invitations`, {
		email: viewerEmail,
		role: "viewer",
	});
	const token = await invitationToken(request, viewerEmail);

	const context = await browser.newContext();
	const viewer = await context.newPage();
	await registerViaUi(viewer, { email: viewerEmail, name: "Persona Lectora" });
	await api(viewer, "POST", "/invitations/accept", { token });

	await viewer.goto(`${workspaceUrl}/paginas/${created.id}`);
	await expect(
		viewer.getByRole("heading", { name: "Brief del cliente" }),
	).toBeVisible();
	await expect(viewer.getByRole("heading", { name: "Alcance" })).toBeVisible();
	await expect(viewer.getByText("Tres pantallas y un informe.")).toBeVisible();
	await expect(viewer.getByRole("img", { name: "Hecho" })).toBeVisible();
	await expect(viewer.getByText("Solo lectura")).toBeVisible();
	await expect(viewer.getByRole("main").getByRole("textbox")).toHaveCount(0);
	await expect(
		viewer.getByRole("button", { name: "Acciones de la página" }),
	).toHaveCount(0);
	await context.close();
});

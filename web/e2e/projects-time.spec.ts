import { type Browser, expect, type Page, test } from "@playwright/test";
import { registerViaUi, uniqueEmail } from "./helpers";

/** Mailpit del stack (compose de e2e: 58026; local: 8025). */
const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://localhost:58026";

/** Llamada a la API por el BFF con la sesión de la página (mismo origen, pasa el CSRF). */
async function api<T>(
	page: Page,
	method: "GET" | "POST",
	path: string,
	data?: unknown,
	headers: Record<string, string> = {},
): Promise<T> {
	const origin = new URL(page.url()).origin;
	const response = await page.request.fetch(`/bff/v1${path}`, {
		method,
		headers: { origin, ...headers },
		...(data ? { data } : {}),
	});
	expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true);
	return response.status() === 204
		? (undefined as T)
		: ((await response.json()) as T);
}

function workspaceId(page: Page): string {
	const match = /\/w\/([0-9a-f-]{36})\//.exec(page.url());
	if (!match?.[1]) throw new Error(`sin workspace en ${page.url()}`);
	return match[1];
}

async function createProject(
	page: Page,
	ws: string,
	name: string,
): Promise<string> {
	const project = await api<{ id: string }>(
		page,
		"POST",
		`/workspaces/${ws}/projects`,
		{
			name,
			color: "#00c2ff",
			hourly_rate: { amount: "40.00", currency: "USD" },
		},
	);
	return project.id;
}

test("create a project, open it, add a task and a subtask and mark it done", async ({
	page,
}) => {
	const { workspaceUrl } = await registerViaUi(page);
	await page.goto(`${workspaceUrl}/proyectos`);
	await expect(
		page.getByRole("heading", { name: "Aún no hay proyectos" }),
	).toBeVisible();

	const name = `Editorial E2E ${Date.now().toString(36)}`;
	await page.getByRole("button", { name: "Crear el primer proyecto" }).click();
	const form = page.getByRole("form", { name: "Nuevo proyecto" });
	await form.getByLabel("Nombre del proyecto").fill(name);
	await form.getByLabel("Tarifa por hora").fill("35,50");
	await form.getByRole("combobox", { name: "Divisa" }).click();
	await page.getByRole("option", { name: /^USD/ }).click();
	await form.getByRole("button", { name: "Crear proyecto" }).click();

	// Al crear, abre su afiche.
	await page.waitForURL(/\/proyectos\/[0-9a-f-]{36}$/);
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	await expect(page.getByText("35,50 USD/h")).toBeVisible();
	await expect(
		page.getByText("Este proyecto aún no tiene tareas."),
	).toBeVisible();

	await page
		.getByLabel("Nueva tarea", { exact: true })
		.fill("Diseñar la portada");
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("button", { name: "Diseñar la portada", exact: true }),
	).toBeVisible();

	await page
		.getByRole("button", { name: "Más acciones de «Diseñar la portada»" })
		.click();
	await page.getByRole("menuitem", { name: "Añadir subtarea" }).click();
	await page
		.getByLabel("Nueva subtarea de «Diseñar la portada»")
		.fill("Elegir tipografía");
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("button", { name: "Elegir tipografía", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", {
			name: "Ocultar 1 subtareas de «Diseñar la portada»",
		}),
	).toBeVisible();

	await page
		.getByRole("checkbox", { name: "Marcar «Elegir tipografía» como hecha" })
		// El nombre accesible cambia al marcarla: click y no check().
		.click({ force: true });
	await expect(
		page.getByRole("checkbox", {
			name: "Marcar «Elegir tipografía» como pendiente",
		}),
	).toBeChecked();
	await expect(page.getByText("1 de 2 hechas")).toBeVisible();

	// La lista de proyectos lo muestra con su estado.
	await page
		.getByRole("link", { name: "Proyectos", exact: true })
		.first()
		.click();
	await expect(
		page.locator("#contenido").getByRole("link", { name }),
	).toBeVisible();
});

test("a manual time entry appears in Tiempo and in the summary", async ({
	page,
}) => {
	await registerViaUi(page);
	const ws = workspaceId(page);
	const name = `Colegio E2E ${Date.now().toString(36)}`;
	await createProject(page, ws, name);

	await page.goto(`/w/${ws}/tiempo`);
	await expect(page.getByText("Sin entradas esta semana.")).toBeVisible();
	await page.getByRole("button", { name: "Añadir entrada" }).click();
	const form = page.getByRole("form", { name: "Nueva entrada" });
	await form.getByLabel("Inicio").fill("09:00");
	await form.getByLabel("Fin").fill("10:30");
	await form.getByRole("combobox", { name: "Proyecto" }).click();
	await page.getByRole("option", { name }).click();
	await form.getByRole("switch", { name: "Facturable" }).click();
	await form.getByLabel("Nota").fill("Reunión de avance");
	await expect(form.getByText("1 h 30 min.")).toBeVisible();
	await form.getByRole("button", { name: "Añadir entrada" }).click();

	const entries = page.getByRole("region", { name: "Tus entradas" });
	await expect(entries.getByText("09:00–10:30")).toBeVisible();
	await expect(entries.getByText("Reunión de avance")).toBeVisible();
	await expect(page.getByTestId("range-hours")).toHaveText("1:30");

	const summary = page.getByRole("region", { name: "La semana" });
	await expect(summary.getByRole("cell", { name, exact: true })).toBeVisible();
	await expect(summary.getByRole("row", { name: /^Total/ })).toContainText(
		"1 h 30 min",
	);

	// Validación del intervalo: el fin no puede ser igual al inicio.
	await page.getByRole("button", { name: "Añadir entrada" }).click();
	const again = page.getByRole("form", { name: "Nueva entrada" });
	await again.getByLabel("Inicio").fill("11:00");
	await again.getByLabel("Fin").fill("11:00");
	await again.getByRole("button", { name: "Añadir entrada" }).click();
	await expect(
		again.getByText("El fin debe ser distinto del inicio."),
	).toBeVisible();
});

test("linking a transaction changes the project's economics", async ({
	page,
}) => {
	await registerViaUi(page);
	const ws = workspaceId(page);
	const name = `Ferretería E2E ${Date.now().toString(36)}`;
	const projectId = await createProject(page, ws, name);

	// Una hora registrada y un ingreso de 500 USD sin vincular.
	const start = new Date(Date.now() - 3 * 3600_000);
	await api(page, "POST", `/workspaces/${ws}/time/entries`, {
		project_id: projectId,
		started_at: start.toISOString(),
		stopped_at: new Date(start.getTime() + 3600_000).toISOString(),
		billable: true,
	});
	const account = await api<{ id: string }>(
		page,
		"POST",
		`/workspaces/${ws}/finance/accounts`,
		{
			name: "Banco E2E",
			currency: "USD",
			kind: "bank",
		},
	);
	const description = `Anticipo E2E ${Date.now().toString(36)}`;
	await api(
		page,
		"POST",
		`/workspaces/${ws}/finance/transactions`,
		{ kind: "income", account_id: account.id, amount: "500.00", description },
		{ "idempotency-key": crypto.randomUUID() },
	);

	await page.goto(`/w/${ws}/proyectos/${projectId}?tab=rentabilidad`);
	await expect(
		page.getByText("Sin ingresos ni gastos vinculados en este periodo."),
	).toBeVisible();

	await page
		.getByRole("button", { name: "Ir a Transacciones vinculadas" })
		.click();
	await page.getByRole("button", { name: "Vincular transacción" }).click();
	const dialog = page.getByRole("dialog", { name: "Vincular una transacción" });
	await dialog.getByLabel("Buscar").fill(description.slice(0, 12));
	await dialog
		.getByRole("button", { name: `Vincular «${description}»` })
		.click();
	await expect(dialog).toBeHidden();
	await expect(
		page.getByRole("cell", { name: description, exact: true }),
	).toBeVisible();
	await expect(page.getByText("+500,00 USD")).toBeVisible();

	await page.getByRole("tab", { name: "Rentabilidad" }).click();
	await expect(page.getByTestId("net-per-hour-USD")).toHaveText("500,00");
	await expect(page.getByRole("button", { name: "+500,00 USD" })).toBeVisible();
	await expect(
		page.getByText("40,00 USD", { exact: false }).first(),
	).toBeVisible();

	// Vincularla otra vez: 409 traducido.
	await page.getByRole("tab", { name: "Transacciones" }).click();
	await page.getByRole("button", { name: "Vincular transacción" }).click();
	await expect(
		page.getByRole("button", { name: `«${description}» ya está vinculada` }),
	).toBeDisabled();
});

async function invitationToken(page: Page, email: string): Promise<string> {
	let token: string | null = null;
	await expect
		.poll(
			async () => {
				const search = await page.request.get(
					`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
				);
				const found = (await search.json()) as { messages: { ID: string }[] };
				const id = found.messages[0]?.ID;
				if (!id) return null;
				const message = await page.request.get(
					`${MAILPIT}/api/v1/message/${id}`,
				);
				const body = (await message.json()) as { Text: string };
				token = /token=([A-Za-z0-9_-]+)/.exec(body.Text)?.[1] ?? null;
				return token;
			},
			{ timeout: 15_000 },
		)
		.not.toBeNull();
	return token as unknown as string;
}

async function viewerPage(browser: Browser) {
	const context = await browser.newContext();
	return { context, page: await context.newPage() };
}

test("a viewer sees projects and time but cannot change them", async ({
	page,
	browser,
}) => {
	await registerViaUi(page);
	const shared = await api<{ id: string }>(page, "POST", "/workspaces", {
		name: `Estudio E2E ${Date.now().toString(36)}`,
	});
	const name = `Panadería E2E ${Date.now().toString(36)}`;
	const projectId = await createProject(page, shared.id, name);
	await api(
		page,
		"POST",
		`/workspaces/${shared.id}/projects/${projectId}/tasks`,
		{
			title: "Revisar textos legales",
		},
	);
	const viewerEmail = uniqueEmail("viewer");
	await api(page, "POST", `/workspaces/${shared.id}/invitations`, {
		email: viewerEmail,
		role: "viewer",
	});
	const token = await invitationToken(page, viewerEmail);

	const viewer = await viewerPage(browser);
	await registerViaUi(viewer.page, {
		email: viewerEmail,
		name: "Lectora de Prueba",
	});
	await viewer.page.goto(`/invitacion?token=${token}`);
	await viewer.page.getByRole("button", { name: "Aceptar invitación" }).click();
	await viewer.page.waitForURL(new RegExp(`/w/${shared.id}/`));

	await viewer.page.goto(`/w/${shared.id}/proyectos`);
	await expect(
		viewer.page.locator("#contenido").getByRole("link", { name }),
	).toBeVisible();
	await expect(
		viewer.page.getByText(/Tu rol en este workspace es de lectura/),
	).toBeVisible();
	await expect(
		viewer.page.getByRole("button", { name: "Crear proyecto" }),
	).toHaveCount(0);

	await viewer.page.locator("#contenido").getByRole("link", { name }).click();
	await expect(
		viewer.page.getByRole("heading", { level: 1, name }),
	).toBeVisible();
	await expect(viewer.page.getByRole("button", { name: "Editar" })).toHaveCount(
		0,
	);
	await expect(
		viewer.page.getByRole("checkbox", {
			name: "Marcar «Revisar textos legales» como hecha",
		}),
	).toBeDisabled();
	await expect(
		viewer.page.getByLabel("Nueva tarea", { exact: true }),
	).toHaveCount(0);

	await viewer.page.getByRole("tab", { name: "Transacciones" }).click();
	await expect(
		viewer.page.getByRole("button", { name: "Vincular transacción" }),
	).toHaveCount(0);

	await viewer.page.goto(`/w/${shared.id}/tiempo`);
	await expect(
		viewer.page.getByText(/no iniciar el temporizador ni registrar tiempo/),
	).toBeVisible();
	await expect(
		viewer.page.getByRole("button", { name: "Añadir entrada" }),
	).toHaveCount(0);
	await viewer.context.close();
});

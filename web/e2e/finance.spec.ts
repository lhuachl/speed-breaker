import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { registerViaUi, uniqueEmail } from "./helpers";

/**
 * Finanzas contra la API real: cuentas, ingresos, gastos, transferencias,
 * cambios de divisa, reversos, doble envío, presupuestos y el rol lector.
 * Los datos de partida se crean por el BFF (mismo origen, misma sesión) y lo
 * que se prueba se hace por la UI.
 */

const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://localhost:58026";

function workspaceOf(page: Page): string {
	const match = /\/w\/([0-9a-f-]{36})\//.exec(page.url());
	if (!match?.[1]) throw new Error(`Sin workspace en ${page.url()}`);
	return match[1];
}

/** Llamada al BFF con la sesión de la página (cabecera Origin para el CSRF). */
async function bff<T = { id: string }>(
	page: Page,
	method: "GET" | "POST",
	path: string,
	body?: unknown,
	options: { money?: boolean; ok?: boolean } = {},
): Promise<{ status: number; data: T }> {
	const origin = new URL(page.url()).origin;
	const response = await page.request.fetch(`${origin}/bff/v1${path}`, {
		method,
		headers: {
			origin,
			...(options.money ? { "idempotency-key": randomUUID() } : {}),
		},
		...(body !== undefined ? { data: body } : {}),
	});
	const text = await response.text();
	if (options.ok !== false && !response.ok()) {
		throw new Error(`${method} ${path} → ${response.status()}: ${text}`);
	}
	return {
		status: response.status(),
		data: (text ? JSON.parse(text) : null) as T,
	};
}

async function createAccount(
	page: Page,
	ws: string,
	name: string,
	currency: string,
	opening?: string,
): Promise<string> {
	const { data } = await bff(
		page,
		"POST",
		`/workspaces/${ws}/finance/accounts`,
		{
			name,
			kind: "bank",
			currency,
			...(opening ? { opening_balance: opening } : {}),
		},
		{ money: true },
	);
	return data.id;
}

async function pick(page: Page, combobox: string, option: RegExp) {
	await page.getByRole("combobox", { name: combobox }).click();
	await page.getByRole("option", { name: option }).click();
}

async function balanceOf(page: Page, ws: string, account: string) {
	await page.goto(`/w/${ws}/finanzas/cuentas`);
	return page.getByRole("link", { name: new RegExp(`^${account}`) });
}

test("first account, income, expense and transfer leave the right balances", async ({
	page,
}) => {
	await registerViaUi(page);
	const ws = workspaceOf(page);

	await page.goto(`/w/${ws}/finanzas`);
	await expect(
		page.getByRole("heading", { name: "Finanzas", level: 1 }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Crea tu primera cuenta" }),
	).toBeVisible();
	await page.getByLabel("Nombre de la cuenta").fill("Banco E2E");
	await pick(page, "Divisa", /^USD/);
	await page.getByLabel("Saldo inicial (opcional)").fill("1000");
	await page.getByRole("button", { name: "Crear cuenta" }).click();
	await expect(page.getByTestId("net-worth")).toContainText("1.000,00");

	await createAccount(page, ws, "Caja E2E", "USD");

	await page.goto(`/w/${ws}/finanzas/nuevo?tipo=ingreso`);
	await pick(page, "Cuenta que recibe", /^Banco E2E/);
	await page.getByLabel("Importe", { exact: true }).fill("250,50");
	await page.getByLabel("Descripción").fill("Honorarios E2E");
	await page.getByRole("button", { name: "Registrar ingreso" }).click();
	await expect(page.getByTestId("movement-done")).toContainText("+250,50");

	await page.getByRole("tab", { name: "Gasto" }).click();
	await pick(page, "Cuenta que paga", /^Banco E2E/);
	await page.getByLabel("Importe", { exact: true }).fill("100");
	await page.getByRole("button", { name: "Registrar gasto" }).click();
	await expect(page.getByTestId("movement-done")).toContainText("−100,00");

	await page.getByRole("tab", { name: "Transferencia" }).click();
	await pick(page, "Desde la cuenta", /^Banco E2E/);
	await pick(page, "Hacia la cuenta", /^Caja E2E/);
	await page.getByLabel("Importe", { exact: true }).fill("50");
	await page.getByRole("button", { name: "Registrar transferencia" }).click();
	await expect(page.getByTestId("movement-done")).toContainText(
		"Transferencia registrada",
	);

	// 1000 + 250,50 − 100 − 50 y 50: la transferencia no es ingreso ni gasto.
	await expect(await balanceOf(page, ws, "Banco E2E")).toContainText(
		"1.100,50 USD",
	);
	await expect(await balanceOf(page, ws, "Caja E2E")).toContainText(
		"50,00 USD",
	);
	await page.goto(`/w/${ws}/finanzas`);
	await expect(page.getByTestId("net-worth")).toContainText("1.150,50");
});

test("exchange USD to BOB with a rate: preview and booked amount", async ({
	page,
}) => {
	await registerViaUi(page);
	const ws = workspaceOf(page);
	await createAccount(page, ws, "Dólares E2E", "USD", "200.00");
	await createAccount(page, ws, "Bolivianos E2E", "BOB");

	await page.goto(`/w/${ws}/finanzas/nuevo?tipo=cambio`);
	await expect(
		page.getByRole("tab", { name: "Cambio de divisa" }),
	).toHaveAttribute("aria-selected", "true");
	await pick(page, "Desde la cuenta", /^Dólares E2E/);
	await pick(page, "Hacia la cuenta", /^Bolivianos E2E/);
	await page.getByLabel("Importe que sale").fill("100");
	await page.getByLabel(/Tipo: 1 USD/).fill("6,96");
	await expect(page.getByTestId("exchange-preview")).toContainText(
		"696,00 BOB",
	);
	await page.getByRole("button", { name: "Registrar cambio" }).click();
	const done = page.getByTestId("movement-done");
	await expect(done).toContainText("100,00 USD");
	await expect(done).toContainText("696,00 BOB");

	await expect(await balanceOf(page, ws, "Dólares E2E")).toContainText(
		"100,00 USD",
	);
	await expect(await balanceOf(page, ws, "Bolivianos E2E")).toContainText(
		"696,00 BOB",
	);

	// Sin tipo registrado BOB → USD, el patrimonio en USD dice qué falta.
	await page.goto(`/w/${ws}/finanzas`);
	await pick(page, "Convertir el patrimonio a", /^USD/);
	await expect(page.getByTestId("missing-rates")).toContainText("BOB → USD");
	await expect(
		page.getByRole("link", { name: "Registrar BOB → USD" }),
	).toBeVisible();
});

test("reversing an expense strikes it, restores the balance and only works once", async ({
	page,
}) => {
	await registerViaUi(page);
	const ws = workspaceOf(page);
	const account = await createAccount(
		page,
		ws,
		"Banco reverso",
		"USD",
		"500.00",
	);
	const { data: expense } = await bff(
		page,
		"POST",
		`/workspaces/${ws}/finance/transactions`,
		{
			kind: "expense",
			account_id: account,
			amount: "120.00",
			description: "Gasto a revertir",
		},
		{ money: true },
	);
	await expect(await balanceOf(page, ws, "Banco reverso")).toContainText(
		"380,00 USD",
	);

	await page.goto(`/w/${ws}/finanzas/movimientos`);
	await page
		.getByRole("button", { name: "Gasto a revertir", exact: true })
		.click();
	const sheet = page.getByRole("dialog");
	await expect(sheet.getByTestId("tx-amount")).toContainText("−120,00");
	await sheet.getByRole("button", { name: "Revertir" }).click();
	const confirm = page.getByRole("alertdialog");
	await expect(confirm).toContainText("Solo se revierte una vez");
	await confirm.getByRole("button", { name: "Revertir transacción" }).click();
	await expect(confirm).toBeHidden();

	await expect(sheet.getByText("Revertida: ya no cuenta")).toBeVisible();
	await expect(sheet.getByRole("button", { name: "Revertir" })).toHaveCount(0);
	await page.keyboard.press("Escape");

	const original = page
		.getByTestId("ledger-row")
		.filter({ hasText: "Gasto a revertir" })
		.filter({ hasText: "Ver su reverso" });
	await expect(original).toHaveAttribute("data-status", "reversed");
	await expect(
		original.getByRole("button", { name: /Gasto a revertir/ }),
	).toHaveClass(/line-through/);
	await original.getByRole("button", { name: "Ver su reverso" }).click();
	await expect(page.getByRole("dialog")).toContainText(
		"Este reverso anula otra transacción",
	);
	await page.keyboard.press("Escape");

	// La segunda reversión la rechaza la API (409) y la UI ya no la ofrece.
	const again = await bff(
		page,
		"POST",
		`/workspaces/${ws}/finance/transactions/${expense.id}/reverse`,
		{},
		{ money: true, ok: false },
	);
	expect(again.status).toBe(409);

	await expect(await balanceOf(page, ws, "Banco reverso")).toContainText(
		"500,00 USD",
	);
});

test("a double click on submit records one transaction", async ({ page }) => {
	await registerViaUi(page);
	const ws = workspaceOf(page);
	await createAccount(page, ws, "Banco doble", "USD", "100.00");

	await page.goto(`/w/${ws}/finanzas/nuevo?tipo=gasto`);
	await pick(page, "Cuenta que paga", /^Banco doble/);
	await page.getByLabel("Importe", { exact: true }).fill("10");
	await page.getByLabel("Descripción").fill("Café doble clic");
	await page.getByRole("button", { name: "Registrar gasto" }).dblclick();
	await expect(page.getByTestId("movement-done")).toBeVisible();

	const { data } = await bff<{ data: unknown[] }>(
		page,
		"GET",
		`/workspaces/${ws}/finance/transactions?kind=expense&limit=10`,
	);
	expect(data.data).toHaveLength(1);
	await expect(await balanceOf(page, ws, "Banco doble")).toContainText(
		"90,00 USD",
	);
});

test("budget status shows what is spent and how much it went over", async ({
	page,
}) => {
	await registerViaUi(page);
	const ws = workspaceOf(page);
	const account = await createAccount(
		page,
		ws,
		"Banco presupuesto",
		"USD",
		"1000.00",
	);
	const { data: category } = await bff(
		page,
		"POST",
		`/workspaces/${ws}/finance/categories`,
		{
			name: "Software E2E",
			kind: "expense",
		},
	);
	await bff(page, "POST", `/workspaces/${ws}/finance/budgets`, {
		category_id: category.id,
		period: "monthly",
		currency: "USD",
		amount: "100.00",
	});
	await bff(
		page,
		"POST",
		`/workspaces/${ws}/finance/transactions`,
		{
			kind: "expense",
			account_id: account,
			amount: "130.00",
			category_id: category.id,
		},
		{ money: true },
	);

	await page.goto(`/w/${ws}/finanzas/presupuestos`);
	const row = page
		.getByTestId("budget-row")
		.filter({ hasText: "Software E2E" });
	await expect(row).toContainText("130,00 de 100,00 USD");
	await expect(row).toContainText("Excedido en 30,00");
	await expect(row.getByRole("meter")).toHaveAttribute("aria-valuenow", "130");

	await page.goto(`/w/${ws}/finanzas`);
	await expect(
		page.getByRole("region", { name: "Presupuestos" }),
	).toContainText("Excedido en 30,00");
});

async function invitationToken(email: string): Promise<string> {
	for (let attempt = 0; attempt < 20; attempt++) {
		const search = await fetch(
			`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
		);
		const found = (await search.json()) as { messages?: { ID: string }[] };
		const id = found.messages?.[0]?.ID;
		if (id) {
			const message = (await (
				await fetch(`${MAILPIT}/api/v1/message/${id}`)
			).json()) as {
				Text: string;
			};
			const token = /token=([A-Za-z0-9_-]+)/.exec(message.Text)?.[1];
			if (token) return token;
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	throw new Error(`Sin correo de invitación para ${email}`);
}

async function joinAsViewer(browser: Browser, ownerPage: Page, ws: string) {
	const email = uniqueEmail("viewer");
	await bff(ownerPage, "POST", `/workspaces/${ws}/invitations`, {
		email,
		role: "viewer",
	});
	const token = await invitationToken(email);
	const context = await browser.newContext();
	const page = await context.newPage();
	await registerViaUi(page, { email, name: "Lectora de Prueba" });
	await page.goto(`/invitacion?token=${token}`);
	await page.getByRole("button", { name: "Aceptar invitación" }).click();
	await page.waitForURL(new RegExp(`/w/${ws}/hoy$`));
	return { page, context };
}

test("a viewer sees the finances read-only", async ({ page, browser }) => {
	await registerViaUi(page);
	const { data: shared } = await bff(page, "POST", "/workspaces", {
		name: "Estudio E2E",
	});
	const ws = shared.id;
	const account = await createAccount(
		page,
		ws,
		"Banco compartido",
		"USD",
		"300.00",
	);
	await bff(
		page,
		"POST",
		`/workspaces/${ws}/finance/transactions`,
		{
			kind: "expense",
			account_id: account,
			amount: "20.00",
			description: "Gasto visible",
		},
		{ money: true },
	);

	const viewer = await joinAsViewer(browser, page, ws);
	const v = viewer.page;
	await v.goto(`/w/${ws}/finanzas`);
	await expect(v.getByTestId("net-worth")).toContainText("280,00");
	await expect(
		v.getByText("Tu rol en este workspace es de lectura"),
	).toBeVisible();
	await expect(v.getByRole("link", { name: "Nuevo movimiento" })).toHaveCount(
		0,
	);

	await v.goto(`/w/${ws}/finanzas/movimientos`);
	await v.getByRole("button", { name: "Gasto visible", exact: true }).click();
	const sheet = v.getByRole("dialog");
	await expect(sheet.getByTestId("tx-amount")).toContainText("−20,00");
	await expect(sheet.getByRole("button", { name: "Revertir" })).toHaveCount(0);
	await expect(
		sheet.getByRole("button", { name: "Guardar cambios" }),
	).toHaveCount(0);
	await v.keyboard.press("Escape");

	await v.goto(`/w/${ws}/finanzas/nuevo?tipo=gasto`);
	await expect(
		v.getByText("Tu rol en este workspace es de lectura"),
	).toBeVisible();
	await expect(v.getByRole("button", { name: "Registrar gasto" })).toHaveCount(
		0,
	);

	await v.goto(`/w/${ws}/finanzas/cuentas`);
	await expect(v.getByRole("button", { name: "Crear cuenta" })).toHaveCount(0);
	await viewer.context.close();
});

test("the ledger names the linked project and the overview charts the month", async ({
	page,
}) => {
	await registerViaUi(page);
	const ws = workspaceOf(page);
	const account = await createAccount(page, ws, "Banco enlace", "USD");
	const { data: project } = await bff(
		page,
		"POST",
		`/workspaces/${ws}/projects`,
		{ name: "Proyecto enlazado" },
	);
	const { data: income } = await bff(
		page,
		"POST",
		`/workspaces/${ws}/finance/transactions`,
		{
			kind: "income",
			account_id: account,
			amount: "75.00",
			description: "Cobro enlazado",
		},
		{ money: true },
	);
	await bff(
		page,
		"POST",
		`/workspaces/${ws}/projects/${project.id}/transactions`,
		{ transaction_id: income.id },
	);

	await page.goto(`/w/${ws}/finanzas/movimientos`);
	await expect(
		page.getByTestId("ledger-row").filter({ hasText: "Cobro enlazado" }),
	).toContainText("Proyecto enlazado");

	await page.goto(`/w/${ws}/finanzas`);
	const cashflow = page.getByRole("region", { name: "Flujo de caja" });
	await expect(
		cashflow.getByRole("list", { name: "Flujo de caja por mes en USD" }),
	).toBeVisible();
	await expect(cashflow.getByRole("listitem", { name: /75,00/ })).toHaveCount(
		1,
	);
});

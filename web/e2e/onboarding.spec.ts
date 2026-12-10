import { expect, test } from "@playwright/test";
import { loginViaUi, registerViaUi } from "./helpers";

test("a new user goes from the empty Hoy to measuring time through the guide", async ({
	page,
}) => {
	await registerViaUi(page, { name: "Nadia Nueva" });
	await page.getByRole("link", { name: "Abrir la guía de inicio" }).click();
	await expect(
		page.getByRole("heading", { name: "Primeros pasos", level: 1 }),
	).toBeVisible();
	await expect(page.getByTestId("onboarding-progress")).toHaveText("0/5");

	// 1. Zona: la del registro (America/La_Paz) es la correcta.
	await page.getByRole("button", { name: "Es la correcta" }).click();

	// 2. Divisas de trabajo.
	await page.getByRole("checkbox", { name: /USD/ }).check();
	await page.getByRole("button", { name: "Usar esta divisa" }).click();

	// 3. Primer proyecto: la divisa elegida ya viene puesta.
	const name = `Proyecto guía ${Date.now().toString(36)}`;
	await page.getByLabel("Nombre del proyecto").fill(name);
	await page.getByLabel("Tarifa por hora").fill("50");
	await expect(page.getByRole("combobox", { name: "Divisa" })).toHaveText(
		/USD/,
	);
	await page.getByRole("button", { name: "Crear proyecto" }).click();

	// 4. Primer temporizador: la franja de arriba se imprime con el proyecto.
	await page.getByRole("button", { name: `Iniciar en ${name}` }).click();
	const strip = page
		.getByRole("banner")
		.getByTestId("timer-strip")
		.filter({ visible: true });
	await expect(strip).toContainText(name);

	// 5. La cuenta es opcional.
	await page.getByRole("button", { name: "Ahora no" }).click();
	await expect(
		page.getByRole("heading", { name: "Ya estás midiendo" }),
	).toBeVisible();
	await expect(page.getByTestId("onboarding-progress")).toHaveText("5/5");

	await page.getByRole("button", { name: "Ir a Hoy" }).first().click();
	await page.waitForURL(/\/hoy$/);
	await expect(
		page.getByRole("heading", { name: `${name} rinde` }),
	).toBeVisible();
});

test("skipping the guide hides it from Hoy for that user", async ({
	page,
	browser,
}) => {
	const { email, workspaceUrl } = await registerViaUi(page);
	await page.goto(`${workspaceUrl}/bienvenida`);
	await page.getByRole("button", { name: "Saltar la guía" }).click();
	await page.waitForURL(/\/hoy$/);
	await expect(
		page.getByRole("heading", { name: "Tu primer proyecto" }),
	).toBeVisible();
	await expect(
		page.getByRole("link", { name: "Abrir la guía de inicio" }),
	).toHaveCount(0);

	// Va con la cuenta, no con el navegador.
	const context = await browser.newContext({
		locale: "es-ES",
		timezoneId: "America/La_Paz",
	});
	const other = await context.newPage();
	await loginViaUi(other, email);
	await expect(
		other.getByRole("heading", { name: "Tu primer proyecto" }),
	).toBeVisible();
	await expect(
		other.getByRole("link", { name: "Abrir la guía de inicio" }),
	).toHaveCount(0);
	await context.close();
});

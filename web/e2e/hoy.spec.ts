import { type Browser, expect, type Page, test } from "@playwright/test";
import { createFirstProject, loginViaUi, registerViaUi } from "./helpers";

test("first project, start the timer, stop it and see the time on Hoy", async ({
	page,
}) => {
	await registerViaUi(page);
	const name = `Proyecto E2E ${Date.now().toString(36)}`;

	await createFirstProject(page, name);

	// El proyecto aparece en el riel y Hoy deja el estado vacío.
	const rail = page.getByRole("complementary", {
		name: "Navegación principal",
	});
	await expect(rail.getByRole("link", { name })).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Tu primer proyecto" }),
	).toHaveCount(0);
	await expect(
		page.getByRole("heading", { name: `${name} rinde` }),
	).toBeVisible();

	// Arranca desde la franja: se imprime con el proyecto y el cronómetro.
	const header = page.getByRole("banner");
	await header
		.getByRole("button", { name: /Iniciar temporizador/ })
		.filter({ visible: true })
		.click();
	await page.getByRole("option", { name }).click();
	// La franja móvil también está en la cabecera, oculta en escritorio.
	const strip = header.getByTestId("timer-strip").filter({ visible: true });
	await expect(strip).toBeVisible();
	await expect(strip).toContainText(name);
	await expect(strip.locator("time")).toHaveText(/00:00:0[1-9]/, {
		timeout: 5_000,
	});

	// La paleta ve el mismo temporizador (una sola fuente de verdad).
	await page.keyboard.press("Control+k");
	await expect(
		page.getByRole("option", { name: "Detener temporizador" }),
	).toBeVisible();
	await page.keyboard.press("Escape");

	await strip.getByRole("button", { name: "Detener" }).click();
	await expect(
		header
			.getByRole("button", { name: /Iniciar temporizador/ })
			.filter({ visible: true }),
	).toBeVisible();

	// Las horas llegan al resumen de la semana con la tinta del proyecto.
	const week = page.getByRole("region", { name: "La semana" });
	await expect(week.getByText(name)).toBeVisible();
	await expect(week.getByText("Total de la semana")).toBeVisible();
});

test("navigating keeps the shell and the running timer", async ({ page }) => {
	await registerViaUi(page);
	await createFirstProject(page, "Proyecto persistente");
	const header = page.getByRole("banner");
	await header
		.getByRole("button", { name: /Iniciar temporizador/ })
		.filter({ visible: true })
		.click();
	await page.getByRole("option", { name: "Proyecto persistente" }).click();
	const strip = header.getByTestId("timer-strip").filter({ visible: true });
	await expect(strip).toBeVisible();

	await page.getByRole("link", { name: "Finanzas" }).click();
	await expect(
		page.getByRole("heading", { name: "Finanzas", level: 1 }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Finanzas" })).toHaveAttribute(
		"aria-current",
		"page",
	);
	await expect(strip).toContainText("Proyecto persistente");

	await strip.getByRole("button", { name: "Detener" }).click();
	await expect(
		header
			.getByRole("button", { name: /Iniciar temporizador/ })
			.filter({ visible: true }),
	).toBeVisible();
});

/** Otro navegador: sin cookies ni `localStorage` del primero. */
async function otherBrowser(browser: Browser): Promise<Page> {
	const context = await browser.newContext({
		locale: "es-ES",
		timezoneId: "America/La_Paz",
		viewport: { width: 1440, height: 900 },
	});
	return context.newPage();
}

test("the daily capacity follows the account to another browser", async ({
	page,
	browser,
}) => {
	const { email } = await registerViaUi(page);
	await createFirstProject(page, "Proyecto capacidad");
	await expect(page.getByText(/de 8 h de capacidad/)).toBeVisible();

	await page
		.getByRole("button", { name: "Cambiar la capacidad del día" })
		.click();
	const saved = page.waitForResponse(
		(response) =>
			response.url().includes("/me/preferences") &&
			response.request().method() === "PUT",
	);
	await page.getByRole("slider", { name: "Capacidad del día" }).fill("6");
	expect((await saved).ok()).toBe(true);
	await expect(page.getByText(/de 6 h de capacidad/)).toBeVisible();

	const second = await otherBrowser(browser);
	await loginViaUi(second, email);
	await expect(second.getByText(/de 6 h de capacidad/)).toBeVisible();
	await second.context().close();
});

test("a capacity kept by the browser is uploaded once and removed", async ({
	page,
}) => {
	await registerViaUi(page);
	await createFirstProject(page, "Proyecto anterior");
	await expect(page.getByText(/de 8 h de capacidad/)).toBeVisible();
	const key = await page.evaluate(async () => {
		const me = (await (await fetch("/bff/v1/users/me")).json()) as {
			id: string;
		};
		window.localStorage.setItem(`sb.capacity.${me.id}`, "5");
		return `sb.capacity.${me.id}`;
	});

	await page.reload();
	await expect(page.getByText(/de 5 h de capacidad/)).toBeVisible();
	expect(
		await page.evaluate((name) => window.localStorage.getItem(name), key),
	).toBeNull();
});

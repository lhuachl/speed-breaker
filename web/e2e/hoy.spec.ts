import { expect, test } from "@playwright/test";
import { createFirstProject, registerViaUi } from "./helpers";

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

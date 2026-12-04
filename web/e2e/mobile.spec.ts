import { expect, test } from "@playwright/test";
import { createFirstProject, registerViaUi } from "./helpers";

test("on a phone the rail opens as a sheet and the timer stays at hand", async ({
	page,
}) => {
	await registerViaUi(page);
	await createFirstProject(page, "Proyecto móvil");

	// La franja del temporizador vive en la barra inferior fija.
	const bottom = page.locator(".fixed.bottom-0");
	await bottom.getByRole("button", { name: /Iniciar temporizador/ }).click();
	await page.getByRole("option", { name: "Proyecto móvil" }).click();
	await expect(bottom.getByTestId("timer-strip")).toContainText(
		"Proyecto móvil",
	);

	await page.getByRole("button", { name: "Abrir el menú" }).click();
	const sheet = page.getByRole("dialog", { name: "Menú" });
	await sheet.getByRole("link", { name: "Páginas" }).click();
	await expect(
		page.getByRole("heading", { name: "Páginas", level: 1 }),
	).toBeVisible();
	await expect(sheet).toHaveCount(0);

	await bottom.getByRole("button", { name: "Detener" }).click();
	await expect(
		bottom.getByRole("button", { name: /Iniciar temporizador/ }),
	).toBeVisible();
});

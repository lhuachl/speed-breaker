import { defineConfig, devices } from "@playwright/test";

/**
 * E2E contra un stack real: API Rust + PostgreSQL + Mailpit + web.
 *
 * - `make web-e2e` (o `web/e2e/run.sh`) construye las imágenes, levanta
 *   web/e2e/compose.yml y ejecuta estas pruebas contra http://localhost:4398.
 * - Contra un entorno ya en marcha: `E2E_BASE_URL=http://127.0.0.1:4321 pnpm e2e`.
 */
export default defineConfig({
	testDir: "./e2e",
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 1 : 0,
	workers: process.env.CI ? 2 : undefined,
	timeout: 60_000,
	expect: { timeout: 10_000 },
	reporter: [
		["list"],
		["html", { open: "never", outputFolder: "playwright-report" }],
	],
	use: {
		baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4398",
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
		locale: "es-ES",
		timezoneId: "America/La_Paz",
	},
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				viewport: { width: 1440, height: 900 },
			},
			testIgnore: /mobile\.spec\.ts/,
		},
		{
			name: "mobile",
			use: { ...devices["Pixel 7"] },
			testMatch: /mobile\.spec\.ts/,
		},
	],
});

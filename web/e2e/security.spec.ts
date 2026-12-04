import { expect, test } from "@playwright/test";
import { registerViaUi } from "./helpers";

/** Un JWT (`eyJ…`) o un refresh token de la API (`sbr_…`). */
const TOKEN = /eyJ[\w-]{10,}\.[\w-]{10,}|sbr_[\w-]{10,}/;

test("the browser never sees a session token", async ({ page }) => {
	const bodies: string[] = [];
	page.on("response", async (response) => {
		if (!new URL(response.url()).pathname.startsWith("/bff/")) return;
		try {
			bodies.push(await response.text());
		} catch {
			// Respuestas sin cuerpo (204).
		}
	});

	await registerViaUi(page);
	await page.reload();
	await expect(
		page.getByRole("heading", { name: "Hoy", level: 1 }),
	).toBeVisible();

	// Las cookies de sesión existen, pero JavaScript no puede leerlas.
	const cookies = await page.context().cookies();
	const session = cookies.filter(
		(c) => c.name === "sb_at" || c.name === "sb_rt",
	);
	expect(session.map((c) => c.name).sort()).toEqual(["sb_at", "sb_rt"]);
	for (const cookie of session) {
		expect(cookie.httpOnly).toBe(true);
		expect(cookie.sameSite).toBe("Strict");
		expect(cookie.path).toBe("/");
	}
	expect(await page.evaluate(() => document.cookie)).not.toMatch(/sb_at|sb_rt/);

	const storage = await page.evaluate(() =>
		JSON.stringify({ ...localStorage, ...sessionStorage }),
	);
	expect(storage).not.toMatch(TOKEN);

	expect(bodies.length).toBeGreaterThan(0);
	for (const body of bodies) {
		expect(body).not.toMatch(TOKEN);
		expect(body).not.toContain("access_token");
		expect(body).not.toContain("refresh_token");
	}
});

test("the BFF rejects cross-site writes and never proxies the auth routes", async ({
	page,
}) => {
	await registerViaUi(page);

	// Navegador moderno: Sec-Fetch-Site lo delata.
	const crossSite = await page.request.post("/bff/v1/workspaces", {
		headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
		data: { name: "Robado" },
	});
	expect(crossSite.status()).toBe(403);

	// Sin Sec-Fetch-Site, el BFF compara Origin con Host.
	const foreignOrigin = await page.request.post("/bff/v1/workspaces", {
		headers: { origin: "https://evil.example" },
		data: { name: "Robado" },
	});
	expect(foreignOrigin.status()).toBe(403);
	expect((await foreignOrigin.json()).error.code).toBe("FORBIDDEN");

	const workspaces = await page.request.get("/bff/v1/workspaces");
	const names = (await workspaces.json()).data.map(
		(w: { name: string }) => w.name,
	);
	expect(names).not.toContain("Robado");

	const refresh = await page.request.post("/bff/v1/auth/refresh", {
		headers: { "sec-fetch-site": "same-origin" },
		data: {},
	});
	expect(refresh.status()).toBe(404);
});

test("without a session the proxy answers 401 and pages redirect", async ({
	request,
}) => {
	const api = await request.get("/bff/v1/workspaces");
	expect(api.status()).toBe(401);
	expect((await api.json()).error.code).toBe("UNAUTHENTICATED");

	const page = await request.get("/", { maxRedirects: 0 });
	expect(page.status()).toBe(302);
	expect(page.headers().location).toMatch(/\/entrar$/);
});

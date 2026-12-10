import { ApiError } from "@/api/errors";
import { SESSION_KEY, SessionManager } from "@/api/session";
import { json, memoryStorage } from "./helpers";

const SERVER = "https://api.example.test";
const tokens = (n: number) => ({
	access_token: `access-${n}`,
	refresh_token: `refresh-${n}`,
});

/** API falsa: solo vale el último access token; el refresco rota. */
function fakeApi() {
	let generation = 1;
	const calls: { url: string; auth?: string; body?: string }[] = [];
	let gate: Promise<void> = Promise.resolve();
	let refreshStatus = 200;
	const fetchFn = jest.fn(async (url: string, init: RequestInit = {}) => {
		const headers = (init.headers ?? {}) as Record<string, string>;
		calls.push({
			url,
			auth: headers.authorization,
			body: init.body as string | undefined,
		});
		if (url.endsWith("/auth/refresh")) {
			await gate;
			if (refreshStatus !== 200) {
				return json(refreshStatus, { error: { code: "X", message: "x" } });
			}
			generation += 1;
			return json(200, tokens(generation));
		}
		if (url.endsWith("/auth/logout")) return json(204, undefined);
		return headers.authorization === `Bearer access-${generation}`
			? json(200, { ok: true })
			: json(401, { error: { code: "UNAUTHENTICATED", message: "x" } });
	});
	return {
		fetchFn,
		calls,
		expire: () => {
			generation += 1;
		},
		failRefresh: (status: number) => {
			refreshStatus = status;
		},
		holdRefresh: () => {
			let release = () => {};
			gate = new Promise((resolve) => {
				release = resolve;
			});
			return () => release();
		},
		refreshCalls: () => calls.filter((c) => c.url.endsWith("/auth/refresh")),
	};
}

async function signedIn() {
	const api = fakeApi();
	const storage = memoryStorage();
	const session = new SessionManager(storage, api.fetchFn);
	await session.adopt(SERVER, tokens(1));
	return { api, storage, session };
}

const get = () => new Request(`${SERVER}/api/v1/users/me`);

describe("refresh token rotation", () => {
	it("coalesces concurrent 401s into a single refresh", async () => {
		const { api, session } = await signedIn();
		api.expire();
		const release = api.holdRefresh();
		const requests = Promise.all(
			[1, 2, 3, 4].map(() => session.authFetch(get())),
		);
		await new Promise((r) => setTimeout(r, 0));
		release();
		const responses = await requests;
		expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
		expect(api.refreshCalls()).toHaveLength(1);
		expect(api.refreshCalls()[0]?.body).toContain("refresh-1");
	});

	it("does not refresh again for a late 401 sent with the old token", async () => {
		const { api, session } = await signedIn();
		api.expire();
		await session.authFetch(get());
		await expect(session.refresh("access-1")).resolves.toBe("access-3");
		expect(api.refreshCalls()).toHaveLength(1);
	});

	it("stores the rotated pair and resends the body of a POST", async () => {
		const { api, storage, session } = await signedIn();
		api.expire();
		await session.authFetch(
			new Request(`${SERVER}/api/v1/x`, { method: "POST", body: '{"a":1}' }),
		);
		const sent = api.calls.filter((c) => c.url.endsWith("/x"));
		expect(sent.map((c) => c.body)).toEqual(['{"a":1}', '{"a":1}']);
		expect(storage.values.get(SESSION_KEY)).toContain("refresh-3");
		expect(storage.values.get(SESSION_KEY)).not.toContain("refresh-1");
	});

	it("signs out and wipes when the refresh token is rejected", async () => {
		const { api, storage, session } = await signedIn();
		const seen = jest.fn();
		session.subscribe(seen);
		api.expire();
		api.failRefresh(401);
		const response = await session.authFetch(get());
		expect(response.status).toBe(401);
		expect(session.current).toBeNull();
		expect(storage.values.has(SESSION_KEY)).toBe(false);
		expect(seen).toHaveBeenLastCalledWith(null);
	});

	it.each([429, 503])(
		"keeps the session when refresh fails with %i",
		async (status) => {
			const { api, session } = await signedIn();
			api.expire();
			api.failRefresh(status);
			await expect(session.authFetch(get())).rejects.toBeInstanceOf(ApiError);
			expect(session.current?.refreshToken).toBe("refresh-1");
		},
	);

	it("logout waits for the refresh in flight, revokes the new token and wipes", async () => {
		const { api, storage, session } = await signedIn();
		api.expire();
		const release = api.holdRefresh();
		const pending = session.authFetch(get());
		await new Promise((r) => setTimeout(r, 0));
		const out = session.logout();
		release();
		await Promise.all([pending, out]);
		const logout = api.calls.find((c) => c.url.endsWith("/auth/logout"));
		expect(logout?.body).toContain("refresh-3");
		expect(session.current).toBeNull();
		expect(storage.values.has(SESSION_KEY)).toBe(false);
	});

	it("never resends an old request with a newer session's token", async () => {
		const { api, session } = await signedIn();
		api.expire();
		const release = api.holdRefresh();
		const pending = session.authFetch(get());
		await new Promise((r) => setTimeout(r, 0));
		await session.adopt(SERVER, tokens(9));
		release();
		expect((await pending).status).toBe(401);
		expect(session.current?.refreshToken).toBe("refresh-9");
		expect(api.calls.some((c) => c.auth === "Bearer access-9")).toBe(false);
	});

	it("restores the session from secure storage", async () => {
		const { api, storage } = await signedIn();
		const restored = new SessionManager(storage, api.fetchFn);
		await expect(restored.load()).resolves.toMatchObject({
			server: SERVER,
			accessToken: "access-1",
		});
	});
});

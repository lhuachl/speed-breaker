import { afterEach, describe, expect, it } from "vitest";
import { me, stubApi, WS, workspace } from "@/features/settings/test-utils";
import { testQueryClient } from "@/test/render";
import {
	mergeLegacy,
	migrateLegacyStorage,
	type Preferences,
	parseLegacy,
} from "./use-preferences";

const empty: Preferences = {
	daily_capacity_hours: null,
	onboarding: { dismissed: false, completed_steps: [] },
};

const stored = JSON.stringify({
	dismissed: true,
	zones: { [WS]: true, other: "yes" },
	currencies: { [WS]: ["BOB", 3, "USD"] },
	accountSkipped: { [WS]: true },
});

afterEach(() => window.localStorage.clear());

describe("legacy browser values", () => {
	it("ignores corrupt or out-of-range values", () => {
		for (const [capacity, onboarding] of [
			[null, null],
			["40", "{not json"],
			["6.5", "[1,2]"],
		] as const) {
			const legacy = parseLegacy(capacity, onboarding);
			expect(legacy.capacity).toBeNull();
			expect(mergeLegacy(empty, legacy, WS)).toEqual(empty);
		}
	});

	it("only fills what the API does not have yet", () => {
		const legacy = parseLegacy("6", stored);
		expect(legacy.currencies[WS]).toEqual(["BOB", "USD"]);
		expect(mergeLegacy(empty, legacy, WS)).toEqual({
			daily_capacity_hours: 6,
			onboarding: {
				dismissed: true,
				completed_steps: ["timezone", "account"],
			},
		});
		const chosen = { ...empty, daily_capacity_hours: 10 };
		expect(mergeLegacy(chosen, legacy, WS).daily_capacity_hours).toBe(10);
		// Los pasos son por workspace; cerrar la guía valía para todos.
		expect(mergeLegacy(empty, legacy, "other").onboarding).toEqual({
			dismissed: true,
			completed_steps: [],
		});
	});

	it("uploads them once and then forgets them", async () => {
		window.localStorage.setItem(`sb.capacity.${me.id}`, "6");
		window.localStorage.setItem(`sb.onboarding.v1.${me.id}`, stored);
		const { calls } = stubApi({
			"GET /users/me": () => me,
			"GET /workspaces": () => ({
				data: [{ ...workspace("owner"), working_currencies: [] }],
				next_cursor: null,
			}),
			"GET /me/preferences": () => empty,
			"PUT /me/preferences": () => empty,
			[`PATCH /workspaces/${WS}`]: () => workspace("owner"),
		});

		await migrateLegacyStorage(testQueryClient());

		const body = async (method: string) =>
			calls
				.find((c) => c.method === method)
				?.clone()
				.json();
		expect(await body("PUT")).toMatchObject({ daily_capacity_hours: 6 });
		expect(await body("PATCH")).toEqual({
			working_currencies: ["BOB", "USD"],
		});
		expect(window.localStorage.length).toBe(0);

		const before = calls.length;
		await migrateLegacyStorage(testQueryClient());
		expect(calls).toHaveLength(before);
	});

	it("keeps them to try again if the upload fails", async () => {
		window.localStorage.setItem(`sb.capacity.${me.id}`, "6");
		stubApi({
			"GET /users/me": () => me,
			"GET /workspaces": () => ({
				data: [workspace("owner")],
				next_cursor: null,
			}),
			"GET /me/preferences": () => empty,
			"PUT /me/preferences": () => ({ status: 500, body: {} }),
		});

		await migrateLegacyStorage(testQueryClient());

		expect(window.localStorage.getItem(`sb.capacity.${me.id}`)).toBe("6");
	});

	it("leaves another account's values alone", async () => {
		window.localStorage.setItem("sb.capacity.someone-else", "6");
		const { calls } = stubApi({ "GET /users/me": () => me });

		await migrateLegacyStorage(testQueryClient());

		expect(calls.map((c) => c.method)).toEqual(["GET"]);
		expect(window.localStorage.length).toBe(1);
	});
});

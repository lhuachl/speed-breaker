import { login, register } from "@/api/auth";
import { normalizeServerUrl } from "@/api/server";
import { AttemptKeys } from "@/lib/attempts";
import { INKS, inkFor } from "@/lib/inks";
import { checkAmount, formatAmount, signOf } from "@/lib/money";
import {
	formatClock,
	formatDue,
	formatHoursMinutes,
	formatLongDay,
	intervalFrom,
	localDate,
	runningSecondsWithin,
	startOfLocalDay,
} from "@/lib/time";
import { json } from "./helpers";

describe("money from strings", () => {
	it("formats in Spanish without ever going through a float", () => {
		expect(formatAmount("1200.00")).toBe("1.200,00");
		expect(formatAmount("45.5", { scale: 2 })).toBe("45,50");
		expect(formatAmount("7", { scale: 0 })).toBe("7");
		expect(formatAmount("12345678901234567.89")).toBe(
			"12.345.678.901.234.567,89",
		);
		expect(formatAmount("0.30000000000000004", { scale: 17 })).toBe(
			"0,30000000000000004",
		);
	});

	it("rounds half away from zero and prints signs", () => {
		expect(formatAmount("10.005", { scale: 2 })).toBe("10,01");
		expect(formatAmount("9.995", { scale: 2 })).toBe("10,00");
		expect(formatAmount("-96.00")).toBe("−96,00");
		expect(formatAmount("1200.00", { signDisplay: "exceptZero" })).toBe(
			"+1.200,00",
		);
		expect(formatAmount("-0.00", { signDisplay: "exceptZero" })).toBe("0,00");
		expect(formatAmount("1e3")).toBe("1e3");
		expect(signOf("-0.01")).toBe(-1);
		expect(signOf("0.00")).toBe(0);
	});

	it("normalizes typed amounts and rejects what the currency cannot hold", () => {
		expect(checkAmount("1250,5", 2)).toEqual({ ok: true, value: "1250.5" });
		expect(checkAmount("12,500", 2)).toEqual({ ok: true, value: "12.500" });
		for (const bad of ["", "0", "0,00", "-1", "1.250,50", "abc", "1e3"]) {
			expect(checkAmount(bad, 2).ok).toBe(false);
		}
		expect(checkAmount("1,005", 2).ok).toBe(false);
		expect(checkAmount("1,5", 0).ok).toBe(false);
		expect(checkAmount("1000000000000000", 2).ok).toBe(false);
	});
});

describe("timer and workspace days", () => {
	it("cuts the day at the workspace's midnight, across DST", () => {
		const instant = new Date("2026-12-05T02:30:00Z");
		expect(localDate(instant, "America/La_Paz")).toBe("2026-12-04");
		expect(localDate(instant, "Europe/Madrid")).toBe("2026-12-05");
		expect(startOfLocalDay("2026-03-30", "Europe/Madrid").toISOString()).toBe(
			"2026-03-29T22:00:00.000Z",
		);
	});

	it("counts only today's part of a running entry", () => {
		const now = new Date("2026-12-04T05:00:00Z");
		expect(
			runningSecondsWithin(
				"2026-12-04T02:00:00Z",
				"2026-12-04",
				"America/La_Paz",
				now,
			),
		).toBe(3600);
	});

	it("builds manual intervals, rolling past midnight", () => {
		const night = intervalFrom(
			"2026-12-04",
			"23:30",
			"00:15",
			"America/La_Paz",
		);
		expect(night.nextDay).toBe(true);
		expect(night.stoppedAt.getTime() - night.startedAt.getTime()).toBe(
			45 * 60_000,
		);
	});

	it("formats clock, hours and dates", () => {
		expect(formatClock(6432)).toBe("01:47:12");
		expect(formatHoursMinutes(20520)).toBe("5:42");
		expect(formatLongDay("2026-12-04")).toBe("Viernes 4 de diciembre");
		expect(formatDue("2026-12-05", "2026-12-04")).toBe("Mañana");
		expect(formatDue("2026-11-12", "2026-12-04")).toBe("12 nov");
		expect(formatDue("2027-09-01", "2026-12-04")).toBe("1 sept 2027");
	});
});

describe("idempotency key per attempt", () => {
	it("reuses it on retry and renews it on new data or after success", () => {
		let n = 0;
		const keys = new AttemptKeys(() => `key-${++n}`);
		const body = { amount: "5", account_id: "a" };
		expect(keys.keyFor(body)).toBe("key-1");
		expect(keys.keyFor({ account_id: "a", amount: "5" })).toBe("key-1");
		expect(keys.keyFor({ ...body, amount: "6" })).toBe("key-2");
		keys.settle();
		expect(keys.keyFor({ ...body, amount: "6" })).toBe("key-3");
	});
});

describe("project inks", () => {
	it("keeps one ink per project, from its color or its id", () => {
		expect(inkFor({ id: "x", color: "#00c2ff" }).name).toBe("cian");
		expect(inkFor({ id: "abc" })).toBe(inkFor({ id: "abc", color: null }));
		expect(INKS).toContain(inkFor({ id: "abc" }));
	});
});

describe("server address", () => {
	it("requires HTTPS outside the local network of a dev build", () => {
		expect(normalizeServerUrl("api.example.test/", false)).toEqual({
			ok: true,
			url: "https://api.example.test",
		});
		expect(normalizeServerUrl("https://x.test/api/v1/", false)).toEqual({
			ok: true,
			url: "https://x.test",
		});
		for (const local of [
			"http://localhost:8080",
			"http://10.0.2.2:8080",
			"http://192.168.1.20:8151",
			"http://172.20.0.5",
		]) {
			expect(normalizeServerUrl(local, true).ok).toBe(true);
			expect(normalizeServerUrl(local, false).ok).toBe(false);
		}
		for (const bad of [
			"http://example.test",
			"http://172.32.0.1",
			"http://10.evil.test",
			"ftp://x.test",
			"https://user:pass@x.test",
			"",
		]) {
			expect(normalizeServerUrl(bad, true).ok).toBe(false);
		}
	});
});

describe("registration contract", () => {
	const body = {
		email: "a@example.test",
		password: "correct-horse-battery",
		display_name: "A",
	};

	it("accepts today's 201 with tokens and the new 202 without them", async () => {
		const outcome = {
			user: { id: "u" },
			tokens: { access_token: "a", refresh_token: "r" },
		};
		await expect(
			register("https://x.test", body, async () => json(201, outcome)),
		).resolves.toMatchObject({ kind: "session" });
		await expect(
			register("https://x.test", body, async () =>
				json(202, { status: "verification_sent" }),
			),
		).resolves.toEqual({ kind: "verification_sent" });
	});

	it("surfaces EMAIL_NOT_VERIFIED on login", async () => {
		await expect(
			login("https://x.test", body, async () =>
				json(403, { error: { code: "EMAIL_NOT_VERIFIED", message: "x" } }),
			),
		).rejects.toMatchObject({ status: 403, code: "EMAIL_NOT_VERIFIED" });
	});
});

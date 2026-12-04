import { describe, expect, it } from "vitest";
import type { TimeEntry } from "@/hooks/use-timer";
import { groupByDay } from "./components/EntryList";
import { intervalFrom, isClock, zonedInstant, zonedParts } from "./zoned";

describe("workspace wall clock", () => {
	it("turns a local day and time into the right instant", () => {
		// La Paz es UTC-4 todo el año.
		expect(
			zonedInstant("2026-12-04", "09:30", "America/La_Paz").toISOString(),
		).toBe("2026-12-04T13:30:00.000Z");
		// Madrid en invierno es UTC+1 y en verano UTC+2.
		expect(
			zonedInstant("2026-01-15", "09:00", "Europe/Madrid").toISOString(),
		).toBe("2026-01-15T08:00:00.000Z");
		expect(
			zonedInstant("2026-07-15", "09:00", "Europe/Madrid").toISOString(),
		).toBe("2026-07-15T07:00:00.000Z");
	});

	it("reads an instant back as local day and time", () => {
		expect(zonedParts("2026-12-05T02:15:00Z", "America/La_Paz")).toEqual({
			day: "2026-12-04",
			time: "22:15",
		});
	});

	it("treats an end before the start as the next day", () => {
		const late = intervalFrom("2026-12-04", "22:00", "01:30", "America/La_Paz");
		expect(late.nextDay).toBe(true);
		expect(late.startedAt.toISOString()).toBe("2026-12-05T02:00:00.000Z");
		expect(late.stoppedAt.toISOString()).toBe("2026-12-05T05:30:00.000Z");
		const day = intervalFrom("2026-12-04", "09:00", "10:15", "UTC");
		expect(day.nextDay).toBe(false);
		expect(day.stoppedAt.getTime() - day.startedAt.getTime()).toBe(75 * 60_000);
	});

	it("validates hh:mm", () => {
		expect(isClock("09:30")).toBe(true);
		expect(isClock("24:00")).toBe(false);
		expect(isClock("9:30")).toBe(false);
	});
});

describe("groupByDay", () => {
	const entry = (
		id: string,
		started_at: string,
		seconds: number,
	): TimeEntry => ({
		id,
		user_id: "u",
		started_at,
		stopped_at: null,
		running: false,
		duration_seconds: seconds,
		billable: false,
		created_at: started_at,
		updated_at: started_at,
	});

	it("groups by the workspace day of the start, newest first", () => {
		const groups = groupByDay(
			[
				entry("1", "2026-12-04T13:00:00Z", 3600),
				// 23:30 del 3 en La Paz aunque en UTC ya sea el 4.
				entry("2", "2026-12-04T03:30:00Z", 1800),
				entry("3", "2026-12-04T15:00:00Z", 600),
			],
			"America/La_Paz",
		);
		expect(
			groups.map((g) => [g.day, g.seconds, g.entries.map((e) => e.id)]),
		).toEqual([
			["2026-12-04", 4200, ["3", "1"]],
			["2026-12-03", 1800, ["2"]],
		]);
	});
});

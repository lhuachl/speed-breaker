import { describe, expect, it } from "vitest";
import {
	addDays,
	formatClock,
	formatDue,
	formatDurationWords,
	formatHoursMinutes,
	formatLongDate,
	localDate,
	runningSecondsWithin,
	startOfLocalDay,
	weekOf,
} from "./time";

describe("days in the workspace time zone", () => {
	it("cuts the day at local midnight, not the browser's", () => {
		const instant = new Date("2026-12-05T02:30:00Z");
		expect(localDate(instant, "America/La_Paz")).toBe("2026-12-04");
		expect(localDate(instant, "Europe/Madrid")).toBe("2026-12-05");
	});

	it("finds local midnight as an instant, across DST changes", () => {
		expect(startOfLocalDay("2026-12-04", "America/La_Paz").toISOString()).toBe(
			"2026-12-04T04:00:00.000Z",
		);
		expect(startOfLocalDay("2026-03-29", "Europe/Madrid").toISOString()).toBe(
			"2026-03-28T23:00:00.000Z",
		);
		expect(startOfLocalDay("2026-03-30", "Europe/Madrid").toISOString()).toBe(
			"2026-03-29T22:00:00.000Z",
		);
	});

	it("builds Monday-to-Sunday weeks", () => {
		const week = weekOf("2026-12-04");
		expect(week.from).toBe("2026-11-30");
		expect(week.to).toBe("2026-12-06");
		expect(week.days).toHaveLength(7);
		expect(weekOf("2026-12-06").from).toBe("2026-11-30");
		expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
	});

	it("counts only the part of a running entry that falls today", () => {
		const now = new Date("2026-12-04T05:00:00Z"); // 01:00 en La Paz
		const startedYesterday = "2026-12-04T02:00:00Z"; // 22:00 del día 3 en La Paz
		expect(
			runningSecondsWithin(
				startedYesterday,
				"2026-12-04",
				"America/La_Paz",
				now,
			),
		).toBe(3600);
		expect(
			runningSecondsWithin(
				"2026-12-04T04:30:00Z",
				"2026-12-04",
				"America/La_Paz",
				now,
			),
		).toBe(1800);
	});
});

describe("formatting", () => {
	it("formats the clock and the headline hours", () => {
		expect(formatClock(6432)).toBe("01:47:12");
		expect(formatClock(-5)).toBe("00:00:00");
		expect(formatHoursMinutes(20520)).toBe("5:42");
		expect(formatHoursMinutes(59)).toBe("0:00");
	});

	it("formats durations in words", () => {
		expect(formatDurationWords(20520)).toBe("5 h 42 min");
		expect(formatDurationWords(2700)).toBe("45 min");
		expect(formatDurationWords(7200)).toBe("2 h");
		expect(formatDurationWords(0)).toBe("0 min");
	});

	it("formats the long date in Spanish", () => {
		expect(
			formatLongDate(new Date("2026-12-04T15:00:00Z"), "America/La_Paz"),
		).toBe("Viernes 4 de diciembre");
	});

	it("formats due dates relative to today", () => {
		expect(formatDue("2026-12-04", "2026-12-04")).toBe("Hoy");
		expect(formatDue("2026-12-05", "2026-12-04")).toBe("Mañana");
		expect(formatDue("2026-12-03", "2026-12-04")).toBe("Ayer");
		expect(formatDue("2026-12-02", "2026-12-04")).toMatch(/^Mié 2$/);
		expect(formatDue("2026-11-12", "2026-12-04")).toMatch(/^12 nov$/);
	});
});

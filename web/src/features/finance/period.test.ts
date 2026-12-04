import { describe, expect, it } from "vitest";
import { lastMonths, monthLabel, periodRange } from "./period";

describe("lastMonths", () => {
	it("returns twelve local months ending today, crossing the year", () => {
		const months = lastMonths("2026-12-04");
		expect(months).toHaveLength(12);
		expect(months[0]).toEqual({
			key: "2026-01",
			from: "2026-01-01",
			to: "2026-01-31",
		});
		expect(months[11]).toEqual({
			key: "2026-12",
			from: "2026-12-01",
			to: "2026-12-04",
		});
		const march = lastMonths("2027-03-15", 4);
		expect(march.map((m) => m.key)).toEqual([
			"2026-12",
			"2027-01",
			"2027-02",
			"2027-03",
		]);
		expect(march[2]?.to).toBe("2027-02-28");
	});
});

describe("monthLabel", () => {
	it("prints short Spanish month names", () => {
		expect(monthLabel("2026-03")).toBe("mar");
		expect(monthLabel("2026-12", true)).toBe("dic 2026");
	});
});

describe("periodRange", () => {
	it("shows the last included local day of a budget window", () => {
		// Diciembre en La Paz (UTC-4): [1 dic 04:00Z, 1 ene 04:00Z).
		expect(
			periodRange(
				"2026-12-01T04:00:00Z",
				"2027-01-01T04:00:00Z",
				"America/La_Paz",
			),
		).toBe("1 dic – 31 dic");
	});
});

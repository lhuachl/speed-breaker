import { describe, expect, it } from "vitest";
import { hashString, INKS, inkByName, inkFor, nearestInk } from "./inks";

describe("inkFor", () => {
	it("gives the same ink to the same project every time", () => {
		const project = { id: "01a24265-1ef8-7309-96ea-b57af6a3b79b" };
		expect(inkFor(project).name).toBe(inkFor({ ...project }).name);
	});

	it("uses the project color when it has one, snapped to the nearest ink", () => {
		expect(inkFor({ id: "x", color: "#ff2e93" }).name).toBe("fucsia");
		expect(inkFor({ id: "x", color: "#00bfff" }).name).toBe("cian");
		expect(inkFor({ id: "x", color: "#ffd700" }).name).toBe("amarillo");
	});

	it("falls back to the id hash when the color is missing or malformed", () => {
		const id = "01a24265-1f04-77d4-95b4-c9beae478fba";
		const expected = INKS[hashString(id) % INKS.length]?.name;
		expect(inkFor({ id, color: null }).name).toBe(expected);
		expect(inkFor({ id, color: "rojo" }).name).toBe(expected);
	});

	it("spreads many ids over all five inks", () => {
		const used = new Set(
			Array.from(
				{ length: 200 },
				(_, i) => inkFor({ id: `project-${i}` }).name,
			),
		);
		expect(used.size).toBe(5);
	});
});

describe("nearestInk", () => {
	it("returns null for values that are not #rrggbb", () => {
		expect(nearestInk("#fff")).toBeNull();
		expect(nearestInk("")).toBeNull();
	});

	it("maps every palette ink to itself", () => {
		for (const ink of INKS) expect(nearestInk(ink.hex)?.name).toBe(ink.name);
	});
});

describe("hashString", () => {
	it("is a stable unsigned 32-bit FNV-1a", () => {
		expect(hashString("")).toBe(0x811c9dc5);
		expect(hashString("a")).toBe(0xe40c292c);
	});
});

it("inkByName returns the named ink", () => {
	expect(inkByName("verde").hex).toBe("#00e676");
});

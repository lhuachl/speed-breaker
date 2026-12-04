import { describe, expect, it } from "vitest";
import { capacityCells } from "./capacity";
import { parseWorkspacePath, safeNext } from "./routes";
import { paletteFilter, parseSnippet } from "./search";

describe("safeNext", () => {
	it("only allows internal paths", () => {
		expect(safeNext("/w/abc/hoy")).toBe("/w/abc/hoy");
		expect(safeNext("//evil.example")).toBe("/");
		expect(safeNext("/\\evil.example")).toBe("/");
		expect(safeNext("https://evil.example")).toBe("/");
		expect(safeNext("/bff/v1/workspaces")).toBe("/");
		expect(safeNext(null, "/entrar")).toBe("/entrar");
	});
});

it("parseWorkspacePath reads workspace and section", () => {
	expect(parseWorkspacePath("/w/123/proyectos/9")).toEqual({
		ws: "123",
		section: "proyectos",
	});
	expect(parseWorkspacePath("/w/123")).toEqual({ ws: "123", section: "hoy" });
	expect(parseWorkspacePath("/entrar")).toBeNull();
});

describe("capacityCells", () => {
	it("fills one-hour cells in order, splitting a project across cells", () => {
		const { cells, overflowSeconds } = capacityCells(
			[
				{ projectId: "a", seconds: 5400 },
				{ projectId: "b", seconds: 1800 },
			],
			3,
		);
		expect(cells[0]?.parts).toEqual([{ projectId: "a", fraction: 1 }]);
		expect(cells[1]?.parts).toEqual([
			{ projectId: "a", fraction: 0.5 },
			{ projectId: "b", fraction: 0.5 },
		]);
		expect(cells[2]?.parts).toEqual([]);
		expect(overflowSeconds).toBe(0);
	});

	it("reports time beyond capacity apart", () => {
		const { overflowSeconds } = capacityCells(
			[{ projectId: null, seconds: 3 * 3600 }],
			2,
		);
		expect(overflowSeconds).toBe(3600);
	});
});

describe("search helpers", () => {
	it("splits API snippets into plain and highlighted text without injecting HTML", () => {
		expect(parseSnippet("hola <b>mundo</b> &amp; &lt;b&gt;")).toEqual([
			{ text: "hola ", highlight: false },
			{ text: "mundo", highlight: true },
			{ text: " & <b>", highlight: false },
		]);
	});

	it("matches palette commands by word prefix, ignoring accents", () => {
		expect(paletteFilter("ir a Páginas", "pag")).toBe(1);
		expect(
			paletteFilter("ir a Tiempo", "pan", [
				"horas",
				"entradas",
				"temporizador",
			]),
		).toBe(0);
		expect(
			paletteFilter("abrir proyecto Panadería Ejemplo", "panaderia ej"),
		).toBe(1);
		expect(paletteFilter("cualquier cosa", "")).toBe(1);
	});
});

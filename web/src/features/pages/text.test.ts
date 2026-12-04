import { describe, expect, it } from "vitest";
import { openPageId } from "./commands";
import { matchesQuery, mentionHref, parseMention } from "./mentions";
import { findTrigger, markdownShortcut, removeTrigger } from "./shortcuts";
import { snippetParts } from "./snippet";

const ws = "11111111-1111-4111-8111-111111111111";
const uuid = "22222222-2222-4222-8222-222222222222";

describe("markdownShortcut", () => {
	it.each([
		["# Título", "heading_1", "Título"],
		["## Sub", "heading_2", "Sub"],
		["### Menor", "heading_3", "Menor"],
		["- item", "bulleted_list", "item"],
		["* item", "bulleted_list", "item"],
		["1. uno", "numbered_list", "uno"],
		["[] tarea", "checklist", "tarea"],
		["[ ] tarea", "checklist", "tarea"],
		["> cita", "quote", "cita"],
		["```", "code", ""],
		["---", "divider", ""],
	])("%s → %s", (text, type, rest) => {
		expect(markdownShortcut(text)).toMatchObject({ type, text: rest });
	});

	it("marks [x] as checked", () => {
		expect(markdownShortcut("[x] hecho")).toEqual({
			type: "checklist",
			text: "hecho",
			checked: true,
		});
	});

	it("ignores text that only looks similar", () => {
		for (const text of [
			"#sin espacio",
			"-guion",
			"2. dos",
			"texto # no",
			"----",
			"",
		]) {
			expect(markdownShortcut(text)).toBeNull();
		}
	});
});

describe("findTrigger", () => {
	it("opens the slash menu at the start or after a space", () => {
		expect(findTrigger("/enc", 4)).toEqual({
			kind: "slash",
			query: "enc",
			start: 0,
			end: 4,
		});
		expect(findTrigger("hola /li", 8)).toMatchObject({
			kind: "slash",
			query: "li",
			start: 5,
		});
	});

	it("parses @ mentions with the query up to the caret", () => {
		expect(findTrigger("ver @Pana", 9)).toEqual({
			kind: "mention",
			query: "Pana",
			start: 4,
			end: 9,
		});
		expect(findTrigger("@", 1)).toMatchObject({ kind: "mention", query: "" });
	});

	it("does not trigger inside words, URLs or after a space in the query", () => {
		expect(findTrigger("correo@dominio", 14)).toBeNull();
		expect(findTrigger("https://x", 9)).toBeNull();
		expect(findTrigger("@pana web", 9)).toBeNull();
	});

	it("removes the trigger text", () => {
		expect(removeTrigger("ver @Pana hoy", { start: 4, end: 9 })).toEqual({
			text: "ver  hoy",
			caret: 4,
		});
	});
});

describe("mentions", () => {
	it("parses valid mention content and rejects bad shapes", () => {
		expect(
			parseMention({ target_type: "project", target_id: uuid.toUpperCase() }),
		).toEqual({
			type: "project",
			id: uuid,
		});
		expect(
			parseMention({ target_type: "Project", target_id: uuid }),
		).toBeNull();
		expect(parseMention({ target_type: "page", target_id: "x" })).toBeNull();
		expect(parseMention(null)).toBeNull();
	});

	it("links each entity to its route", () => {
		expect(mentionHref(ws, { type: "page", id: uuid })).toBe(
			`/w/${ws}/paginas/${uuid}`,
		);
		expect(mentionHref(ws, { type: "project", id: uuid })).toBe(
			`/w/${ws}/proyectos/${uuid}`,
		);
		expect(mentionHref(ws, { type: "task", id: uuid, projectId: "p" })).toBe(
			`/w/${ws}/proyectos/p?tarea=${uuid}`,
		);
		expect(mentionHref(ws, { type: "task", id: uuid })).toBeNull();
		expect(mentionHref(ws, { type: "finance_account", id: uuid })).toBe(
			`/w/${ws}/finanzas/cuentas/${uuid}`,
		);
		expect(mentionHref(ws, { type: "goal", id: uuid })).toBeNull();
	});

	it("filters options by word prefix without accents", () => {
		expect(matchesQuery("Panadería Ejemplo", "pana")).toBe(true);
		expect(matchesQuery("Crédito hipotecario", "credito hipo")).toBe(true);
		expect(matchesQuery("Panadería", "deria")).toBe(false);
	});

	it("reads the open page id from the path", () => {
		expect(openPageId(`/w/${ws}/paginas/${uuid}`)).toBe(uuid);
		expect(openPageId(`/w/${ws}/paginas`)).toBeNull();
	});
});

describe("snippetParts", () => {
	it("splits highlighted terms and decodes entities", () => {
		expect(snippetParts("Pago del <b>Crédito</b> &amp; intereses")).toEqual([
			{ text: "Pago del ", highlight: false },
			{ text: "Crédito", highlight: true },
			{ text: " & intereses", highlight: false },
		]);
	});

	it("drops any tag other than <b> and never yields markup", () => {
		const parts = snippetParts(
			'<script>alert(1)</script><img src=x onerror=alert(1)><b onclick="x">a</b> <b>ok</b><i>i</i>',
		);
		const text = parts.map((p) => p.text).join("");
		expect(text).not.toMatch(/<|script|onerror/);
		expect(parts.filter((p) => p.highlight).map((p) => p.text)).toEqual(["ok"]);
	});

	it("handles empty snippets", () => {
		expect(snippetParts(null)).toEqual([]);
		expect(snippetParts("")).toEqual([]);
	});
});

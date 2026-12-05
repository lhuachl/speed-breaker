import { describe, expect, it } from "vitest";
import { localizeDescription, transactionTitle } from "./transactions";
import { bindSeparators } from "./utils";

const kindLabel = (kind: string) => (kind === "reversal" ? "Reverso" : "Gasto");

describe("localizeDescription", () => {
	it("never shows the API's English reversal prefix", () => {
		expect(
			localizeDescription("reversal", "Reversal: Plantilla duplicada"),
		).toBe("Reverso de «Plantilla duplicada»");
	});

	it("keeps any other description as written", () => {
		expect(localizeDescription("expense", "Reversal: no es un reverso")).toBe(
			"Reversal: no es un reverso",
		);
		expect(localizeDescription("expense", "  Hosting anual ")).toBe(
			"Hosting anual",
		);
		expect(localizeDescription("expense", "   ")).toBeNull();
		expect(localizeDescription("reversal", null)).toBeNull();
	});
});

describe("transactionTitle", () => {
	it("falls back to the kind when there is no description", () => {
		expect(transactionTitle({ kind: "reversal" }, kindLabel)).toBe("Reverso");
		expect(
			transactionTitle(
				{ kind: "reversal", description: "Reversal: Cena" },
				kindLabel,
			),
		).toBe("Reverso de «Cena»");
	});
});

describe("bindSeparators", () => {
	it("binds the middle dot to the previous word with a no-break space", () => {
		expect(bindSeparators("Café Tunari · web")).toBe("Café Tunari · web");
		expect(bindSeparators("Sin separador")).toBe("Sin separador");
	});
});

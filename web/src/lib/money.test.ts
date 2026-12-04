import { describe, expect, it } from "vitest";
import {
	decimalsOf,
	formatAmount,
	formatMoney,
	parseMoney,
	signOf,
} from "./money";

describe("formatAmount", () => {
	it("formats decimal strings in Spanish with grouping", () => {
		expect(formatAmount("1200.00")).toBe("1.200,00");
		expect(formatAmount("45.5", { scale: 2 })).toBe("45,50");
		expect(formatAmount("7", { scale: 0 })).toBe("7");
	});

	it("never goes through floats: big and precise amounts stay exact", () => {
		expect(formatAmount("12345678901234567.89")).toBe(
			"12.345.678.901.234.567,89",
		);
		expect(formatAmount("0.1", { scale: 8 })).toBe("0,10000000");
		expect(formatAmount("0.30000000000000004", { scale: 17 })).toBe(
			"0,30000000000000004",
		);
	});

	it("uses the currency scale, rounding half away from zero only when asked for fewer digits", () => {
		expect(formatAmount("10.005", { scale: 2 })).toBe("10,01");
		expect(formatAmount("10.004", { scale: 2 })).toBe("10,00");
	});

	it("prints a true minus sign and an explicit plus with exceptZero", () => {
		expect(formatAmount("-96.00")).toBe("−96,00");
		expect(formatAmount("1200.00", { signDisplay: "exceptZero" })).toBe(
			"+1.200,00",
		);
		expect(formatAmount("0.00", { signDisplay: "exceptZero" })).toBe("0,00");
	});

	it("returns non-decimal input untouched instead of inventing a number", () => {
		expect(formatAmount("n/a")).toBe("n/a");
		expect(formatAmount("1e3")).toBe("1e3");
	});
});

describe("parseMoney", () => {
	it("splits TransactionSummary amounts", () => {
		expect(parseMoney("12.50 USD")).toEqual({
			amount: "12.50",
			currency: "USD",
		});
		expect(parseMoney("3 HRS")).toEqual({ amount: "3", currency: "HRS" });
		expect(parseMoney("USD 12")).toBeNull();
	});

	it("formats back with the code (custom currencies are not ISO)", () => {
		expect(formatMoney({ amount: "1200.00", currency: "USD" })).toBe(
			"1.200,00 USD",
		);
	});
});

it("decimalsOf and signOf work on strings", () => {
	expect(decimalsOf("12.500")).toBe(3);
	expect(decimalsOf("12")).toBe(0);
	expect(signOf("-0.01")).toBe(-1);
	expect(signOf("0.00")).toBe(0);
	expect(signOf("3")).toBe(1);
});

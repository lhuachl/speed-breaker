import { describe, expect, it } from "vitest";
import {
	checkAmount,
	exchangePreview,
	isPositiveDecimal,
	multiplyDecimal,
	roundDecimal,
} from "./decimal";

describe("multiplyDecimal", () => {
	it("multiplies exactly, without floats", () => {
		expect(multiplyDecimal("100.00", "6.96")).toBe("696.0000");
		expect(multiplyDecimal("0.1", "3")).toBe("0.3");
		expect(multiplyDecimal("12345678901234.56", "1.000000000001")).toBe(
			"12345678901246.90567890123456",
		);
	});

	it("keeps the sign and rejects anything that is not a decimal", () => {
		expect(multiplyDecimal("-2.5", "2")).toBe("-5.0");
		expect(multiplyDecimal("1e3", "2")).toBeNull();
		expect(multiplyDecimal("1,5", "2")).toBeNull();
	});
});

describe("roundDecimal", () => {
	it("rounds half away from zero to the target scale", () => {
		expect(roundDecimal("10.005", 2)).toBe("10.01");
		expect(roundDecimal("10.004", 2)).toBe("10.00");
		expect(roundDecimal("-10.005", 2)).toBe("-10.01");
		expect(roundDecimal("2.5", 0)).toBe("3");
		expect(roundDecimal("0.0049", 2)).toBe("0.00");
	});

	it("pads to the scale when there are fewer decimals", () => {
		expect(roundDecimal("7", 2)).toBe("7.00");
		expect(roundDecimal("0.5", 8)).toBe("0.50000000");
	});
});

describe("exchangePreview", () => {
	it("is from × rate rounded to the target currency scale", () => {
		expect(exchangePreview("100.00", "6.96", 2)).toBe("696.00");
		expect(exchangePreview("33.33", "6.965", 2)).toBe("232.14"); // 232.14345
		expect(exchangePreview("1", "0.000000015", 8)).toBe("0.00000002");
		expect(exchangePreview("10", "1.5", 0)).toBe("15");
	});

	it("returns null while the inputs are incomplete", () => {
		expect(exchangePreview("", "6.96", 2)).toBeNull();
		expect(exchangePreview("100", "abc", 2)).toBeNull();
	});
});

describe("isPositiveDecimal", () => {
	it("accepts only amounts above zero", () => {
		expect(isPositiveDecimal("0.01")).toBe(true);
		expect(isPositiveDecimal("0.00")).toBe(false);
		expect(isPositiveDecimal("-1")).toBe(false);
	});
});

describe("checkAmount", () => {
	it("normalises a decimal comma to the API's dot", () => {
		expect(checkAmount("1250,5", 2)).toEqual({ ok: true, value: "1250.5" });
		expect(checkAmount(" 12.50 ", 2)).toEqual({ ok: true, value: "12.50" });
	});

	it("rejects more decimals than the currency scale", () => {
		const check = checkAmount("10.555", 2);
		expect(check.ok).toBe(false);
		if (!check.ok) expect(check.reason).toBe("scale");
		const yen = checkAmount("10.5", 0);
		expect(!yen.ok && yen.message).toBe("Esta divisa no admite decimales.");
		// Ceros a la derecha no cuentan como decimales de más.
		expect(checkAmount("10.500", 2).ok).toBe(true);
	});

	it("rejects empty, zero, signs, thousand separators and huge values", () => {
		expect(checkAmount("", 2)).toMatchObject({ ok: false, reason: "empty" });
		expect(checkAmount("0,00", 2)).toMatchObject({ ok: false, reason: "zero" });
		expect(checkAmount("-5", 2)).toMatchObject({
			ok: false,
			reason: "format",
		});
		expect(checkAmount("1.250,50", 2)).toMatchObject({
			ok: false,
			reason: "format",
		});
		expect(checkAmount("1000000000000000", 2)).toMatchObject({
			ok: false,
			reason: "large",
		});
	});

	it("only checks the shape when no currency is chosen yet", () => {
		expect(checkAmount("10.12345", undefined).ok).toBe(true);
		expect(
			checkAmount("1.1234567890123456789", undefined, { maxScale: 18 }),
		).toMatchObject({ ok: false, reason: "scale" });
	});
});

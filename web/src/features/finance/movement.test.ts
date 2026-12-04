import { describe, expect, it } from "vitest";
import {
	accountEffect,
	type Entry,
	movementTitle,
	summarizeMovement,
} from "./movement";

let n = 0;
function entry(partial: Partial<Entry>): Entry {
	n += 1;
	return {
		id: `e${n}`,
		ledger_account_id: `l${n}`,
		ledger_kind: "asset",
		side: "debit",
		amount: "10.00",
		currency: "USD",
		account_id: null,
		...partial,
	};
}

describe("summarizeMovement", () => {
	it("reads an income as + from the income account", () => {
		const tx = {
			entries: [
				entry({ account_id: "a", side: "debit", amount: "1200.00" }),
				entry({ ledger_kind: "income", side: "credit", amount: "1200.00" }),
			],
		};
		const summary = summarizeMovement(tx);
		expect(summary.result).toEqual({
			amount: "1200.00",
			currency: "USD",
			sign: 1,
		});
		expect(summary.in).toEqual([
			{ accountId: "a", amount: "1200.00", currency: "USD" },
		]);
	});

	it("reads an expense as − and its reversal as +", () => {
		const expense = summarizeMovement({
			entries: [
				entry({ ledger_kind: "expense", side: "debit", amount: "45.00" }),
				entry({ account_id: "a", side: "credit", amount: "45.00" }),
			],
		});
		expect(expense.result?.sign).toBe(-1);
		expect(expense.out[0]?.accountId).toBe("a");

		const reversal = summarizeMovement({
			entries: [
				entry({ ledger_kind: "expense", side: "credit", amount: "45.00" }),
				entry({ account_id: "a", side: "debit", amount: "45.00" }),
			],
		});
		expect(reversal.result?.sign).toBe(1);
	});

	it("keeps both currencies of an exchange apart and has no result", () => {
		const summary = summarizeMovement({
			entries: [
				entry({
					account_id: "bob",
					side: "debit",
					amount: "696.00",
					currency: "BOB",
				}),
				entry({
					ledger_kind: "conversion",
					side: "credit",
					amount: "696.00",
					currency: "BOB",
				}),
				entry({ ledger_kind: "conversion", side: "debit", amount: "100.00" }),
				entry({ account_id: "usd", side: "credit", amount: "100.00" }),
			],
		});
		expect(summary.result).toBeNull();
		expect(summary.out).toEqual([
			{ accountId: "usd", amount: "100.00", currency: "USD" },
		]);
		expect(summary.in).toEqual([
			{ accountId: "bob", amount: "696.00", currency: "BOB" },
		]);
	});
});

describe("accountEffect", () => {
	it("is + for the debit side and − for the credit side of that account", () => {
		const tx = {
			entries: [
				entry({ account_id: "to", side: "debit", amount: "50.00" }),
				entry({ account_id: "from", side: "credit", amount: "50.00" }),
			],
		};
		expect(accountEffect(tx, "to")).toEqual([
			{ amount: "50.00", currency: "USD", sign: 1 },
		]);
		expect(accountEffect(tx, "from")[0]?.sign).toBe(-1);
		expect(accountEffect(tx, "other")).toEqual([]);
	});
});

describe("movementTitle", () => {
	const label = (kind: string) => (kind === "reversal" ? "Reverso" : "Gasto");
	it("translates the API's reversal description and falls back to the kind", () => {
		expect(
			movementTitle(
				{ kind: "reversal", description: "Reversal: Cena duplicada" },
				label,
			),
		).toBe("Reverso de «Cena duplicada»");
		expect(movementTitle({ kind: "expense", description: null }, label)).toBe(
			"Gasto",
		);
		expect(
			movementTitle({ kind: "expense", description: "Hosting" }, label),
		).toBe("Hosting");
	});
});

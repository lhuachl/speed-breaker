import { describe, expect, it } from "vitest";
import {
	type MovementValues,
	occurredAt,
	parseTags,
	validateAccount,
	validateMovement,
} from "./validation";

const accounts = new Map([
	["usd", { id: "usd", currency: "USD", archived_at: null }],
	["usd2", { id: "usd2", currency: "USD", archived_at: null }],
	["bob", { id: "bob", currency: "BOB", archived_at: null }],
	["old", { id: "old", currency: "USD", archived_at: "2026-01-01T00:00:00Z" }],
]);
const scales: Record<string, number> = { USD: 2, BOB: 2, JPY: 0 };
const ctx = {
	accounts,
	scaleOf: (code: string) => scales[code],
	today: "2026-12-04",
	timeZone: "America/La_Paz",
};
const empty: MovementValues = {
	accountId: "",
	toAccountId: "",
	amount: "",
	rate: "",
	categoryId: "",
	date: "2026-12-04",
	description: "",
	note: "",
	tags: "",
};

describe("validateMovement", () => {
	it("builds an expense body with a normalised amount and no date for today", () => {
		const result = validateMovement(
			"gasto",
			{
				...empty,
				accountId: "usd",
				amount: "45,5",
				categoryId: "c1",
				tags: "a, b, a",
			},
			ctx,
		);
		expect(result).toEqual({
			ok: true,
			value: {
				tab: "gasto",
				body: {
					kind: "expense",
					account_id: "usd",
					amount: "45.5",
					category_id: "c1",
					tags: ["a", "b"],
				},
			},
		});
	});

	it("names the API fields so API errors land on the same inputs", () => {
		const result = validateMovement("cambio", { ...empty }, ctx);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(Object.keys(result.errors).sort()).toEqual([
				"from_account_id",
				"from_amount",
				"fx_rate",
				"to_account_id",
			]);
		}
	});

	it("checks the amount against the account currency scale", () => {
		const result = validateMovement(
			"ingreso",
			{ ...empty, accountId: "usd", amount: "10.123" },
			ctx,
		);
		expect(!result.ok && result.errors.amount).toMatch(/2 decimales/);
	});

	it("requires the same currency for transfers and different ones for exchanges", () => {
		const transfer = validateMovement(
			"transferencia",
			{ ...empty, accountId: "usd", toAccountId: "bob", amount: "10" },
			ctx,
		);
		expect(!transfer.ok && transfer.errors.to_account_id).toMatch(
			/Cambio de divisa/,
		);
		const exchange = validateMovement(
			"cambio",
			{
				...empty,
				accountId: "usd",
				toAccountId: "usd2",
				amount: "10",
				rate: "1",
			},
			ctx,
		);
		expect(!exchange.ok && exchange.errors.to_account_id).toMatch(
			/Transferencia/,
		);
	});

	it("builds an exchange with the typed rate", () => {
		const result = validateMovement(
			"cambio",
			{
				...empty,
				accountId: "usd",
				toAccountId: "bob",
				amount: "100",
				rate: "6,96",
			},
			ctx,
		);
		expect(result.ok && result.value.body).toMatchObject({
			from_account_id: "usd",
			to_account_id: "bob",
			from_amount: "100",
			fx_rate: "6.96",
		});
	});

	it("rejects archived accounts and future days", () => {
		const result = validateMovement(
			"gasto",
			{ ...empty, accountId: "old", amount: "1", date: "2026-12-05" },
			ctx,
		);
		expect(!result.ok && result.errors.account_id).toMatch(/archivada/);
		expect(!result.ok && result.errors.occurred_at).toMatch(/futura/);
	});
});

describe("occurredAt", () => {
	it("puts past days at local noon of the workspace zone", () => {
		expect(occurredAt("2026-11-30", "2026-12-04", "America/La_Paz")).toBe(
			"2026-11-30T16:00:00.000Z",
		);
		expect(
			occurredAt("2026-12-04", "2026-12-04", "America/La_Paz"),
		).toBeUndefined();
	});
});

describe("parseTags", () => {
	it("trims, drops empties and duplicates", () => {
		expect(parseTags(" diseño,, cliente A ,diseño ")).toEqual([
			"diseño",
			"cliente A",
		]);
	});
});

describe("validateAccount", () => {
	it("allows an account without opening balance", () => {
		expect(
			validateAccount(
				{ name: " Banco ", kind: "bank", currency: "USD", openingBalance: "" },
				(c) => scales[c],
			),
		).toEqual({
			ok: true,
			value: { name: "Banco", kind: "bank", currency: "USD" },
		});
	});

	it("explains that a zero opening balance is left empty", () => {
		const result = validateAccount(
			{ name: "Caja", kind: "cash", currency: "JPY", openingBalance: "0" },
			(c) => scales[c],
		);
		expect(!result.ok && result.errors.opening_balance).toMatch(/vacío/);
		const yen = validateAccount(
			{ name: "Caja", kind: "cash", currency: "JPY", openingBalance: "10.5" },
			(c) => scales[c],
		);
		expect(!yen.ok && yen.errors.opening_balance).toMatch(
			/no admite decimales/,
		);
	});

	it("requires name, kind and currency", () => {
		const result = validateAccount(
			{ name: "", kind: "", currency: "", openingBalance: "" },
			() => 2,
		);
		expect(!result.ok && Object.keys(result.errors).sort()).toEqual([
			"currency",
			"kind",
			"name",
		]);
	});
});

import type { Schema } from "@/lib/api/client";

export type Transaction = Schema<"TransactionView">;
export type Entry = Schema<"EntryView">;

export interface AccountFlow {
	accountId: string;
	amount: string;
	currency: string;
}

export interface MovementSummary {
	/**
	 * Efecto en ingresos o gastos (ingresos, gastos y sus reversos): el asiento
	 * de la cuenta de sistema con su signo. `null` en transferencias, cambios y
	 * saldos iniciales, que no son ingreso ni gasto (ADR 0003).
	 */
	result: { amount: string; currency: string; sign: 1 | -1 } | null;
	/** Lo que sale de cuentas del usuario (asientos al haber). */
	out: AccountFlow[];
	/** Lo que entra en cuentas del usuario (asientos al debe). */
	in: AccountFlow[];
}

/**
 * Lee una transacción desde sus asientos, sin sumar nada: cada importe viene
 * tal cual de un asiento, en su divisa.
 */
export function summarizeMovement(
	tx: Pick<Transaction, "entries">,
): MovementSummary {
	let result: MovementSummary["result"] = null;
	const out: AccountFlow[] = [];
	const into: AccountFlow[] = [];
	for (const entry of tx.entries) {
		if (entry.ledger_kind === "income" || entry.ledger_kind === "expense") {
			const credit = entry.side === "credit";
			// Ingresos: el haber suma. Gastos: el debe resta.
			const sign: 1 | -1 =
				entry.ledger_kind === "income" ? (credit ? 1 : -1) : credit ? 1 : -1;
			result = { amount: entry.amount, currency: entry.currency, sign };
			continue;
		}
		if (!entry.account_id) continue;
		const flow = {
			accountId: entry.account_id,
			amount: entry.amount,
			currency: entry.currency,
		};
		if (entry.side === "credit") out.push(flow);
		else into.push(flow);
	}
	return { result, out, in: into };
}

/**
 * Efecto de una transacción en una cuenta concreta: el debe entra (+) y el
 * haber sale (−), también en tarjetas y préstamos (pagar con la tarjeta sale de
 * ella; pagar la tarjeta entra en ella).
 */
export function accountEffect(
	tx: Pick<Transaction, "entries">,
	accountId: string,
): { amount: string; currency: string; sign: 1 | -1 }[] {
	return tx.entries
		.filter((entry) => entry.account_id === accountId)
		.map((entry) => ({
			amount: entry.amount,
			currency: entry.currency,
			sign: entry.side === "debit" ? 1 : -1,
		}));
}

const REVERSAL_PREFIX = "Reversal: ";

/**
 * Título para mostrar. La API describe los reversos como `"Reversal: <original>"`
 * (dato guardado, en inglés): la UI lo presenta como «Reverso de «…»».
 */
export function movementTitle(
	tx: Pick<Transaction, "kind" | "description">,
	kindLabel: (kind: string) => string,
): string {
	const text = tx.description?.trim();
	if (!text) return kindLabel(tx.kind);
	if (tx.kind === "reversal" && text.startsWith(REVERSAL_PREFIX)) {
		return `Reverso de «${text.slice(REVERSAL_PREFIX.length)}»`;
	}
	return text;
}

/** `"12.50"` con signo −1 → `"-12.50"`, para `formatAmount(…, { signDisplay })`. */
export function signed(amount: string, sign: 1 | -1): string {
	if (sign > 0) return amount;
	const text = amount.trim();
	return text.startsWith("-") ? text.slice(1) : `-${text}`;
}

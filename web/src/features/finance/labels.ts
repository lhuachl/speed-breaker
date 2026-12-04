import type { Schema } from "@/lib/api/client";

export type AccountKind = Schema<"AccountKind">;
export type TransactionKind = Schema<"TransactionKind">;
export type BudgetPeriod = Schema<"BudgetPeriod">;
export type CategoryKind = Schema<"CategoryKind">;
export type CurrencyKind = Schema<"CurrencyKind">;
export type LedgerKind = Schema<"LedgerKind">;

/** Tipos de cuenta en el orden del selector. `card` y `loan` son pasivos. */
export const ACCOUNT_KINDS: readonly {
	value: AccountKind;
	label: string;
	liability: boolean;
}[] = [
	{ value: "bank", label: "Banco", liability: false },
	{ value: "cash", label: "Efectivo", liability: false },
	{ value: "savings", label: "Ahorro", liability: false },
	{ value: "wallet", label: "Billetera", liability: false },
	{ value: "card", label: "Tarjeta de crédito", liability: true },
	{ value: "loan", label: "Préstamo", liability: true },
	{ value: "other", label: "Otra", liability: false },
];

export function accountKindLabel(kind: string): string {
	return ACCOUNT_KINDS.find((k) => k.value === kind)?.label ?? kind;
}

export const TRANSACTION_KIND_LABELS: Record<TransactionKind, string> = {
	income: "Ingreso",
	expense: "Gasto",
	transfer: "Transferencia",
	exchange: "Cambio de divisa",
	reversal: "Reverso",
	opening: "Saldo inicial",
};

export function transactionKindLabel(kind: string): string {
	return TRANSACTION_KIND_LABELS[kind as TransactionKind] ?? kind;
}

export const PERIOD_LABELS: Record<BudgetPeriod, string> = {
	weekly: "Semanal",
	monthly: "Mensual",
	yearly: "Anual",
};

export const CURRENCY_KIND_LABELS: Record<CurrencyKind, string> = {
	fiat: "Fiat",
	crypto: "Cripto",
	custom: "Propia",
	time: "Tiempo",
};

/** Cuentas contables de sistema (sin cuenta del usuario) en los asientos. */
export const LEDGER_KIND_LABELS: Record<LedgerKind, string> = {
	asset: "Activo",
	liability: "Pasivo",
	income: "Ingresos",
	expense: "Gastos",
	equity: "Patrimonio (saldos iniciales)",
	conversion: "Puente de conversión",
};

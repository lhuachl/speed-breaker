/**
 * Importes de dinero. La API los envía como cadenas decimales exactas
 * (`"1200.50"`) con los decimales de su divisa (ADR 0002). Nunca se pasan a
 * `number`: se formatean como cadena con `Intl.NumberFormat`, que trata las
 * cadenas como decimales exactos, y nunca se suman divisas distintas.
 */

const DECIMAL = /^[+-]?\d+(\.\d+)?$/;
const MINUS = "−";

export interface FormatAmountOptions {
	/** Decimales de la divisa (`CurrencyView.scale`). Sin él, los de la cadena. */
	scale?: number;
	/** `"exceptZero"` antepone `+` a los positivos (ingresos y gastos en listas). */
	signDisplay?: "auto" | "exceptZero" | "never";
	locale?: string;
}

/** Decimales de una cadena decimal: `"12.500"` → 3. */
export function decimalsOf(amount: string): number {
	const dot = amount.indexOf(".");
	return dot === -1 ? 0 : amount.length - dot - 1;
}

export function isDecimalString(value: string): boolean {
	return DECIMAL.test(value.trim());
}

/**
 * `"1200.5"` con escala 2 → `"1.200,50"`. Devuelve la cadena original si no es
 * un decimal válido: mejor mostrar el dato tal cual que inventar uno.
 */
export function formatAmount(
	amount: string,
	options: FormatAmountOptions = {},
): string {
	const value = amount.trim();
	if (!DECIMAL.test(value)) return amount;
	const scale = options.scale ?? decimalsOf(value);
	const formatter = new Intl.NumberFormat(options.locale ?? "es-ES", {
		minimumFractionDigits: scale,
		maximumFractionDigits: scale,
		useGrouping: "always",
		signDisplay: options.signDisplay ?? "auto",
		roundingMode: "halfExpand",
	});
	// Intl acepta cadenas decimales exactas (Intl.NumberFormat v3).
	const formatted = formatter.format(value as Intl.StringNumericLiteral);
	return formatted.replace("-", MINUS);
}

export interface Money {
	amount: string;
	currency: string;
}

/** `"12.50 USD"` (formato de `TransactionSummary.amounts`) → `{ amount, currency }`. */
export function parseMoney(text: string): Money | null {
	const match = /^\s*([+-]?\d+(?:\.\d+)?)\s+([A-Za-z0-9_-]+)\s*$/.exec(text);
	if (!match?.[1] || !match[2]) return null;
	return { amount: match[1], currency: match[2] };
}

/** `"1.200,00 USD"`. La divisa va como código: las propias (p. ej. `HRS`) no son ISO. */
export function formatMoney(
	money: Money,
	options: FormatAmountOptions = {},
): string {
	return `${formatAmount(money.amount, options)} ${money.currency}`;
}

/** Signo de una cadena decimal sin convertirla a número. */
export function signOf(amount: string): -1 | 0 | 1 {
	const value = amount.trim();
	if (!DECIMAL.test(value)) return 0;
	if (/^[+-]?0+(\.0+)?$/.test(value)) return 0;
	return value.startsWith("-") ? -1 : 1;
}

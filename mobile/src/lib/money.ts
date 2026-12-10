/**
 * Dinero: cadenas decimales exactas de la API (ADR 0002). Nunca se pasan a
 * `number` ni se suman divisas distintas.
 *
 * A diferencia de la web no se usa `Intl.NumberFormat`: Hermes convierte la
 * cadena a `number` al formatear y perdería precisión. Se formatea a mano.
 */

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;
const MINUS = "−";

export interface FormatAmountOptions {
	/** Decimales de la divisa (`CurrencyView.scale`). Sin él, los de la cadena. */
	scale?: number;
	/** `"exceptZero"` antepone `+` a los positivos. */
	signDisplay?: "auto" | "exceptZero";
}

export function decimalsOf(amount: string): number {
	const dot = amount.indexOf(".");
	return dot === -1 ? 0 : amount.length - dot - 1;
}

/**
 * `"1200.5"` con escala 2 → `"1.200,50"`; redondea la mitad alejándose de cero.
 * Lo que no es un decimal se devuelve tal cual.
 */
export function formatAmount(
	amount: string,
	options: FormatAmountOptions = {},
): string {
	const match = DECIMAL.exec(amount.trim());
	if (!match) return amount;
	const [, sign = "", whole = "0", fraction = ""] = match;
	const scale = options.scale ?? fraction.length;
	let units = BigInt(`${whole}${fraction.padEnd(scale, "0").slice(0, scale)}`);
	if ((fraction[scale] ?? "0") >= "5") units += BigInt(1);
	const text = units.toString().padStart(scale + 1, "0");
	const integer = text
		.slice(0, text.length - scale)
		.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
	const decimals = scale > 0 ? `,${text.slice(text.length - scale)}` : "";
	let prefix = "";
	if (units !== BigInt(0)) {
		if (sign === "-") prefix = MINUS;
		else if (options.signDisplay === "exceptZero") prefix = "+";
	}
	return `${prefix}${integer}${decimals}`;
}

/** Signo de una cadena decimal sin convertirla a número. */
export function signOf(amount: string): -1 | 0 | 1 {
	const match = DECIMAL.exec(amount.trim());
	if (!match || /^0*$/.test(`${match[2]}${match[3] ?? ""}`)) return 0;
	return match[1] === "-" ? -1 : 1;
}

export type AmountCheck =
	| { ok: true; value: string }
	| { ok: false; message: string };

const MAX_WHOLE_DIGITS = 14; // la API rechaza importes ≥ 10^15

/**
 * Lo que escribe la persona → la cadena que espera la API. Admite coma o punto
 * decimal, sin separadores de miles ni signo; `scale` son los decimales de la
 * divisa elegida.
 */
export function checkAmount(
	raw: string,
	scale: number | undefined,
): AmountCheck {
	const text = raw.replace(/\s/g, "");
	if (!text) return { ok: false, message: "Escribe un importe." };
	if (!/^\d+([.,]\d+)?$/.test(text)) {
		return {
			ok: false,
			message:
				"Escribe solo cifras y, si hace falta, una coma decimal: 1250,50.",
		};
	}
	const value = text.replace(",", ".");
	const [whole = "", fraction = ""] = value.split(".");
	if (signOf(value) !== 1) {
		return { ok: false, message: "El importe debe ser mayor que cero." };
	}
	if (whole.replace(/^0+/, "").length > MAX_WHOLE_DIGITS) {
		return { ok: false, message: "El importe es demasiado grande." };
	}
	if (scale !== undefined && fraction.replace(/0+$/, "").length > scale) {
		return {
			ok: false,
			message:
				scale === 0
					? "Esta divisa no admite decimales."
					: `Esta divisa admite como mucho ${scale} ${scale === 1 ? "decimal" : "decimales"}.`,
		};
	}
	return { ok: true, value };
}

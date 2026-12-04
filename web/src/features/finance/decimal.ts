/**
 * Aritmética decimal exacta para la vista previa de un cambio de divisa y para
 * validar importes antes de enviarlos. Trabaja con cadenas y `BigInt`, nunca
 * con `number`: `0.1 × 3` es `0.3`, no `0.30000000000000004`.
 *
 * La API es la que registra el importe definitivo (ADR 0002): esto solo
 * enseña qué saldrá, con la misma regla (redondeo a la escala de la divisa
 * destino, mitad alejándose de cero).
 */

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;

interface Parsed {
	negative: boolean;
	/** Dígitos sin punto: `"12.50"` → `1250n`. */
	digits: bigint;
	/** Decimales: `"12.50"` → 2. */
	exponent: number;
}

function parse(value: string): Parsed | null {
	const match = DECIMAL.exec(value.trim());
	if (!match) return null;
	const [, sign = "", whole = "0", fraction = ""] = match;
	return {
		negative: sign === "-",
		digits: BigInt(`${whole}${fraction}`),
		exponent: fraction.length,
	};
}

function render(negative: boolean, digits: bigint, scale: number): string {
	const text = digits.toString().padStart(scale + 1, "0");
	const whole = scale === 0 ? text : text.slice(0, -scale);
	const fraction = scale === 0 ? "" : `.${text.slice(-scale)}`;
	const sign = negative && digits !== 0n ? "-" : "";
	return `${sign}${whole}${fraction}`;
}

/** Redondea a `scale` decimales, mitad alejándose de cero (como la API). */
export function roundDecimal(value: string, scale: number): string | null {
	const parsed = parse(value);
	if (!parsed || scale < 0) return null;
	const { negative, digits, exponent } = parsed;
	if (exponent <= scale) {
		return render(negative, digits * 10n ** BigInt(scale - exponent), scale);
	}
	const divisor = 10n ** BigInt(exponent - scale);
	let quotient = digits / divisor;
	const remainder = digits % divisor;
	if (remainder * 2n >= divisor) quotient += 1n;
	return render(negative, quotient, scale);
}

/** Producto exacto de dos decimales: `"100.00" × "6.96"` → `"696.0000"`. */
export function multiplyDecimal(a: string, b: string): string | null {
	const x = parse(a);
	const y = parse(b);
	if (!x || !y) return null;
	const exponent = x.exponent + y.exponent;
	return render(x.negative !== y.negative, x.digits * y.digits, exponent);
}

/**
 * Importe de destino de un cambio: `from × rate` redondeado a la escala de la
 * divisa destino. Es una vista previa: el importe registrado lo calcula la API.
 */
export function exchangePreview(
	fromAmount: string,
	fxRate: string,
	targetScale: number,
): string | null {
	const product = multiplyDecimal(fromAmount, fxRate);
	return product === null ? null : roundDecimal(product, targetScale);
}

/** `true` si es un decimal estrictamente mayor que cero. */
export function isPositiveDecimal(value: string): boolean {
	const parsed = parse(value);
	return Boolean(parsed && !parsed.negative && parsed.digits > 0n);
}

/** Decimales de una cadena decimal sin ceros finales: `"12.50"` → 1. */
export function significantDecimals(value: string): number {
	const parsed = parse(value);
	if (!parsed) return 0;
	const fraction = value.trim().split(".")[1] ?? "";
	return fraction.replace(/0+$/, "").length;
}

const MAX_AMOUNT_DIGITS = 15; // la API rechaza importes ≥ 10^15

export type AmountCheck =
	| { ok: true; value: string }
	| {
			ok: false;
			reason: "empty" | "format" | "zero" | "scale" | "large";
			message: string;
	  };

/**
 * Valida lo que escribe la persona en un campo de importe y lo normaliza a la
 * cadena que espera la API: admite coma o punto decimal (`"12,5"` → `"12.5"`),
 * sin separadores de miles ni signo. `scale` son los decimales de la divisa;
 * sin divisa elegida, solo se valida la forma.
 */
export function checkAmount(
	raw: string,
	scale: number | undefined,
	options: { maxScale?: number } = {},
): AmountCheck {
	const text = raw.trim().replace(/\s/g, "");
	if (!text) {
		return { ok: false, reason: "empty", message: "Escribe un importe." };
	}
	if (!/^\d+([.,]\d+)?$/.test(text)) {
		return {
			ok: false,
			reason: "format",
			message:
				"Escribe solo cifras y, si hace falta, una coma decimal: 1250,50.",
		};
	}
	const value = text.replace(",", ".");
	if (!isPositiveDecimal(value)) {
		return {
			ok: false,
			reason: "zero",
			message: "El importe debe ser mayor que cero.",
		};
	}
	const whole = value.split(".")[0]?.replace(/^0+/, "") ?? "";
	if (whole.length > MAX_AMOUNT_DIGITS - 1) {
		return {
			ok: false,
			reason: "large",
			message: "El importe es demasiado grande.",
		};
	}
	const limit = scale ?? options.maxScale;
	if (limit !== undefined && significantDecimals(value) > limit) {
		return {
			ok: false,
			reason: "scale",
			message:
				limit === 0
					? "Esta divisa no admite decimales."
					: `Esta divisa admite como mucho ${limit} ${limit === 1 ? "decimal" : "decimales"}.`,
		};
	}
	return { ok: true, value };
}

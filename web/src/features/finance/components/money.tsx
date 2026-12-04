import { useCallback } from "react";
import { useCurrencies } from "@/hooks/use-currencies";
import { decimalsOf, formatAmount } from "@/lib/money";
import { cn } from "@/lib/utils";
import { signed } from "../movement";

/**
 * Formateo de importes con la escala de su divisa (`useCurrencies().byCode`).
 * Sin la divisa en caché se usan los decimales de la cadena: nunca se inventa.
 */
export function useMoney(ws: string) {
	const currencies = useCurrencies(ws);
	const scaleOf = useCallback(
		(currency: string, amount = "") =>
			currencies.byCode.get(currency)?.scale ?? decimalsOf(amount),
		[currencies.byCode],
	);
	const format = useCallback(
		(amount: string, currency: string, sign?: 1 | -1) =>
			formatAmount(sign ? signed(amount, sign) : amount, {
				scale: scaleOf(currency, amount),
				signDisplay: sign ? "exceptZero" : "auto",
			}),
		[scaleOf],
	);
	return { format, scaleOf, currencies };
}

export type Tone = "income" | "expense" | "neutral" | "reversal" | "muted";

export const TONE_CLASS: Record<Tone, string> = {
	income: "text-ink-verde",
	expense: "text-ink-fucsia",
	reversal: "text-ink-fucsia",
	neutral: "text-ink-cian",
	muted: "text-paper-2",
};

/** Importe con su código de divisa al lado (las propias, como HRS, no son ISO). */
export function MoneyText({
	text,
	currency,
	tone = "muted",
	struck = false,
	className,
}: {
	text: string;
	currency: string;
	tone?: Tone;
	struck?: boolean;
	className?: string;
}) {
	return (
		<span
			className={cn(
				"tabular font-semibold whitespace-nowrap",
				struck
					? "text-paper-4 line-through decoration-ink-fucsia decoration-2"
					: TONE_CLASS[tone],
				className,
			)}
		>
			{text} <span className="text-[0.85em]">{currency}</span>
		</span>
	);
}

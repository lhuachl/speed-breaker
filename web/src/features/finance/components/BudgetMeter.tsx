import { TriangleAlertIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BudgetStatus } from "../hooks";

/** Proporción para dibujar la barra (no se muestra ni se suma). */
function ratio(spent: string, amount: string): number {
	const a = Number.parseFloat(amount);
	const s = Number.parseFloat(spent);
	if (!(a > 0) || !(s > 0)) return 0;
	return s / a;
}

/**
 * Medidor de un presupuesto: amarillo mientras queda margen, naranja (aviso,
 * con icono y texto) si se excedió. La pista es un paso más oscuro.
 */
export function BudgetMeter({
	status,
	format,
}: {
	status: BudgetStatus;
	format: (amount: string, currency: string) => string;
}) {
	const { budget, spent, remaining, exceeded } = status;
	const share = ratio(spent, budget.amount);
	const width = Math.min(1, share) * 100;
	return (
		<div className="flex flex-col gap-1.5">
			{/* biome-ignore lint/a11y/useSemanticElements: <meter> no se puede pintar con las tintas del mundo en todos los navegadores */}
			<div
				className="relative h-3 bg-well"
				role="meter"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(share * 100)}
				aria-label={`Gastado ${format(spent, budget.currency)} de ${format(budget.amount, budget.currency)} ${budget.currency}`}
			>
				<span
					className={cn(
						"absolute inset-y-0 left-0",
						exceeded ? "bg-ink-naranja" : "bg-ink-amarillo",
					)}
					style={{ width: `${width}%` }}
				/>
			</div>
			<p className="tabular flex flex-wrap items-center justify-between gap-x-3 text-[13px]">
				<span className="text-paper-2">
					{format(spent, budget.currency)} de{" "}
					{format(budget.amount, budget.currency)} {budget.currency}
				</span>
				{exceeded ? (
					<span className="inline-flex items-center gap-1 font-semibold text-ink-naranja">
						<TriangleAlertIcon aria-hidden="true" className="size-3.5" />
						Excedido en {format(remaining.replace(/^-/, ""), budget.currency)}
					</span>
				) : (
					<span className="font-semibold text-paper">
						Quedan {format(remaining, budget.currency)}
					</span>
				)}
			</p>
		</div>
	);
}

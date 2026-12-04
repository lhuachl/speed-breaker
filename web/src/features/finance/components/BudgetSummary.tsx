import { useId } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { useBudgetStatuses, useBudgets, useCategories } from "../hooks";
import { PERIOD_LABELS } from "../labels";
import { periodRange } from "../period";
import { financeRoutes } from "../routes";
import { BudgetMeter } from "./BudgetMeter";
import { useMoney } from "./money";

/** Presupuestos del periodo actual en el resumen: gastado, restante o excedido. */
export function BudgetSummary({
	ws,
	timeZone,
	writable,
}: {
	ws: string;
	timeZone: string;
	writable: boolean;
}) {
	const id = useId();
	const budgets = useBudgets(ws);
	const statuses = useBudgetStatuses(ws, budgets.data ?? []);
	const categories = useCategories(ws);
	const { format } = useMoney(ws);
	const names = new Map((categories.data ?? []).map((c) => [c.id, c.name]));

	return (
		<section
			aria-labelledby={`${id}-title`}
			className="border border-rule p-[18px]"
		>
			<div className="mb-4 flex items-baseline justify-between gap-3">
				<h2 id={`${id}-title`} className="display text-[30px] leading-none">
					Presupuestos
				</h2>
				<a
					href={financeRoutes.budgets(ws)}
					className="text-[13px] font-semibold text-paper-2 underline hover:text-paper"
				>
					{writable ? "Gestionar" : "Ver todos"}
				</a>
			</div>
			{budgets.isLoading ? (
				<Skeleton className="h-24 w-full" />
			) : budgets.error ? (
				<ErrorNotice error={budgets.error} onRetry={() => budgets.refetch()} />
			) : (budgets.data ?? []).length === 0 ? (
				<p className="text-[13px] text-paper-3">
					Sin presupuestos. Ponle un tope mensual a una categoría de gastos y
					aquí verás cuánto queda.
				</p>
			) : (
				<ul className="flex flex-col gap-4">
					{(budgets.data ?? []).map((budget, index) => {
						const status = statuses[index];
						return (
							<li key={budget.id} className="flex flex-col gap-1.5">
								<p className="flex flex-wrap items-baseline justify-between gap-x-3">
									<span className="font-semibold">
										{names.get(budget.category_id) ?? "Categoría borrada"}
									</span>
									<span className="text-[12px] text-paper-4">
										{PERIOD_LABELS[budget.period]}
										{status?.data
											? ` · ${periodRange(status.data.period_start, status.data.period_end, status.data.timezone)}`
											: ""}
									</span>
								</p>
								{status?.data ? (
									<BudgetMeter status={status.data} format={format} />
								) : status?.error ? (
									<ErrorNotice
										error={status.error}
										onRetry={() => status.refetch()}
									/>
								) : (
									<Skeleton className="h-8 w-full" />
								)}
							</li>
						);
					})}
				</ul>
			)}
			<span className="sr-only">Periodos en {timeZone}</span>
		</section>
	);
}

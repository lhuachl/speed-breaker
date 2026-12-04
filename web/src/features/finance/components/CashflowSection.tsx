import { useId, useMemo, useState } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { signOf } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useCashflow, useMonthlyCashflow } from "../hooks";
import { lastMonths } from "../period";
import { CashflowChart } from "./CashflowChart";
import { useMoney } from "./money";

/**
 * Flujo de caja de los últimos 12 meses en días locales del workspace: un
 * total del periodo (una petición) y una petición por mes para el gráfico.
 * Una pestaña por divisa: nunca se mezclan.
 */
export function CashflowSection({
	ws,
	today,
	timeZone,
}: {
	ws: string;
	today: string;
	timeZone: string;
}) {
	const id = useId();
	const months = useMemo(() => lastMonths(today), [today]);
	const first = months[0]?.from ?? today;
	const total = useCashflow(ws, first, today);
	const monthly = useMonthlyCashflow(ws, months);
	const { format } = useMoney(ws);
	const lines = total.data?.currencies ?? [];
	const [chosen, setChosen] = useState<string | null>(null);
	const currency =
		chosen && lines.some((l) => l.currency === chosen)
			? chosen
			: (lines[0]?.currency ?? "");

	const loadingMonths = monthly.some((q) => q.isLoading);
	const monthError = monthly.find((q) => q.error)?.error;

	return (
		<section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
			<div className="flex flex-wrap items-end gap-x-4 gap-y-1">
				<h2
					id={`${id}-title`}
					className="display text-[40px] leading-none sm:text-[48px]"
				>
					Flujo de caja
				</h2>
				<p className="pb-1 text-[13px] text-paper-3">
					Últimos 12 meses · días de {timeZone.replaceAll("_", " ")} · sin
					transferencias ni cambios
				</p>
			</div>

			{total.isLoading ? (
				<Skeleton className="h-[300px] w-full" />
			) : total.error ? (
				<ErrorNotice
					error={total.error}
					scope="finance.read"
					onRetry={() => total.refetch()}
				/>
			) : lines.length === 0 ? (
				<p className="max-w-[60ch] text-paper-3">
					Sin ingresos ni gastos en los últimos 12 meses. Registra un ingreso o
					un gasto y aquí verás cada mes en su tinta.
				</p>
			) : (
				<Tabs value={currency} onValueChange={setChosen}>
					{lines.length > 1 ? (
						<TabsList aria-label="Divisa del flujo de caja">
							{lines.map((line) => (
								<TabsTrigger key={line.currency} value={line.currency}>
									{line.currency}
								</TabsTrigger>
							))}
						</TabsList>
					) : null}
					{lines.map((line) => (
						<TabsContent
							key={line.currency}
							value={line.currency}
							className="flex flex-col gap-6"
						>
							<dl className="grid grid-cols-3 gap-4 border-y border-rule py-4">
								<div>
									<dt className="label-caps">Ingresos</dt>
									<dd className="display tabular mt-1 text-[28px] leading-none text-ink-verde sm:text-[40px]">
										{format(line.income, line.currency, 1)}
									</dd>
								</div>
								<div>
									<dt className="label-caps">Gastos</dt>
									<dd className="display tabular mt-1 text-[28px] leading-none text-ink-fucsia sm:text-[40px]">
										{format(line.expense, line.currency, -1)}
									</dd>
								</div>
								<div>
									<dt className="label-caps">Neto {line.currency}</dt>
									<dd
										className={cn(
											"display tabular mt-1 text-[28px] leading-none sm:text-[40px]",
											signOf(line.net) < 0 ? "text-ink-fucsia" : "text-paper",
										)}
									>
										{format(line.net, line.currency)}
									</dd>
								</div>
							</dl>
							{loadingMonths ? (
								<Skeleton className="h-[260px] w-full" />
							) : monthError ? (
								<ErrorNotice
									error={monthError}
									onRetry={() => {
										for (const q of monthly) if (q.error) void q.refetch();
									}}
								/>
							) : (
								<CashflowChart
									currency={line.currency}
									format={(amount, sign) => format(amount, line.currency, sign)}
									months={months.map((m, index) => {
										const found = monthly[index]?.data?.currencies.find(
											(c) => c.currency === line.currency,
										);
										return {
											key: m.key,
											income: found?.income ?? "0",
											expense: found?.expense ?? "0",
											net: found?.net ?? "0",
										};
									})}
								/>
							)}
						</TabsContent>
					))}
				</Tabs>
			)}
		</section>
	);
}

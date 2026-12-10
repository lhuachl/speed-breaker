import { useId, useMemo, useState } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { signOf } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useMonthlyCashflow } from "../hooks";
import { lastMonths } from "../period";
import { CashflowChart } from "./CashflowChart";
import { useMoney } from "./money";

/**
 * Flujo de caja de los últimos 12 meses en meses locales del workspace: una
 * petición trae los totales del periodo y cada mes. Una pestaña por divisa:
 * nunca se mezclan.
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
	const series = useMonthlyCashflow(
		ws,
		months[0]?.key ?? "",
		months.at(-1)?.key ?? "",
	);
	const { format } = useMoney(ws);
	const lines = series.data?.totals ?? [];
	const [chosen, setChosen] = useState<string | null>(null);
	const currency =
		chosen && lines.some((l) => l.currency === chosen)
			? chosen
			: (lines[0]?.currency ?? "");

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

			{series.isLoading ? (
				<Skeleton className="h-[300px] w-full" />
			) : series.error ? (
				<ErrorNotice
					error={series.error}
					scope="finance.read"
					onRetry={() => series.refetch()}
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
							<CashflowChart
								currency={line.currency}
								format={(amount, sign) => format(amount, line.currency, sign)}
								months={(series.data?.months ?? []).map((month) => {
									const found = month.currencies.find(
										(c) => c.currency === line.currency,
									);
									return {
										key: month.month,
										income: found?.income ?? "0",
										expense: found?.expense ?? "0",
										net: found?.net ?? "0",
									};
								})}
							/>
						</TabsContent>
					))}
				</Tabs>
			)}
		</section>
	);
}

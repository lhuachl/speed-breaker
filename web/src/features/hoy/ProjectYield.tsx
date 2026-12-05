import { useQuery } from "@tanstack/react-query";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrencies } from "@/hooks/use-currencies";
import type { Project } from "@/hooks/use-projects";
import { api, unwrap } from "@/lib/api/client";
import { decimalsOf, formatAmount, parseMoney, signOf } from "@/lib/money";
import { qk } from "@/lib/query";
import { routes } from "@/lib/routes";
import { addDays } from "@/lib/time";
import { localizeDescription } from "@/lib/transactions";
import { bindSeparators, cn } from "@/lib/utils";

interface ProjectYieldProps {
	ws: string;
	project: Project;
	today: string;
	/** Por qué se eligió: temporizador en marcha o proyecto más trabajado. */
	reason: "running" | "most-worked" | "first";
}

const REASONS = {
	running: "Proyecto del temporizador en marcha",
	"most-worked": "El proyecto con más horas esta semana",
	first: "Tu primer proyecto activo",
};

/**
 * «<Proyecto> rinde»: neto por hora de los últimos 12 meses (`GET
 * /analytics/projects/{id}/economics` con la misma ventana para dinero y
 * horas) y sus transacciones vinculadas, con las revertidas tachadas.
 */
export function ProjectYield({
	ws,
	project,
	today,
	reason,
}: ProjectYieldProps) {
	const from = addDays(today, -365);
	const currencies = useCurrencies(ws);

	const economics = useQuery({
		queryKey: qk.economics(ws, project.id, from, today),
		queryFn: () =>
			unwrap(
				api.GET(
					"/workspaces/{workspace_id}/analytics/projects/{project_id}/economics",
					{
						params: {
							path: { workspace_id: ws, project_id: project.id },
							query: { from, to: today },
						},
					},
				),
			),
	});

	const linked = useQuery({
		queryKey: qk.projectTransactions(ws, project.id),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/projects/{id}/transactions", {
					params: {
						path: { workspace_id: ws, id: project.id },
						query: { limit: 6 },
					},
				}),
			),
	});

	const scaleOf = (code: string, amount: string) =>
		currencies.byCode.get(code)?.scale ?? decimalsOf(amount);

	const rateCurrency = project.hourly_rate?.currency;
	const lines = economics.data?.currencies ?? [];
	const headline = lines.find((l) => l.currency === rateCurrency) ?? lines[0];

	return (
		<section
			aria-labelledby="yield-title"
			className="border border-rule p-[18px]"
		>
			<h2
				id="yield-title"
				className="display mb-3 flex items-center gap-3 text-[30px] leading-none"
			>
				<ProjectInk project={project} className="size-4" />
				<span className="line-clamp-2 min-w-0 pt-1 leading-[1.12] break-words">
					{bindSeparators(project.name)} rinde
				</span>
			</h2>
			<p className="sr-only">{REASONS[reason]}.</p>

			{economics.isLoading ? (
				<Skeleton className="h-[70px] w-56" />
			) : economics.error ? (
				<ErrorNotice
					error={economics.error}
					scope="hoy.economics"
					onRetry={() => economics.refetch()}
				/>
			) : headline?.net_per_hour ? (
				<p className="flex flex-wrap items-baseline gap-x-2">
					<span
						className={cn(
							"display tabular text-[64px] leading-[0.9] sm:text-[76px]",
							signOf(headline.net_per_hour) < 0
								? "text-ink-fucsia"
								: "text-ink-verde",
						)}
						data-testid="net-per-hour"
					>
						{formatAmount(headline.net_per_hour, {
							scale: scaleOf(headline.currency, headline.net_per_hour),
						})}
					</span>
					<span className="font-semibold text-paper-3">
						{headline.currency} por hora neta
					</span>
				</p>
			) : (
				<p className="text-sm text-paper-3">
					{lines.length === 0
						? "Aún no hay ingresos ni gastos vinculados a este proyecto. Vincúlalos desde Finanzas y aquí verás cuánto te rinde cada hora."
						: "Sin horas registradas en los últimos 12 meses: no hay neto por hora que calcular."}
				</p>
			)}

			{economics.data ? (
				<p className="mt-2 text-xs text-paper-4">
					Últimos 12 meses · {formatAmount(economics.data.hours.total_hours)} h
					{economics.data.labor_value
						? ` · valen ${formatAmount(economics.data.labor_value.total, {
								scale: scaleOf(
									economics.data.labor_value.currency,
									economics.data.labor_value.total,
								),
							})} ${economics.data.labor_value.currency} a tu tarifa`
						: " · sin tarifa"}
					{lines.length > 1 ? ` · ${lines.length} divisas, sin sumarse` : ""}
				</p>
			) : null}

			{linked.data && linked.data.data.length > 0 ? (
				<table className="mt-4 w-full border-collapse text-sm">
					<caption className="sr-only">
						Transacciones vinculadas a {project.name}
					</caption>
					<tbody>
						{linked.data.data.map((link) => {
							const tx = link.transaction;
							const reversed = tx.status === "reversed";
							const money = tx.amounts[0] ? parseMoney(tx.amounts[0]) : null;
							const sign =
								tx.kind === "expense" ? "-" : tx.kind === "income" ? "+" : "";
							const amount = money
								? `${formatAmount(`${sign === "-" ? "-" : ""}${money.amount}`, {
										scale: scaleOf(money.currency, money.amount),
										signDisplay: sign ? "exceptZero" : "auto",
									})} ${money.currency}`
								: tx.amounts.join(" · ");
							return (
								<tr key={tx.id} className="border-b border-rule-soft">
									<td
										className={cn(
											"py-2 pr-2 font-semibold",
											reversed &&
												"text-paper-4 line-through decoration-ink-fucsia decoration-2",
										)}
									>
										{localizeDescription(tx.kind, tx.title) ?? tx.title}
										{reversed ? (
											<span className="sr-only"> (revertida)</span>
										) : null}
									</td>
									<td
										className={cn(
											"tabular py-2 text-right font-semibold whitespace-nowrap",
											reversed
												? "text-paper-4 line-through decoration-ink-fucsia decoration-2"
												: tx.kind === "income"
													? "text-ink-verde"
													: tx.kind === "expense"
														? "text-ink-fucsia"
														: "text-paper-2",
										)}
									>
										{amount}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			) : null}

			<a
				href={routes.project(ws, project.id)}
				className="mt-4 inline-block text-[13px] font-semibold text-paper-2 underline hover:text-paper"
			>
				Ver el proyecto
			</a>
		</section>
	);
}

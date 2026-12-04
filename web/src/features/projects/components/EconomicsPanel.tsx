import { useId, useState } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrencies } from "@/hooks/use-currencies";
import type { Project } from "@/hooks/use-projects";
import { decimalsOf, formatAmount, signOf } from "@/lib/money";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useEconomics } from "../hooks";

export type ProjectTab =
	| "tareas"
	| "rentabilidad"
	| "transacciones"
	| "tiempo"
	| "paginas";

type Preset = "month" | "90" | "365" | "custom";

/** Días entre dos fechas `YYYY-MM-DD`, ambos incluidos. */
export function inclusiveDays(from: string, to: string): number {
	const a = Date.parse(`${from}T00:00:00Z`);
	const b = Date.parse(`${to}T00:00:00Z`);
	return Math.round((b - a) / 86_400_000) + 1;
}

function presetRange(preset: Exclude<Preset, "custom">, today: string) {
	if (preset === "month") return { from: `${today.slice(0, 8)}01`, to: today };
	const days = preset === "90" ? 89 : 365;
	return { from: addDays(today, -days), to: today };
}

const PRESETS: [Exclude<Preset, "custom">, string][] = [
	["month", "Este mes"],
	["90", "Últimos 90 días"],
	["365", "Últimos 12 meses"],
];

interface EconomicsPanelProps {
	ws: string;
	project: Project;
	today: string;
	timeZone: string;
	writable: boolean;
	onNavigate: (tab: ProjectTab) => void;
	onEditRate: () => void;
}

/**
 * Rentabilidad del proyecto en un periodo de días locales del workspace: por
 * divisa (nunca sumadas), ingresos, gastos, neto y neto por hora; las horas
 * y su valor a la tarifa. Cada cifra enlaza a su origen.
 */
export function EconomicsPanel({
	ws,
	project,
	today,
	timeZone,
	writable,
	onNavigate,
	onEditRate,
}: EconomicsPanelProps) {
	const id = useId();
	const currencies = useCurrencies(ws);
	const [preset, setPreset] = useState<Preset>("365");
	const initial = presetRange("365", today);
	const [from, setFrom] = useState(initial.from);
	const [to, setTo] = useState(initial.to);
	const [draft, setDraft] = useState(initial);
	const [rangeError, setRangeError] = useState<string | undefined>();
	const economics = useEconomics(ws, project.id, from, to);

	const choose = (next: Exclude<Preset, "custom">) => {
		const range = presetRange(next, today);
		setPreset(next);
		setFrom(range.from);
		setTo(range.to);
		setDraft(range);
		setRangeError(undefined);
	};

	const applyCustom = () => {
		if (!draft.from || !draft.to) return setRangeError("Elige las dos fechas.");
		if (draft.to < draft.from)
			return setRangeError(
				"La fecha final debe ser igual o posterior a la inicial.",
			);
		if (inclusiveDays(draft.from, draft.to) > 366)
			return setRangeError("El periodo no puede pasar de 366 días.");
		setRangeError(undefined);
		setPreset("custom");
		setFrom(draft.from);
		setTo(draft.to);
	};

	const scaleOf = (code: string, amount: string) =>
		currencies.byCode.get(code)?.scale ?? decimalsOf(amount);
	const money = (amount: string, code: string, sign = false) =>
		`${formatAmount(amount, { scale: scaleOf(code, amount), signDisplay: sign ? "exceptZero" : "auto" })} ${code}`;

	const data = economics.data;
	const lines = data?.currencies ?? [];

	return (
		<section aria-labelledby="economics-title" className="flex flex-col gap-6">
			<div className="flex flex-wrap items-end justify-between gap-4">
				<h2 id="economics-title" className="display text-[40px] leading-none">
					Rentabilidad
				</h2>
				<p className="text-[13px] text-paper-4">
					Días cortados en {data?.timezone ?? timeZone}
				</p>
			</div>

			<fieldset className="flex flex-col gap-3 border-y border-rule py-4">
				<legend className="sr-only">Periodo</legend>
				<div className="flex flex-wrap gap-1">
					{PRESETS.map(([value, label]) => (
						<button
							key={value}
							type="button"
							aria-pressed={preset === value}
							onClick={() => choose(value)}
							className={cn(
								"h-9 px-3 text-sm font-semibold",
								preset === value
									? "bg-ink-amarillo text-ground"
									: "border border-rule text-paper-3 hover:text-paper",
							)}
						>
							{label}
						</button>
					))}
				</div>
				<div className="flex flex-wrap items-end gap-3">
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-from`}>Desde</Label>
						<Input
							id={`${id}-from`}
							type="date"
							value={draft.from}
							max={draft.to || undefined}
							onChange={(e) => setDraft({ ...draft, from: e.target.value })}
							className="w-[11rem]"
							aria-describedby={`${id}-range-msg`}
						/>
					</div>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-to`}>Hasta</Label>
						<Input
							id={`${id}-to`}
							type="date"
							value={draft.to}
							min={draft.from || undefined}
							onChange={(e) => setDraft({ ...draft, to: e.target.value })}
							className="w-[11rem]"
							aria-describedby={`${id}-range-msg`}
						/>
					</div>
					<Button variant="outline" onClick={applyCustom}>
						Ver periodo
					</Button>
				</div>
				<FieldMessage
					id={`${id}-range-msg`}
					error={rangeError}
					hint="Hasta 366 días. Dinero y horas se cuentan en el mismo periodo."
				/>
			</fieldset>

			{economics.error ? (
				<ErrorNotice
					error={economics.error}
					scope="projects.economics"
					onRetry={() => economics.refetch()}
				/>
			) : !data ? (
				<div
					className="flex flex-col gap-3"
					role="status"
					aria-label="Cargando la rentabilidad"
				>
					<Skeleton className="h-[90px] w-72" />
					<Skeleton className="h-32 w-full" />
				</div>
			) : (
				<div
					className={cn(
						"flex flex-col gap-8",
						economics.isFetching && "opacity-70",
					)}
				>
					{lines.length === 0 ? (
						<div className="flex flex-col gap-2 border border-rule p-5">
							<p className="font-semibold">
								Sin ingresos ni gastos vinculados en este periodo.
							</p>
							<p className="max-w-[62ch] text-paper-3">
								Vincula las transacciones de Finanzas que pertenecen a este
								proyecto y aquí verás el neto y cuánto te rinde cada hora.
							</p>
							<Button
								variant="link"
								className="self-start"
								onClick={() => onNavigate("transacciones")}
							>
								Ir a Transacciones vinculadas
							</Button>
						</div>
					) : (
						<div className="flex flex-col gap-8">
							<div className="flex flex-wrap gap-x-12 gap-y-6">
								{lines.map((line) => (
									<div key={line.currency} className="flex flex-col gap-1">
										{line.net_per_hour ? (
											<p className="flex flex-wrap items-baseline gap-x-2">
												<span
													data-testid={`net-per-hour-${line.currency}`}
													className={cn(
														"display tabular text-[72px] leading-[0.9] sm:text-[96px]",
														signOf(line.net_per_hour) < 0
															? "text-ink-fucsia"
															: "text-ink-verde",
													)}
												>
													{formatAmount(line.net_per_hour, {
														scale: scaleOf(line.currency, line.net_per_hour),
													})}
												</span>
												<span className="font-semibold text-paper-3">
													{line.currency} por hora neta
												</span>
											</p>
										) : (
											<p className="max-w-[40ch] text-paper-3">
												Sin horas en este periodo: no hay neto por hora en{" "}
												{line.currency}.
											</p>
										)}
									</div>
								))}
							</div>

							<table className="w-full max-w-4xl border-collapse text-sm">
								<caption className="sr-only">
									Ingresos, gastos y neto por divisa. Las divisas no se suman
									entre sí.
								</caption>
								<thead>
									<tr className="border-b border-rule text-left">
										<th scope="col" className="label-caps py-2 pr-2">
											Divisa
										</th>
										<th scope="col" className="label-caps px-2 py-2 text-right">
											Ingresos
										</th>
										<th scope="col" className="label-caps px-2 py-2 text-right">
											Gastos
										</th>
										<th scope="col" className="label-caps px-2 py-2 text-right">
											Neto
										</th>
										<th
											scope="col"
											className="label-caps hidden py-2 pl-2 text-right sm:table-cell"
										>
											Neto por hora
										</th>
									</tr>
								</thead>
								<tbody>
									{lines.map((line) => (
										<tr
											key={line.currency}
											className="border-b border-rule-soft"
										>
											<th
												scope="row"
												className="py-3 pr-2 text-left font-extrabold"
											>
												{line.currency}
											</th>
											<td className="tabular px-2 py-3 text-right">
												<SourceLink
													onClick={() => onNavigate("transacciones")}
													className="text-ink-verde"
												>
													{money(line.income, line.currency, true)}
												</SourceLink>
											</td>
											<td className="tabular px-2 py-3 text-right">
												<SourceLink
													onClick={() => onNavigate("transacciones")}
													className="text-ink-fucsia"
												>
													{signOf(line.expense) > 0
														? money(`-${line.expense}`, line.currency, true)
														: money(line.expense, line.currency)}
												</SourceLink>
											</td>
											<td className="tabular px-2 py-3 text-right font-semibold">
												{money(line.net, line.currency, true)}
											</td>
											<td className="tabular hidden py-3 pl-2 text-right sm:table-cell">
												{line.net_per_hour
													? money(line.net_per_hour, line.currency)
													: "—"}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}

					<dl className="grid max-w-4xl grid-cols-1 gap-px border border-rule bg-rule sm:grid-cols-3">
						<Figure label="Horas registradas">
							<SourceLink onClick={() => onNavigate("tiempo")}>
								{formatAmount(data.hours.total_hours)} h
							</SourceLink>
							<span className="block text-[12px] text-paper-4">
								del {formatDay(data.hours_from)} al {formatDay(data.hours_to)}
							</span>
						</Figure>
						<Figure label="Facturables">
							<SourceLink onClick={() => onNavigate("tiempo")}>
								{formatAmount(data.hours.billable_hours)} h
							</SourceLink>
						</Figure>
						<Figure label="Valor a tu tarifa">
							{data.labor_value ? (
								<>
									<span className="tabular">
										{money(data.labor_value.total, data.labor_value.currency)}
									</span>
									<span className="block text-[12px] text-paper-4">
										{money(
											data.labor_value.billable,
											data.labor_value.currency,
										)}{" "}
										facturables ·{" "}
										{money(
											data.labor_value.hourly_rate,
											data.labor_value.currency,
										)}
										/h
									</span>
								</>
							) : (
								<>
									<span className="text-paper-3">Sin tarifa</span>
									{writable ? (
										<Button
											variant="link"
											className="block text-xs"
											onClick={onEditRate}
										>
											Añadir una tarifa
										</Button>
									) : null}
								</>
							)}
						</Figure>
					</dl>

					<p className="text-[13px] text-paper-4">
						<SourceLink
							onClick={() => onNavigate("transacciones")}
							className="text-paper-3"
						>
							{data.transactions_counted}{" "}
							{data.transactions_counted === 1
								? "transacción sumada"
								: "transacciones sumadas"}
						</SourceLink>
						{data.transactions_reversed > 0
							? ` · ${data.transactions_reversed} ${data.transactions_reversed === 1 ? "revertida, excluida" : "revertidas, excluidas"}`
							: ""}
						{lines.length > 1
							? " · cada divisa por separado, sin convertir"
							: ""}
					</p>
				</div>
			)}
		</section>
	);
}

function formatDay(day: string): string {
	const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
	return new Intl.DateTimeFormat("es-ES", {
		timeZone: "UTC",
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(new Date(Date.UTC(y, m - 1, d)));
}

function Figure({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex flex-col gap-1 bg-ground p-4">
			<dt className="label-caps">{label}</dt>
			<dd className="text-lg font-semibold">{children}</dd>
		</div>
	);
}

function SourceLink({
	children,
	onClick,
	className,
}: {
	children: React.ReactNode;
	onClick: () => void;
	className?: string;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"tabular font-semibold underline decoration-1 underline-offset-[3px] hover:decoration-2",
				className,
			)}
		>
			{children}
		</button>
	);
}

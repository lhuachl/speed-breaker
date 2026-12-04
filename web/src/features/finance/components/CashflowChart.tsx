import { useId, useState } from "react";
import { formatAmount } from "@/lib/money";
import { cn } from "@/lib/utils";
import { monthLabel } from "../period";

export interface CashflowMonth {
	key: string;
	income: string;
	expense: string;
	net: string;
}

const HALF = 112; // px por encima y por debajo de la base

/**
 * Altura en píxeles. Es la única conversión a `number` de la pantalla: sirve
 * para dibujar, nunca para mostrar ni sumar dinero.
 */
function px(amount: string, max: number): number {
	const value = Math.abs(Number.parseFloat(amount) || 0);
	if (max <= 0 || value === 0) return 0;
	return Math.max(2, (value / max) * HALF);
}

/**
 * Flujo de caja de 12 meses en UNA divisa: ingresos hacia arriba (verde),
 * gastos hacia abajo (fucsia) y el neto como marca cian sobre el mismo eje.
 * Cada mes es enfocable y su etiqueta accesible lleva las tres cifras; hay
 * vista de tabla con los mismos datos.
 */
export function CashflowChart({
	months,
	currency,
	format,
}: {
	months: CashflowMonth[];
	currency: string;
	format: (amount: string, sign?: 1 | -1) => string;
}) {
	const id = useId();
	const [active, setActive] = useState<string | null>(null);
	const max = Math.max(
		0,
		...months.flatMap((m) => [
			Math.abs(Number.parseFloat(m.income) || 0),
			Math.abs(Number.parseFloat(m.expense) || 0),
		]),
	);
	const topLabel = months.reduce(
		(best, m) =>
			Math.abs(Number.parseFloat(m.income) || 0) === max
				? m.income
				: Math.abs(Number.parseFloat(m.expense) || 0) === max
					? m.expense
					: best,
		"0",
	);
	const activeMonth = months.find((m) => m.key === active) ?? null;

	return (
		<div className="flex flex-col gap-4">
			<ul
				className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-paper-2"
				aria-label="Leyenda"
			>
				<li className="flex items-center gap-2">
					<span aria-hidden="true" className="size-3 bg-ink-verde" />
					Ingresos
				</li>
				<li className="flex items-center gap-2">
					<span aria-hidden="true" className="size-3 bg-ink-fucsia" />
					Gastos
				</li>
				<li className="flex items-center gap-2">
					<span aria-hidden="true" className="h-[3px] w-4 bg-ink-cian" />
					Neto
				</li>
			</ul>

			<div className="relative">
				<span
					aria-hidden="true"
					className="tabular absolute top-0 left-0 text-[11px] text-paper-4"
				>
					+{formatAmount(topLabel, { scale: 0 })}
				</span>
				<span
					aria-hidden="true"
					className="tabular absolute bottom-6 left-0 text-[11px] text-paper-4"
				>
					−{formatAmount(topLabel, { scale: 0 })}
				</span>
				<ol
					className="relative ml-14 flex gap-1 sm:gap-2"
					style={{ height: HALF * 2 }}
					aria-label={`Flujo de caja por mes en ${currency}`}
					onMouseLeave={() => setActive(null)}
				>
					{months.map((m) => {
						const up = px(m.income, max);
						const down = px(m.expense, max);
						const net = Number.parseFloat(m.net) || 0;
						const netPx = px(m.net, max);
						const label = `${monthLabel(m.key, true)}: ingresos ${format(m.income)}, gastos ${format(m.expense)}, neto ${format(m.net)} ${currency}`;
						return (
							<li
								key={m.key}
								className="relative flex-1 outline-none focus-visible:outline-2 focus-visible:outline-ink-amarillo"
								// biome-ignore lint/a11y/noNoninteractiveTabindex: cada mes es un punto del gráfico que se explora con el teclado
								tabIndex={0}
								aria-label={label}
								onMouseEnter={() => setActive(m.key)}
								onFocus={() => setActive(m.key)}
								onBlur={() => setActive(null)}
							>
								<span
									aria-hidden="true"
									className={cn(
										"absolute inset-y-0 left-0 right-0",
										active === m.key && "bg-[#121217]",
									)}
								/>
								<span
									aria-hidden="true"
									className="absolute left-1/2 w-[min(24px,70%)] -translate-x-1/2 rounded-t-[4px] bg-ink-verde"
									style={{ bottom: HALF + 1, height: up }}
								/>
								<span
									aria-hidden="true"
									className="absolute left-1/2 w-[min(24px,70%)] -translate-x-1/2 rounded-b-[4px] bg-ink-fucsia"
									style={{ top: HALF + 1, height: down }}
								/>
								{netPx > 0 || net !== 0 ? (
									<span
										aria-hidden="true"
										className="absolute left-1/2 h-[3px] w-[min(36px,100%)] -translate-x-1/2 bg-ink-cian ring-2 ring-ground"
										style={{
											top: net >= 0 ? HALF - netPx - 1 : HALF + netPx - 1,
										}}
									/>
								) : null}
							</li>
						);
					})}
				</ol>
				<div
					aria-hidden="true"
					className="pointer-events-none absolute right-0 left-14 border-t border-field"
					style={{ top: HALF }}
				/>
				<ol className="ml-14 mt-2 flex gap-1 sm:gap-2" aria-hidden="true">
					{months.map((m) => (
						<li
							key={m.key}
							className={cn(
								"flex-1 text-center text-[11px]",
								active === m.key ? "font-extrabold text-paper" : "text-paper-4",
							)}
						>
							{monthLabel(m.key).slice(0, 3)}
						</li>
					))}
				</ol>
				{activeMonth ? (
					<div
						aria-hidden="true"
						className="pointer-events-none absolute top-0 right-0 z-10 border border-field bg-raised px-3 py-2 text-[13px]"
					>
						<p className="font-semibold capitalize">
							{monthLabel(activeMonth.key, true)}
						</p>
						<p className="tabular text-paper-2">
							<span className="mr-2 inline-block size-2 bg-ink-verde" />
							{format(activeMonth.income, 1)} {currency}
						</p>
						<p className="tabular text-paper-2">
							<span className="mr-2 inline-block size-2 bg-ink-fucsia" />
							{format(activeMonth.expense, -1)} {currency}
						</p>
						<p className="tabular font-semibold">
							<span className="mr-2 inline-block h-[3px] w-2 bg-ink-cian align-middle" />
							Neto {format(activeMonth.net)} {currency}
						</p>
					</div>
				) : null}
			</div>

			<details className="text-[13px]">
				<summary className="w-fit cursor-pointer font-semibold text-paper-2 hover:text-paper">
					Ver como tabla
				</summary>
				<div className="mt-3 overflow-x-auto">
					<table
						className="w-full border-collapse"
						aria-describedby={`${id}-cap`}
					>
						<caption id={`${id}-cap`} className="sr-only">
							Flujo de caja por mes en {currency}
						</caption>
						<thead>
							<tr>
								<th scope="col" className="label-caps py-2 text-left">
									Mes
								</th>
								<th scope="col" className="label-caps py-2 text-right">
									Ingresos
								</th>
								<th scope="col" className="label-caps py-2 text-right">
									Gastos
								</th>
								<th scope="col" className="label-caps py-2 text-right">
									Neto
								</th>
							</tr>
						</thead>
						<tbody>
							{months.map((m) => (
								<tr key={m.key} className="border-t border-rule-soft">
									<th
										scope="row"
										className="py-1.5 text-left font-semibold capitalize"
									>
										{monthLabel(m.key, true)}
									</th>
									<td className="py-1.5 text-right">{format(m.income)}</td>
									<td className="py-1.5 text-right">{format(m.expense)}</td>
									<td className="py-1.5 text-right font-semibold">
										{format(m.net)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</details>
		</div>
	);
}

import { ProjectInk } from "@/components/ink/ProjectInk";
import { Skeleton } from "@/components/ui/skeleton";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Project } from "@/hooks/use-projects";
import { inkFor, NO_PROJECT_FILL } from "@/lib/inks";
import { formatDurationWords, isoWeekday } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { TimeSummary } from "../hooks";

const LETTERS = ["L", "M", "X", "J", "V", "S", "D"];
const CHART_PX = 180;

export interface DaySegment {
	projectId: string | null;
	seconds: number;
	billable: number;
}

export interface DayColumn {
	day: string;
	segments: DaySegment[];
	total: number;
}

/** Columnas por día (en el orden de `days`) a partir de `summary.days`. */
export function columnsFor(
	days: string[],
	summary: TimeSummary | undefined,
): DayColumn[] {
	return days.map((day) => {
		const segments = (summary?.days ?? [])
			.filter((d) => d.date === day && d.seconds > 0)
			.map((d) => ({
				projectId: d.project_id ?? null,
				seconds: d.seconds,
				billable: d.billable_seconds,
			}));
		return {
			day,
			segments,
			total: segments.reduce((sum, s) => sum + s.seconds, 0),
		};
	});
}

function longDay(day: string) {
	const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
	const text = new Intl.DateTimeFormat("es-ES", {
		timeZone: "UTC",
		weekday: "long",
		day: "numeric",
		month: "long",
	}).format(new Date(Date.UTC(y, m - 1, d)));
	return text.charAt(0).toUpperCase() + text.slice(1).replace(",", "");
}

interface SummaryChartProps {
	days: string[];
	today: string | null;
	summary: TimeSummary | undefined;
	isLoading: boolean;
	projectsById: Map<string, Project>;
	/** Escala mínima en horas (línea de referencia), p. ej. la capacidad diaria. */
	referenceHours?: number;
}

/**
 * Horas por día del rango en barras apiladas por tinta de proyecto, la
 * leyenda con el total de cada proyecto y una tabla para lectores de
 * pantalla. Pasar el puntero o el foco por un día muestra su desglose.
 */
export function SummaryChart({
	days,
	today,
	summary,
	isLoading,
	projectsById,
	referenceHours = 8,
}: SummaryChartProps) {
	if (isLoading && !summary) {
		return <Skeleton className="h-[240px] w-full" />;
	}

	const columns = columnsFor(days, summary);
	const reference = referenceHours * 3600;
	const scale =
		Math.max(reference, ...columns.map((c) => c.total)) || reference;
	const referenceTop = CHART_PX - (reference / scale) * CHART_PX;
	const dense = days.length > 14;

	const nameOf = (projectId: string | null) => {
		const project = projectId ? projectsById.get(projectId) : undefined;
		return (
			project?.name ??
			(projectId ? "Proyecto borrado o archivado" : "Sin proyecto")
		);
	};
	const fill = (projectId: string | null) => {
		const project = projectId ? projectsById.get(projectId) : undefined;
		return project ? inkFor(project).cssVar : NO_PROJECT_FILL;
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="relative" style={{ height: CHART_PX }}>
				<div
					aria-hidden="true"
					className="absolute inset-x-0 border-t border-dashed border-field"
					style={{ top: referenceTop }}
				/>
				<span
					aria-hidden="true"
					className="absolute right-0 -translate-y-full pb-0.5 text-[11px] text-paper-4"
					style={{ top: referenceTop }}
				>
					{referenceHours} h
				</span>
				<div
					aria-hidden="true"
					className={cn(
						"absolute inset-0 flex items-end",
						dense ? "gap-[2px]" : "gap-2.5",
					)}
				>
					{columns.map((column) => (
						<Tooltip key={column.day}>
							<TooltipTrigger asChild>
								<div
									className="group flex h-full flex-1 flex-col-reverse gap-[2px] hover:bg-white/[0.03]"
									data-day={column.day}
								>
									{column.total === 0 ? (
										<span className="block h-1.5 bg-well" />
									) : (
										column.segments.map((s) => (
											<span
												key={s.projectId ?? "none"}
												className="block group-hover:brightness-110"
												style={{
													height: `${Math.max(2, (s.seconds / scale) * CHART_PX - 2)}px`,
													background: fill(s.projectId),
												}}
											/>
										))
									)}
								</div>
							</TooltipTrigger>
							<TooltipContent side="top" className="flex flex-col gap-1 py-2">
								<span className="font-semibold">{longDay(column.day)}</span>
								<span className="tabular text-base font-extrabold">
									{formatDurationWords(column.total)}
								</span>
								{column.segments.map((s) => (
									<span
										key={s.projectId ?? "none"}
										className="flex items-center gap-2"
									>
										<span
											aria-hidden="true"
											className="h-[2px] w-3"
											style={{ background: fill(s.projectId) }}
										/>
										<span className="tabular font-semibold">
											{formatDurationWords(s.seconds)}
										</span>
										<span className="opacity-80">{nameOf(s.projectId)}</span>
									</span>
								))}
							</TooltipContent>
						</Tooltip>
					))}
				</div>
			</div>
			<div
				className={cn("flex", dense ? "gap-[2px]" : "gap-2.5")}
				aria-hidden="true"
			>
				{days.map((day, index) => {
					const showLabel = !dense || index % 7 === 0 || day === today;
					return (
						<span
							key={day}
							className={cn(
								"flex-1 text-center text-[11px] tabular-nums",
								day === today ? "font-extrabold text-paper" : "text-paper-4",
							)}
						>
							{showLabel
								? dense
									? Number(day.slice(8))
									: `${LETTERS[isoWeekday(day) - 1]} ${Number(day.slice(8))}`
								: ""}
						</span>
					);
				})}
			</div>

			{/* Envuelta: `overflow` no recorta una tabla y desbordaría la página. */}
			<div className="sr-only">
				<table>
					<caption>Horas por día y proyecto</caption>
					<thead>
						<tr>
							<th scope="col">Día</th>
							<th scope="col">Total</th>
							<th scope="col">Desglose</th>
						</tr>
					</thead>
					<tbody>
						{columns.map((column) => (
							<tr key={column.day}>
								<th scope="row">{longDay(column.day)}</th>
								<td>{formatDurationWords(column.total)}</td>
								<td>
									{column.segments
										.map(
											(s) =>
												`${nameOf(s.projectId)}: ${formatDurationWords(s.seconds)}`,
										)
										.join("; ") || "sin horas"}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}

/** Leyenda: total por proyecto (y facturable) del rango, de más a menos horas. */
export function SummaryLegend({
	summary,
	projectsById,
}: {
	summary: TimeSummary | undefined;
	projectsById: Map<string, Project>;
}) {
	const rows = [...(summary?.projects ?? [])]
		.filter((p) => p.seconds > 0)
		.sort((a, b) => b.seconds - a.seconds);
	if (!summary || rows.length === 0) return null;
	return (
		<table className="w-full table-fixed border-collapse text-[13px]">
			<caption className="sr-only">Horas por proyecto en el periodo</caption>
			<thead>
				<tr className="border-b border-rule text-left">
					<th scope="col" className="label-caps py-2 pr-2">
						Proyecto
					</th>
					<th
						scope="col"
						className="label-caps w-[6.5rem] px-2 py-2 text-right"
					>
						Horas
					</th>
					<th
						scope="col"
						className="label-caps w-[6.5rem] py-2 pl-2 text-right"
					>
						<span className="sr-only sm:not-sr-only">Facturables</span>
						<span aria-hidden="true" className="sm:hidden">
							Fact.
						</span>
					</th>
				</tr>
			</thead>
			<tbody>
				{rows.map((row) => {
					const project = row.project_id
						? projectsById.get(row.project_id)
						: undefined;
					return (
						<tr
							key={row.project_id ?? "none"}
							className="border-b border-rule-soft"
						>
							<td className="py-2 pr-2">
								<span className="flex items-center gap-2.5">
									{project ? (
										<ProjectInk project={project} />
									) : (
										<span
											aria-hidden="true"
											className="size-3.5 shrink-0"
											style={{ background: NO_PROJECT_FILL }}
										/>
									)}
									<span className="min-w-0 truncate text-paper-2">
										{project?.name ??
											(row.project_id
												? "Proyecto borrado o archivado"
												: "Sin proyecto")}
									</span>
								</span>
							</td>
							<td className="tabular px-2 py-2 text-right whitespace-nowrap">
								{formatDurationWords(row.seconds)}
							</td>
							<td className="tabular py-2 pl-2 text-right whitespace-nowrap text-paper-3">
								{formatDurationWords(row.billable_seconds)}
							</td>
						</tr>
					);
				})}
				<tr className="font-semibold">
					<td className="pt-2.5 pr-2">Total</td>
					<td className="tabular px-2 pt-2.5 text-right whitespace-nowrap">
						{formatDurationWords(summary.total_seconds)}
					</td>
					<td className="tabular pt-2.5 pl-2 text-right whitespace-nowrap">
						{formatDurationWords(summary.billable_seconds)}
					</td>
				</tr>
			</tbody>
		</table>
	);
}

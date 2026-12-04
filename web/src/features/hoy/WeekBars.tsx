import { ProjectInk } from "@/components/ink/ProjectInk";
import { Skeleton } from "@/components/ui/skeleton";
import type { Project } from "@/hooks/use-projects";
import type { Schema } from "@/lib/api/client";
import { inkFor, NO_PROJECT_FILL } from "@/lib/inks";
import { formatDurationWords } from "@/lib/time";
import { cn } from "@/lib/utils";

type Summary = Schema<"TimeSummary">;

const LETTERS = ["L", "M", "X", "J", "V", "S", "D"];
const NAMES = [
	"lunes",
	"martes",
	"miércoles",
	"jueves",
	"viernes",
	"sábado",
	"domingo",
];
const CHART_PX = 170;

interface WeekBarsProps {
	days: string[];
	today: string;
	summary: Summary | undefined;
	isLoading: boolean;
	/** Segundos de hoy que aún no están en el resumen (temporizador en marcha). */
	liveToday: { projectId: string | null; seconds: number } | null;
	capacityHours: number;
	projectsById: Map<string, Project>;
}

/** La semana (lunes a domingo, zona del workspace) en barras apiladas por tinta de proyecto. */
export function WeekBars({
	days,
	today,
	summary,
	isLoading,
	liveToday,
	capacityHours,
	projectsById,
}: WeekBarsProps) {
	if (isLoading) {
		return <Skeleton className="h-[200px] w-full" />;
	}

	const perDay = days.map((day) => {
		const segments = (summary?.days ?? [])
			.filter((d) => d.date === day && d.seconds > 0)
			.map((d) => ({ projectId: d.project_id ?? null, seconds: d.seconds }));
		if (day === today && liveToday && liveToday.seconds > 0) {
			const same = segments.find((s) => s.projectId === liveToday.projectId);
			if (same) same.seconds += liveToday.seconds;
			else segments.push({ ...liveToday });
		}
		return {
			day,
			segments,
			total: segments.reduce((sum, s) => sum + s.seconds, 0),
		};
	});

	const capacitySeconds = capacityHours * 3600;
	const scale =
		Math.max(capacitySeconds, ...perDay.map((d) => d.total)) || capacitySeconds;
	const weekTotal = perDay.reduce((sum, d) => sum + d.total, 0);
	const capacityTop = CHART_PX - (capacitySeconds / scale) * CHART_PX;

	const fill = (projectId: string | null) => {
		const project = projectId ? projectsById.get(projectId) : undefined;
		return project ? inkFor(project).cssVar : NO_PROJECT_FILL;
	};

	const legend = new Map<string | null, number>();
	for (const day of perDay) {
		for (const s of day.segments)
			legend.set(s.projectId, (legend.get(s.projectId) ?? 0) + s.seconds);
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="relative" style={{ height: CHART_PX }}>
				<div
					aria-hidden="true"
					className="absolute inset-x-0 border-t border-dashed border-field"
					style={{ top: capacityTop }}
				/>
				<span
					aria-hidden="true"
					className="absolute right-0 -translate-y-full pb-0.5 text-[11px] text-paper-4"
					style={{ top: capacityTop }}
				>
					{capacityHours} h
				</span>
				<ol
					className="absolute inset-0 flex items-end gap-2.5"
					aria-label="Horas por día de esta semana"
				>
					{perDay.map((d, index) => (
						<li
							key={d.day}
							className="flex h-full flex-1 flex-col-reverse"
							aria-label={`${NAMES[index]}: ${formatDurationWords(d.total)}`}
						>
							{d.total === 0 ? (
								<span className="block h-1.5 bg-well" />
							) : (
								d.segments.map((s) => (
									<span
										key={s.projectId ?? "none"}
										className="block"
										style={{
											height: `${(s.seconds / scale) * CHART_PX}px`,
											background: fill(s.projectId),
										}}
									/>
								))
							)}
						</li>
					))}
				</ol>
			</div>
			<div className="flex gap-2.5" aria-hidden="true">
				{days.map((day, index) => (
					<span
						key={day}
						className={cn(
							"flex-1 text-center text-[11px]",
							day === today ? "font-extrabold text-paper" : "text-paper-4",
						)}
					>
						{LETTERS[index]}
					</span>
				))}
			</div>
			{weekTotal > 0 ? (
				<ul className="mt-1 flex flex-col gap-1.5 border-t border-rule pt-3 text-[13px]">
					{[...legend.entries()]
						.sort((a, b) => b[1] - a[1])
						.map(([projectId, seconds]) => {
							const project = projectId
								? projectsById.get(projectId)
								: undefined;
							return (
								<li
									key={projectId ?? "none"}
									className="flex items-center gap-2.5"
								>
									{project ? (
										<ProjectInk project={project} />
									) : (
										<span
											aria-hidden="true"
											className="size-3.5"
											style={{ background: NO_PROJECT_FILL }}
										/>
									)}
									<span className="min-w-0 flex-1 truncate text-paper-2">
										{project?.name ??
											(projectId ? "Proyecto archivado" : "Sin proyecto")}
									</span>
									<span className="tabular text-paper-3">
										{formatDurationWords(seconds)}
									</span>
								</li>
							);
						})}
					<li className="flex justify-between pt-1 font-semibold">
						<span>Total de la semana</span>
						<span className="tabular">{formatDurationWords(weekTotal)}</span>
					</li>
				</ul>
			) : (
				<p className="text-[13px] text-paper-3">
					Sin horas esta semana. Inicia el temporizador y cada día se llena con
					la tinta de su proyecto.
				</p>
			)}
		</div>
	);
}

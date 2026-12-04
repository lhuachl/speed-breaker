import { useQueries } from "@tanstack/react-query";
import { PencilIcon, TrashIcon } from "lucide-react";
import { useMemo } from "react";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { Project } from "@/hooks/use-projects";
import type { TimeEntry } from "@/hooks/use-timer";
import { api, fetchAllPages, unwrap } from "@/lib/api/client";
import { formatDurationWords, formatHoursMinutes } from "@/lib/time";
import { cn } from "@/lib/utils";
import { projectKeys } from "../../projects/keys";
import { dayOf, formatClockTime } from "../zoned";

/** Entradas agrupadas por día local (el del inicio), del más reciente al más antiguo. */
export function groupByDay(
	entries: TimeEntry[],
	timeZone: string,
): { day: string; entries: TimeEntry[]; seconds: number }[] {
	const groups = new Map<string, TimeEntry[]>();
	for (const entry of entries) {
		const day = dayOf(entry.started_at, timeZone);
		groups.set(day, [...(groups.get(day) ?? []), entry]);
	}
	return [...groups.entries()]
		.sort((a, b) => b[0].localeCompare(a[0]))
		.map(([day, list]) => ({
			day,
			entries: [...list].sort((a, b) =>
				b.started_at.localeCompare(a.started_at),
			),
			seconds: list.reduce((sum, e) => sum + e.duration_seconds, 0),
		}));
}

/** Títulos de las tareas de los proyectos que aparecen en las entradas. */
export function useTaskTitles(ws: string, projectIds: string[]) {
	const queries = useQueries({
		queries: projectIds.map((id) => ({
			queryKey: projectKeys.allTasks(ws, id),
			queryFn: () =>
				fetchAllPages((cursor) =>
					unwrap(
						api.GET("/workspaces/{workspace_id}/projects/{id}/tasks", {
							params: {
								path: { workspace_id: ws, id },
								query: {
									limit: 100,
									sort: "position",
									...(cursor ? { cursor } : {}),
								},
							},
						}),
					),
				),
			staleTime: 60_000,
		})),
	});
	const stamp = queries.map((q) => q.dataUpdatedAt).join(",");
	// biome-ignore lint/correctness/useExhaustiveDependencies: stamp resume los resultados
	return useMemo(() => {
		const map = new Map<string, string>();
		for (const q of queries)
			for (const t of q.data ?? []) map.set(t.id, t.title);
		return map;
	}, [stamp]);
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

interface EntryListProps {
	ws: string;
	entries: TimeEntry[];
	timeZone: string;
	projectsById: Map<string, Project>;
	writable: boolean;
	/** Nombre por usuario: si se da y hay varias personas, se muestra quién registró. */
	memberName?: Map<string, string>;
	/** Oculta la columna de proyecto (en la ficha del proyecto). */
	hideProject?: boolean;
	onEdit: (entry: TimeEntry) => void;
	onDelete: (entry: TimeEntry) => void;
	onToggleBillable: (entry: TimeEntry, billable: boolean) => void;
}

/** Entradas por día local del workspace, con el total de cada día. */
export function EntryList({
	ws,
	entries,
	timeZone,
	projectsById,
	writable,
	memberName,
	hideProject,
	onEdit,
	onDelete,
	onToggleBillable,
}: EntryListProps) {
	const projectIds = useMemo(
		() => [
			...new Set(entries.map((e) => e.project_id).filter(Boolean) as string[]),
		],
		[entries],
	);
	const taskTitles = useTaskTitles(ws, projectIds);
	const groups = groupByDay(entries, timeZone);
	const people = new Set(entries.map((e) => e.user_id));
	const showPeople = Boolean(memberName) && people.size > 1;

	return (
		<div className="flex flex-col gap-6">
			{groups.map((group) => (
				<section key={group.day} aria-labelledby={`day-${group.day}`}>
					<h3
						id={`day-${group.day}`}
						className="flex items-baseline justify-between gap-3 border-b border-rule pb-2"
					>
						<span className="text-base font-extrabold">
							{longDay(group.day)}
						</span>
						<span className="tabular font-semibold text-paper-3">
							{formatDurationWords(group.seconds)}
						</span>
					</h3>
					<ul className="flex flex-col">
						{group.entries.map((entry) => {
							const project = entry.project_id
								? projectsById.get(entry.project_id)
								: undefined;
							const task = entry.task_id
								? taskTitles.get(entry.task_id)
								: undefined;
							const range = `${formatClockTime(entry.started_at, timeZone)}–${
								entry.stopped_at
									? formatClockTime(entry.stopped_at, timeZone)
									: "ahora"
							}`;
							const subject = task ?? project?.name ?? "Sin proyecto";
							return (
								<li
									key={entry.id}
									data-entry-id={entry.id}
									className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-rule-soft py-2.5 sm:grid-cols-[96px_minmax(0,1fr)_auto_auto_auto]"
								>
									<span className="tabular text-[13px] text-paper-3">
										{range}
									</span>
									<div className="flex min-w-0 flex-col gap-0.5">
										<div className="flex min-w-0 flex-wrap items-center gap-2">
											{!hideProject ? (
												project ? (
													<ProjectInk project={project} variant="tag" />
												) : (
													<span className="text-[12px] font-semibold text-paper-4">
														{entry.project_id
															? "Proyecto sin acceso"
															: "Sin proyecto"}
													</span>
												)
											) : null}
											{task ? (
												<span className="min-w-0 truncate font-semibold">
													{task}
												</span>
											) : null}
											{entry.running ? (
												<span className="text-[11px] font-extrabold tracking-[0.08em] text-ink-fucsia uppercase">
													En marcha
												</span>
											) : null}
										</div>
										{entry.note || showPeople ? (
											<p className="truncate text-[12px] text-paper-4">
												{showPeople
													? (memberName?.get(entry.user_id) ?? "Miembro")
													: ""}
												{showPeople && entry.note ? " · " : ""}
												{entry.note}
											</p>
										) : null}
									</div>
									<span
										className={cn(
											"tabular text-right font-semibold sm:order-none",
											entry.running ? "text-ink-fucsia" : "text-ink-amarillo",
										)}
									>
										{formatHoursMinutes(entry.duration_seconds)}
										<span className="sr-only">
											{" "}
											({formatDurationWords(entry.duration_seconds)})
										</span>
									</span>
									<div className="col-start-2 flex items-center gap-2 text-[12px] text-paper-3 sm:col-start-auto">
										<Switch
											checked={entry.billable}
											disabled={!writable}
											onCheckedChange={(checked) =>
												onToggleBillable(entry, checked)
											}
											aria-label={`Facturable: ${subject}, ${range}`}
										/>
										<span
											aria-hidden="true"
											className={entry.billable ? "text-ink-verde" : undefined}
										>
											Facturable
										</span>
									</div>
									{writable ? (
										<div className="col-start-3 flex justify-end gap-0.5 sm:col-start-auto">
											<Button
												variant="ghost"
												size="icon-sm"
												disabled={entry.running}
												onClick={() => onEdit(entry)}
												aria-label={
													entry.running
														? "La entrada en marcha se edita al detenerla"
														: `Editar ${subject}, ${range}`
												}
											>
												<PencilIcon aria-hidden="true" />
											</Button>
											<Button
												variant="ghost"
												size="icon-sm"
												onClick={() => onDelete(entry)}
												aria-label={`Eliminar ${subject}, ${range}`}
											>
												<TrashIcon aria-hidden="true" />
											</Button>
										</div>
									) : (
										<span className="hidden sm:block" />
									)}
								</li>
							);
						})}
					</ul>
				</section>
			))}
		</div>
	);
}

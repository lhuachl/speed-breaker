import { useMemo } from "react";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Skeleton } from "@/components/ui/skeleton";
import { useMounted, useNow } from "@/hooks/use-mounted";
import { usePreferences, useUpdatePreferences } from "@/hooks/use-preferences";
import { type Project, useProjects } from "@/hooks/use-projects";
import { useTimer } from "@/hooks/use-timer";
import { canWrite, useWorkspace } from "@/hooks/use-workspaces";
import { DEFAULT_CAPACITY_HOURS } from "@/lib/capacity";
import { runningSecondsWithin, todayIn, weekOf } from "@/lib/time";
import { CapacityBar } from "./CapacityBar";
import { FirstProject } from "./FirstProject";
import { useDayEntries, useTimeSummary, useTodayTasks } from "./hooks";
import { ProjectYield } from "./ProjectYield";
import { TodayHeadline } from "./TodayHeadline";
import { TodayTasks } from "./TodayTasks";
import { WeekBars } from "./WeekBars";

/**
 * Hoy: lo que el freelancer hace ahora. Fecha y zona del workspace, las horas
 * del día en tinta, la capacidad, las tareas de hoy, la semana por proyecto y
 * cuánto rinde el proyecto activo.
 */
export function HoyScreen({ ws }: { ws: string }) {
	const mounted = useMounted();
	const now = useNow(30_000);
	const {
		workspace,
		notFound,
		error: workspaceError,
		refetch,
	} = useWorkspace(ws);
	const timeZone = workspace?.timezone ?? "UTC";
	const today = mounted && workspace ? todayIn(timeZone, now) : null;
	const week = today ? weekOf(today) : null;

	const projects = useProjects(ws);
	const active = useMemo(
		() => (projects.data ?? []).filter((p) => p.status === "active"),
		[projects.data],
	);
	const projectsById = useMemo(
		() => new Map<string, Project>((projects.data ?? []).map((p) => [p.id, p])),
		[projects.data],
	);

	const timer = useTimer(ws);
	const running = timer.data?.running ?? null;
	const todaySummary = useTimeSummary(ws, today, today);
	const weekSummary = useTimeSummary(ws, week?.from ?? null, week?.to ?? null);
	const entries = useDayEntries(ws, today);
	const todayTasks = useTodayTasks(ws, active, today);

	const preferences = usePreferences(ws);
	const updatePreferences = useUpdatePreferences(ws);
	const capacity =
		preferences.data?.daily_capacity_hours ?? DEFAULT_CAPACITY_HOURS;
	const changeCapacity = (hours: number) =>
		void updatePreferences((current) => ({
			...current,
			daily_capacity_hours: hours,
		}));

	if (notFound) return <WorkspaceMissing />;
	if (workspaceError) {
		return (
			<div className="p-4 sm:p-7">
				<ErrorNotice error={workspaceError} onRetry={() => refetch()} />
			</div>
		);
	}

	const liveSeconds =
		running && today
			? runningSecondsWithin(running.started_at, today, timeZone, now)
			: 0;
	const closedToday = todaySummary.data?.total_seconds ?? 0;
	const totalToday = closedToday + liveSeconds;

	// Cinta de capacidad: lo cerrado por proyecto y, al final, lo que corre ahora.
	const slices = (todaySummary.data?.projects ?? [])
		.filter((p) => p.seconds > 0)
		.map((p) => ({ projectId: p.project_id ?? null, seconds: p.seconds }));
	if (liveSeconds > 0) {
		const runningProject = running?.project_id ?? null;
		const same = slices.find((slice) => slice.projectId === runningProject);
		if (same) same.seconds += liveSeconds;
		else slices.push({ projectId: runningProject, seconds: liveSeconds });
	}

	const secondsByTask = new Map<string, number>();
	for (const entry of entries.data ?? []) {
		if (!entry.task_id) continue;
		const seconds = entry.running ? liveSeconds : entry.duration_seconds;
		secondsByTask.set(
			entry.task_id,
			(secondsByTask.get(entry.task_id) ?? 0) + seconds,
		);
	}
	if (
		running?.task_id &&
		!(entries.data ?? []).some((e) => e.id === running.id)
	) {
		secondsByTask.set(
			running.task_id,
			(secondsByTask.get(running.task_id) ?? 0) + liveSeconds,
		);
	}

	const yieldChoice = chooseYieldProject(
		running?.project_id,
		weekSummary.data?.projects,
		active,
		projectsById,
	);
	const headlineReady =
		Boolean(today) && todaySummary.isSuccess && timer.isSuccess;
	const noProjects = projects.isSuccess && (projects.data ?? []).length === 0;
	// Cuenta nueva sin horas: sin cifra ni cinta de capacidad, el primer
	// proyecto (y su botón) entra en la primera vista.
	const emptyDay = noProjects && headlineReady && totalToday === 0;
	const role = workspace?.role;

	return (
		<div className="grid gap-7 p-4 sm:p-7 xl:grid-cols-[1.25fr_1fr]">
			<div className="flex min-w-0 flex-col">
				{today ? (
					<TodayHeadline
						now={now}
						timeZone={timeZone}
						totalSeconds={totalToday}
						ready={headlineReady}
						showFigure={!emptyDay}
					/>
				) : (
					<HeadlineSkeleton />
				)}
				{emptyDay ? null : (
					<CapacityBar
						slices={slices}
						capacityHours={capacity}
						totalSeconds={totalToday}
						projectsById={projectsById}
						onCapacityChange={changeCapacity}
					/>
				)}
				<div className={emptyDay ? "mt-6" : "mt-8"}>
					{noProjects ? (
						<FirstProject ws={ws} />
					) : (
						<section aria-labelledby="tasks-title">
							<h2 id="tasks-title" className="sr-only">
								Tareas de hoy
							</h2>
							<TodayTasks
								ws={ws}
								today={today ?? ""}
								tasks={todayTasks.tasks}
								isLoading={!today || projects.isLoading || todayTasks.isLoading}
								error={projects.error ?? todayTasks.error}
								onRetry={() => {
									void projects.refetch();
									todayTasks.refetch();
								}}
								secondsByTask={secondsByTask}
								timeAvailable={entries.isSuccess}
								runningTaskId={running?.task_id ?? null}
								canWrite={canWrite(role)}
							/>
						</section>
					)}
				</div>
			</div>

			<div className="flex min-w-0 flex-col gap-[22px]">
				<section
					aria-labelledby="week-title"
					className="border border-rule p-[18px]"
				>
					<h2 id="week-title" className="display mb-3 text-[30px] leading-none">
						La semana
					</h2>
					{weekSummary.error ? (
						<ErrorNotice
							error={weekSummary.error}
							onRetry={() => weekSummary.refetch()}
						/>
					) : (
						<WeekBars
							days={week?.days ?? []}
							today={today ?? ""}
							summary={weekSummary.data}
							isLoading={!week || weekSummary.isLoading}
							liveToday={
								liveSeconds > 0
									? {
											projectId: running?.project_id ?? null,
											seconds: liveSeconds,
										}
									: null
							}
							capacityHours={capacity}
							projectsById={projectsById}
						/>
					)}
				</section>
				{today && yieldChoice ? (
					<ProjectYield
						ws={ws}
						project={yieldChoice.project}
						reason={yieldChoice.reason}
						today={today}
					/>
				) : null}
			</div>
		</div>
	);
}

function HeadlineSkeleton() {
	return (
		<div
			className="flex flex-col gap-3"
			role="status"
			aria-label="Cargando Hoy"
		>
			<Skeleton className="h-[64px] w-[180px] sm:h-[96px] xl:h-[110px] xl:w-[260px]" />
			<Skeleton className="h-[96px] w-[240px] sm:h-[128px] xl:h-[160px] xl:w-[380px]" />
		</div>
	);
}

/** Proyecto de «<Proyecto> rinde»: el del temporizador, o el más trabajado de la semana. */
function chooseYieldProject(
	runningProjectId: string | null | undefined,
	weekProjects: { project_id?: string | null; seconds: number }[] | undefined,
	active: Project[],
	byId: Map<string, Project>,
): { project: Project; reason: "running" | "most-worked" | "first" } | null {
	const runningProject = runningProjectId
		? byId.get(runningProjectId)
		: undefined;
	if (runningProject) return { project: runningProject, reason: "running" };
	const mostWorked = [...(weekProjects ?? [])]
		.filter((p) => p.project_id && p.seconds > 0)
		.sort((a, b) => b.seconds - a.seconds)
		.map((p) => byId.get(p.project_id as string))
		.find(Boolean);
	if (mostWorked) return { project: mostWorked, reason: "most-worked" };
	const first = active[0];
	return first ? { project: first, reason: "first" } : null;
}

export default island(HoyScreen);

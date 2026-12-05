import { PlayIcon } from "lucide-react";
import { useId, useState } from "react";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { useStartTimerFlow } from "@/components/timer/useStartTimerFlow";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { Project } from "@/hooks/use-projects";
import { useTimer } from "@/hooks/use-timer";
import { inkFor } from "@/lib/inks";
import { routes } from "@/lib/routes";
import { useProjectTasks } from "../../projects/hooks";
import { formatClockTime } from "../zoned";

const NONE = "none";

/**
 * El temporizador compartido, desde Tiempo: arrancarlo en un proyecto y
 * tarea, o ver en qué corre. La fuente de verdad es la misma que la franja
 * superior (`useTimer`), y la franja es la única que lo detiene: aquí nunca
 * hay un segundo cronómetro ni un segundo «Detener».
 */
export function TimerControl({
	ws,
	projects,
	projectsById,
	timeZone,
}: {
	ws: string;
	projects: Project[];
	projectsById: Map<string, Project>;
	timeZone: string;
}) {
	const id = useId();
	const timer = useTimer(ws);
	const flow = useStartTimerFlow(ws);
	const [project, setProject] = useState(NONE);
	const [task, setTask] = useState(NONE);
	const [billable, setBillable] = useState(false);
	const running = timer.data?.running ?? null;
	const tasks = useProjectTasks(
		ws,
		running ? (running.project_id ?? "") : project === NONE ? "" : project,
	);

	if (timer.isLoading) {
		return <Skeleton className="h-[88px] w-full" />;
	}

	if (running) {
		const runningProject = running.project_id
			? projectsById.get(running.project_id)
			: undefined;
		const runningTask = running.task_id
			? (tasks.data ?? []).find((t) => t.id === running.task_id)?.title
			: undefined;
		// Solo el contexto: el cronómetro y «Detener» viven en la franja de la
		// barra superior, la única acción primaria del temporizador.
		const href = running.project_id
			? running.task_id
				? `${routes.project(ws, running.project_id)}?tarea=${encodeURIComponent(running.task_id)}`
				: routes.project(ws, running.project_id)
			: null;
		return (
			<section
				aria-label="Temporizador en marcha"
				className="flex flex-wrap items-center gap-x-5 gap-y-2 border border-rule p-4"
			>
				<div className="flex min-w-0 flex-1 flex-col gap-1">
					<span className="text-[13px] text-paper-3">
						En marcha desde las{" "}
						<time dateTime={running.started_at} className="tabular">
							{formatClockTime(running.started_at, timeZone)}
						</time>
						. Lo detienes en la franja de arriba.
					</span>
					<span className="flex min-w-0 items-center gap-2 font-extrabold">
						{runningProject ? <ProjectInk project={runningProject} /> : null}
						<span className="truncate">
							{runningProject?.name ?? "Sin proyecto"}
							{runningTask ? ` · ${runningTask}` : ""}
						</span>
					</span>
				</div>
				{href ? (
					<a
						href={href}
						className="text-sm font-semibold text-paper-2 underline hover:text-paper"
					>
						{running.task_id ? "Ver la tarea" : "Ver el proyecto"}
					</a>
				) : null}
			</section>
		);
	}

	const active = projects.filter((p) => p.status === "active");
	return (
		<section
			aria-labelledby={`${id}-title`}
			className="flex flex-col gap-3 border border-rule p-4"
		>
			<h2 id={`${id}-title`} className="text-base font-extrabold">
				Iniciar el temporizador
			</h2>
			<div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
				<div className="flex flex-col gap-1.5">
					<Label htmlFor={`${id}-project`}>Proyecto</Label>
					<Select
						value={project}
						onValueChange={(v) => {
							setProject(v);
							setTask(NONE);
						}}
					>
						<SelectTrigger id={`${id}-project`} className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent className="max-h-72">
							<SelectItem value={NONE}>Sin proyecto</SelectItem>
							{active.map((p) => (
								<SelectItem key={p.id} value={p.id}>
									<span
										aria-hidden="true"
										className="size-3"
										style={{ background: inkFor(p).cssVar }}
									/>
									{p.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="flex flex-col gap-1.5">
					<Label htmlFor={`${id}-task`}>Tarea</Label>
					<Select
						value={task}
						onValueChange={setTask}
						disabled={project === NONE}
					>
						<SelectTrigger id={`${id}-task`} className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent className="max-h-72">
							<SelectItem value={NONE}>Sin tarea</SelectItem>
							{(tasks.data ?? [])
								.filter((t) => t.status !== "done" && t.status !== "cancelled")
								.map((t) => (
									<SelectItem key={t.id} value={t.id}>
										{t.title}
									</SelectItem>
								))}
						</SelectContent>
					</Select>
				</div>
				<Button
					onClick={() =>
						flow.start({
							project_id: project === NONE ? null : project,
							task_id: task === NONE ? null : task,
							billable,
						})
					}
					disabled={flow.isPending}
				>
					<PlayIcon aria-hidden="true" className="fill-current" />
					Iniciar
				</Button>
			</div>
			<div className="flex items-center gap-2.5">
				<Switch
					id={`${id}-billable`}
					checked={billable}
					onCheckedChange={setBillable}
				/>
				<Label htmlFor={`${id}-billable`} className="font-normal text-paper-2">
					Facturable
				</Label>
			</div>
			{flow.dialog}
		</section>
	);
}

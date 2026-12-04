import { PlayIcon, SquareIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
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
import { useElapsedSeconds, useStopTimer, useTimer } from "@/hooks/use-timer";
import { describeError } from "@/lib/errors";
import { inkFor } from "@/lib/inks";
import { formatClock } from "@/lib/time";
import { useProjectTasks } from "../../projects/hooks";

const NONE = "none";

/**
 * El temporizador compartido, desde Tiempo: arrancarlo en un proyecto y
 * tarea, o ver el que corre y detenerlo. La fuente de verdad es la misma que
 * la franja superior (`useTimer`), así nunca discrepan.
 */
export function TimerControl({
	ws,
	projects,
	projectsById,
}: {
	ws: string;
	projects: Project[];
	projectsById: Map<string, Project>;
}) {
	const id = useId();
	const timer = useTimer(ws);
	const stop = useStopTimer(ws);
	const flow = useStartTimerFlow(ws);
	const [project, setProject] = useState(NONE);
	const [task, setTask] = useState(NONE);
	const [billable, setBillable] = useState(false);
	const running = timer.data?.running ?? null;
	const tasks = useProjectTasks(
		ws,
		running ? (running.project_id ?? "") : project === NONE ? "" : project,
	);
	const elapsed = useElapsedSeconds(running, timer.dataUpdatedAt);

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
		return (
			<section
				aria-label="Temporizador en marcha"
				className="flex flex-wrap items-center gap-x-5 gap-y-3 border border-ink-fucsia p-4"
			>
				<div className="flex min-w-0 flex-1 flex-col">
					<span className="text-[13px] font-semibold text-paper-3">
						En marcha
					</span>
					<span className="truncate font-extrabold">
						{runningProject?.name ?? "Sin proyecto"}
						{runningTask ? ` · ${runningTask}` : ""}
					</span>
				</div>
				<time
					className="display ink-bands tabular text-[44px] leading-none"
					aria-live="off"
				>
					{formatClock(elapsed)}
				</time>
				<Button
					variant="destructive"
					onClick={() =>
						stop.mutate(undefined, {
							onError: (e) => toast.error(describeError(e, "time.stop").title),
						})
					}
					disabled={stop.isPending}
				>
					<SquareIcon aria-hidden="true" className="fill-current" />
					Detener
				</Button>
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

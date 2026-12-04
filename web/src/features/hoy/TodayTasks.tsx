import { PlayIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { markForTask, StateMarkToggle } from "@/components/ink/StateMark";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { useStartTimerFlow } from "@/components/timer/useStartTimerFlow";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { type TaskStatus, useUpdateTask } from "@/hooks/use-tasks";
import { describeError } from "@/lib/errors";
import { routes } from "@/lib/routes";
import { formatDue, formatHoursMinutes } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { TodayTask } from "./hooks";

interface TodayTasksProps {
	ws: string;
	today: string;
	tasks: TodayTask[];
	isLoading: boolean;
	error: unknown;
	onRetry: () => void;
	/** Segundos registrados hoy por tarea (entradas propias + temporizador). */
	secondsByTask: Map<string, number>;
	/** `null` si no se pudo calcular: la columna se omite en vez de inventarla. */
	timeAvailable: boolean;
	runningTaskId: string | null;
	canWrite: boolean;
}

/**
 * Tabla de tareas de hoy: marca de estado (clic para hecha/pendiente), tarea,
 * proyecto con su tinta, vencimiento y tiempo corrido hoy.
 */
export function TodayTasks({
	ws,
	today,
	tasks,
	isLoading,
	error,
	onRetry,
	secondsByTask,
	timeAvailable,
	runningTaskId,
	canWrite,
}: TodayTasksProps) {
	const update = useUpdateTask(ws);
	const flow = useStartTimerFlow(ws);
	// Cambio de estado instantáneo (gramática de movimiento): se pinta antes de
	// que responda la API y se deshace si falla.
	const [overrides, setOverrides] = useState<Record<string, TaskStatus>>({});

	const toggle = (task: TodayTask, done: boolean) => {
		const status: TaskStatus = done ? "done" : "todo";
		setOverrides((current) => ({ ...current, [task.id]: status }));
		update.mutate(
			{ id: task.id, changes: { status } },
			{
				onError: (err) => {
					toast.error(describeError(err, "tasks.update").title);
				},
				onSettled: () =>
					setOverrides((current) => {
						const { [task.id]: _, ...rest } = current;
						return rest;
					}),
			},
		);
	};

	if (error) {
		return (
			<ErrorNotice
				error={error}
				scope="hoy.tasks"
				onRetry={onRetry}
				className="mt-[18px]"
			/>
		);
	}

	return (
		<div className="mt-[18px]">
			<table className="w-full border-collapse text-left">
				<caption className="sr-only">
					Tareas de hoy, atrasadas y en curso
				</caption>
				<thead>
					<tr className="border-b border-rule">
						<th scope="col" className="w-8 py-2 pr-1.5 pl-1.5">
							<span className="sr-only">Estado</span>
						</th>
						<th scope="col" className="label-caps px-1.5 py-2">
							Tarea
						</th>
						<th
							scope="col"
							className="label-caps hidden px-1.5 py-2 md:table-cell"
						>
							Proyecto
						</th>
						<th scope="col" className="label-caps px-1.5 py-2">
							Vence
						</th>
						{timeAvailable ? (
							<th scope="col" className="label-caps px-1.5 py-2 text-right">
								Tiempo
							</th>
						) : null}
						<th scope="col" className="w-10 py-2">
							<span className="sr-only">Temporizador</span>
						</th>
					</tr>
				</thead>
				<tbody>
					{isLoading
						? Array.from({ length: 3 }, (_, i) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: filas de carga sin identidad propia
								<tr key={i} className="border-b border-rule-soft">
									<td colSpan={6} className="py-3">
										<Skeleton className="h-4 w-full" />
									</td>
								</tr>
							))
						: tasks.map((task) => {
								const status = overrides[task.id] ?? task.status;
								const mark = markForTask(status);
								const seconds = secondsByTask.get(task.id) ?? 0;
								const isRunning = runningTaskId === task.id;
								return (
									<tr key={task.id} className="group border-b border-rule-soft">
										<td className="py-[11px] pr-1.5 pl-1.5 align-middle">
											<StateMarkToggle
												state={mark}
												subject={task.title}
												disabled={!canWrite}
												onToggle={(done) => toggle(task, done)}
											/>
										</td>
										<td
											className={cn(
												"px-1.5 py-[11px] font-semibold",
												status === "done" && "text-paper-3",
											)}
										>
											<span className="flex items-center gap-2">
												<ProjectInk
													project={task.project}
													className="md:hidden"
												/>
												<a
													href={routes.project(ws, task.project.id)}
													className="hover:underline"
												>
													{task.title}
												</a>
											</span>
										</td>
										<td className="hidden max-w-[11rem] px-1.5 py-[11px] md:table-cell">
											<ProjectInk project={task.project} variant="tag" />
										</td>
										<td
											className={cn(
												"px-1.5 py-[11px] whitespace-nowrap",
												task.overdue
													? "font-semibold text-ink-fucsia"
													: "text-paper-2",
											)}
										>
											{task.due_date ? formatDue(task.due_date, today) : "—"}
											{task.overdue ? (
												<span className="sr-only"> (atrasada)</span>
											) : null}
										</td>
										{timeAvailable ? (
											<td className="tabular px-1.5 py-[11px] text-right font-semibold text-ink-amarillo">
												{seconds > 0 ? (
													formatHoursMinutes(seconds)
												) : (
													<span className="text-paper-4">0:00</span>
												)}
											</td>
										) : null}
										<td className="py-[11px] text-right">
											{canWrite && status !== "done" && !isRunning ? (
												<Button
													variant="ghost"
													size="icon-sm"
													className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100"
													aria-label={`Iniciar el temporizador en «${task.title}»`}
													onClick={() =>
														flow.start({
															project_id: task.project.id,
															task_id: task.id,
														})
													}
												>
													<PlayIcon
														aria-hidden="true"
														className="fill-current text-ink-amarillo"
													/>
												</Button>
											) : isRunning ? (
												<span
													className="inline-flex size-8 items-center justify-center"
													title="En marcha"
												>
													<span
														aria-hidden="true"
														className="size-2.5 bg-ink-fucsia"
													/>
													<span className="sr-only">
														Temporizador en marcha en esta tarea
													</span>
												</span>
											) : null}
										</td>
									</tr>
								);
							})}
				</tbody>
			</table>
			{!isLoading && tasks.length === 0 ? (
				<p className="border-b border-rule-soft py-5 text-sm text-paper-3">
					Nada vence hoy. Aquí aparecen las tareas en curso, las que vencen hoy
					y las atrasadas de tus proyectos activos.{" "}
					<a
						href={routes.projects(ws)}
						className="font-semibold text-paper underline"
					>
						Ver proyectos
					</a>
				</p>
			) : null}
			{flow.dialog}
		</div>
	);
}

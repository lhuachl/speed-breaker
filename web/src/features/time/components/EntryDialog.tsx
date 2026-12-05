import { CornerDownRightIcon } from "lucide-react";
import { type SubmitEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { Project } from "@/hooks/use-projects";
import type { TimeEntry } from "@/hooks/use-timer";
import { type DescribedError, describeError } from "@/lib/errors";
import { inkFor } from "@/lib/inks";
import { addDays, formatDurationWords } from "@/lib/time";
import { useProjectTasks } from "../../projects/hooks";
import { useCreateEntry, useUpdateEntry } from "../hooks";
import { intervalFrom, isClock, zonedParts } from "../zoned";

const NONE = "none";

interface EntryDialogProps {
	ws: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Entrada a editar; sin ella, se crea una manual. */
	entry?: TimeEntry | null;
	projects: Project[];
	timeZone: string;
	today: string;
	/** Proyecto propuesto al crear. */
	defaultProjectId?: string | null;
	/** Día propuesto al crear. */
	defaultDay?: string | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Hora local (redondeada a 5 min) de ahora, en la zona del workspace. */
function nowClock(timeZone: string): string {
	const { time } = zonedParts(new Date(), timeZone);
	const [h = 0, m = 0] = time.split(":").map(Number);
	const rounded = Math.floor(m / 5) * 5;
	return `${pad(h)}:${pad(rounded)}`;
}

function minusHour(clock: string): string {
	const [h = 0, m = 0] = clock.split(":").map(Number);
	return `${pad(Math.max(0, h - 1))}:${pad(m)}`;
}

/**
 * Entrada manual: día, inicio y fin en la zona del workspace, proyecto y
 * tarea (siempre del mismo proyecto), facturable y nota. Si el fin no es
 * posterior al inicio, la entrada termina al día siguiente.
 */
export function EntryDialog({
	ws,
	open,
	onOpenChange,
	entry,
	projects,
	timeZone,
	today,
	defaultProjectId,
	defaultDay,
}: EntryDialogProps) {
	const id = useId();
	const create = useCreateEntry(ws);
	const update = useUpdateEntry(ws);
	const [day, setDay] = useState(today);
	const [start, setStart] = useState("09:00");
	const [end, setEnd] = useState("10:00");
	const [project, setProject] = useState(NONE);
	const [task, setTask] = useState(NONE);
	const [billable, setBillable] = useState(false);
	const [note, setNote] = useState("");
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [apiError, setApiError] = useState<DescribedError | null>(null);
	const tasks = useProjectTasks(ws, project === NONE ? "" : project);
	const editing = Boolean(entry);
	const pending = create.isPending || update.isPending;

	// biome-ignore lint/correctness/useExhaustiveDependencies: se reinicia al abrir
	useEffect(() => {
		if (!open) return;
		setErrors({});
		setApiError(null);
		if (entry) {
			const s = zonedParts(entry.started_at, timeZone);
			setDay(s.day);
			setStart(s.time);
			setEnd(
				entry.stopped_at
					? zonedParts(entry.stopped_at, timeZone).time
					: nowClock(timeZone),
			);
			setProject(entry.project_id ?? NONE);
			setTask(entry.task_id ?? NONE);
			setBillable(entry.billable);
			setNote(entry.note ?? "");
		} else {
			const d = defaultDay ?? today;
			const endClock = d === today ? nowClock(timeZone) : "10:00";
			setDay(d);
			setEnd(endClock);
			setStart(d === today ? minusHour(endClock) : "09:00");
			const proposed =
				defaultProjectId && projects.some((p) => p.id === defaultProjectId)
					? defaultProjectId
					: NONE;
			setProject(proposed);
			setTask(NONE);
			setBillable(false);
			setNote("");
		}
	}, [open]);

	const valid = Boolean(day) && isClock(start) && isClock(end);
	const interval = valid ? intervalFrom(day, start, end, timeZone) : null;
	const seconds = interval
		? Math.round(
				(interval.stoppedAt.getTime() - interval.startedAt.getTime()) / 1000,
			)
		: 0;
	const fieldError = (f: string) => errors[f] ?? apiError?.fields[f];

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setApiError(null);
		const next: Record<string, string> = {};
		if (!day) next.day = "Elige el día.";
		if (!isClock(start))
			next.started_at = "Escribe la hora de inicio, como 09:30.";
		if (!isClock(end)) next.stopped_at = "Escribe la hora de fin, como 11:00.";
		if (valid && start === end)
			next.stopped_at = "El fin debe ser distinto del inicio.";
		if (task !== NONE && project === NONE)
			next.task_id = "Una tarea necesita su proyecto.";
		setErrors(next);
		if (Object.keys(next).length > 0 || !interval) return;

		const body = {
			started_at: interval.startedAt.toISOString(),
			stopped_at: interval.stoppedAt.toISOString(),
			project_id: project === NONE ? null : project,
			task_id: task === NONE ? null : task,
			billable,
			note: note.trim() ? note.trim() : null,
		};
		const fail = (e: unknown) =>
			setApiError(describeError(e, editing ? "time.update" : "time.create"));
		if (entry) {
			update.mutate(
				{ id: entry.id, changes: body },
				{
					onSuccess: () => {
						toast.success("Entrada guardada.");
						onOpenChange(false);
					},
					onError: fail,
				},
			);
		} else {
			create.mutate(body, {
				onSuccess: () => {
					toast.success("Entrada añadida.");
					onOpenChange(false);
				},
				onError: fail,
			});
		}
	};

	const taskOptions = (tasks.data ?? []).filter(
		(t) => t.status !== "cancelled" || t.id === task,
	);
	const general =
		apiError && Object.keys(apiError.fields).length === 0 ? apiError : null;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle className="display text-3xl">
						{editing ? "Editar entrada" : "Nueva entrada"}
					</DialogTitle>
					<DialogDescription className="text-paper-3">
						Horas en la zona del workspace ({timeZone}).
					</DialogDescription>
				</DialogHeader>
				<form
					onSubmit={submit}
					noValidate
					className="flex flex-col gap-4"
					aria-label={editing ? "Editar entrada" : "Nueva entrada"}
				>
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
						<div className="col-span-2 flex flex-col gap-2 sm:col-span-1">
							<Label htmlFor={`${id}-day`}>Día</Label>
							<Input
								id={`${id}-day`}
								type="date"
								value={day}
								max={addDays(today, 1)}
								onChange={(e) => setDay(e.target.value)}
								aria-invalid={Boolean(fieldError("day"))}
								aria-describedby={`${id}-when-msg`}
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-start`}>Inicio</Label>
							<Input
								id={`${id}-start`}
								type="time"
								value={start}
								onChange={(e) => setStart(e.target.value)}
								className="tabular"
								aria-invalid={Boolean(fieldError("started_at"))}
								aria-describedby={`${id}-when-msg`}
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-end`}>Fin</Label>
							<Input
								id={`${id}-end`}
								type="time"
								value={end}
								onChange={(e) => setEnd(e.target.value)}
								className="tabular"
								aria-invalid={Boolean(fieldError("stopped_at"))}
								aria-describedby={`${id}-when-msg`}
							/>
						</div>
						<div className="col-span-2 sm:col-span-3">
							<FieldMessage
								id={`${id}-when-msg`}
								error={
									fieldError("day") ??
									fieldError("started_at") ??
									fieldError("stopped_at")
								}
								hint={
									interval && seconds > 0
										? `${formatDurationWords(seconds)}${interval.nextDay ? ", termina al día siguiente" : ""}.`
										: undefined
								}
							/>
						</div>
					</div>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-project`}>Proyecto</Label>
							<Select
								value={project}
								onValueChange={(v) => {
									setProject(v);
									setTask(NONE);
								}}
							>
								<SelectTrigger
									id={`${id}-project`}
									className="w-full"
									aria-invalid={Boolean(fieldError("project_id"))}
									aria-describedby={`${id}-project-msg`}
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent className="max-h-72">
									<SelectItem value={NONE}>Sin proyecto</SelectItem>
									{projects.map((p) => (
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
							<FieldMessage
								id={`${id}-project-msg`}
								error={fieldError("project_id")}
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-task`}>Tarea</Label>
							<Select
								value={task}
								onValueChange={setTask}
								disabled={project === NONE}
							>
								<SelectTrigger
									id={`${id}-task`}
									className="w-full"
									aria-invalid={Boolean(fieldError("task_id"))}
									aria-describedby={`${id}-task-msg`}
								>
									<SelectValue
										placeholder={
											project === NONE ? "Elige antes el proyecto" : "Sin tarea"
										}
									/>
								</SelectTrigger>
								<SelectContent className="max-h-72">
									<SelectItem value={NONE}>Sin tarea</SelectItem>
									{taskOptions.map((t) => (
										<SelectItem key={t.id} value={t.id}>
											{t.parent_task_id ? (
												<CornerDownRightIcon
													aria-label="Subtarea:"
													className="size-3.5"
												/>
											) : null}
											{t.title}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<FieldMessage
								id={`${id}-task-msg`}
								error={fieldError("task_id")}
								hint={
									project !== NONE &&
									tasks.isSuccess &&
									taskOptions.length === 0
										? "Este proyecto no tiene tareas."
										: undefined
								}
							/>
						</div>
					</div>

					<div className="flex items-center gap-3">
						<Switch
							id={`${id}-billable`}
							checked={billable}
							onCheckedChange={setBillable}
						/>
						<Label htmlFor={`${id}-billable`}>Facturable</Label>
					</div>

					<div className="flex flex-col gap-2">
						<Label htmlFor={`${id}-note`}>Nota</Label>
						<Textarea
							id={`${id}-note`}
							value={note}
							onChange={(e) => setNote(e.target.value)}
							rows={3}
							maxLength={2000}
							placeholder="p. ej. qué hiciste, para quién…"
							aria-invalid={Boolean(fieldError("note"))}
							aria-describedby={`${id}-note-msg`}
						/>
						<FieldMessage id={`${id}-note-msg`} error={fieldError("note")} />
					</div>

					<FormError error={general} />

					<DialogFooter>
						<Button
							type="button"
							variant="ghost"
							onClick={() => onOpenChange(false)}
						>
							Cancelar
						</Button>
						<Button type="submit" disabled={pending}>
							{pending
								? "Guardando…"
								: editing
									? "Guardar entrada"
									: "Añadir entrada"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

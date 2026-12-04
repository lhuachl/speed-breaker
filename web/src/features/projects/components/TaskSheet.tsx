import { TrashIcon } from "lucide-react";
import { type SubmitEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { type Task, useUpdateTask } from "@/hooks/use-tasks";
import { type DescribedError, describeError } from "@/lib/errors";
import type { Member } from "../hooks";
import {
	TASK_PRIORITIES,
	TASK_PRIORITY_LABEL,
	TASK_STATUS_LABEL,
	TASK_STATUSES,
	type TaskPriority,
	type TaskStatus,
} from "../labels";

const NONE = "none";

interface TaskSheetProps {
	ws: string;
	task: Task | null;
	members: Member[];
	writable: boolean;
	onOpenChange: (open: boolean) => void;
	onDelete: (task: Task) => void;
}

/** Detalle de una tarea: todos sus campos, editables con rol de editor. */
export function TaskSheet({
	ws,
	task,
	members,
	writable,
	onOpenChange,
	onDelete,
}: TaskSheetProps) {
	const id = useId();
	const update = useUpdateTask(ws);
	const [title, setTitle] = useState("");
	const [description, setDescription] = useState("");
	const [status, setStatus] = useState<TaskStatus>("todo");
	const [priority, setPriority] = useState<TaskPriority>("medium");
	const [assignee, setAssignee] = useState(NONE);
	const [start, setStart] = useState("");
	const [due, setDue] = useState("");
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [apiError, setApiError] = useState<DescribedError | null>(null);

	useEffect(() => {
		if (!task) return;
		setTitle(task.title);
		setDescription(task.description ?? "");
		setStatus(task.status);
		setPriority(task.priority);
		setAssignee(task.assignee_id ?? NONE);
		setStart(task.start_date ?? "");
		setDue(task.due_date ?? "");
		setErrors({});
		setApiError(null);
	}, [task]);

	const fieldError = (f: string) => errors[f] ?? apiError?.fields[f];

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		if (!task) return;
		setApiError(null);
		const next: Record<string, string> = {};
		if (!title.trim()) next.title = "Escribe un título.";
		if (start && due && due < start)
			next.due_date = "La fecha límite no puede ser anterior a la de inicio.";
		setErrors(next);
		if (Object.keys(next).length > 0) return;
		update.mutate(
			{
				id: task.id,
				changes: {
					title: title.trim(),
					description: description.trim() ? description : null,
					status,
					priority,
					assignee_id: assignee === NONE ? null : assignee,
					start_date: start || null,
					due_date: due || null,
				},
			},
			{
				onSuccess: () => {
					toast.success("Tarea guardada.");
					onOpenChange(false);
				},
				onError: (e) => setApiError(describeError(e, "tasks.update")),
			},
		);
	};

	return (
		<Sheet open={task !== null} onOpenChange={onOpenChange}>
			<SheetContent className="w-full overflow-y-auto border-rule sm:max-w-md">
				<SheetHeader className="border-b border-rule p-5">
					<SheetTitle className="display pr-6 text-[34px] leading-[0.95] break-words">
						{task?.title ?? "Tarea"}
					</SheetTitle>
					<SheetDescription className="text-paper-3">
						{writable
							? "Cambia lo que necesites y guarda."
							: "Tu rol es de lectura: puedes ver la tarea, no cambiarla."}
					</SheetDescription>
				</SheetHeader>
				<form
					onSubmit={submit}
					noValidate
					className="flex flex-col gap-5 px-5 pb-8"
					aria-label="Editar tarea"
				>
					<fieldset disabled={!writable} className="flex flex-col gap-5">
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-title`}>Título</Label>
							<Input
								id={`${id}-title`}
								value={title}
								onChange={(e) => setTitle(e.target.value)}
								maxLength={500}
								aria-invalid={Boolean(fieldError("title"))}
								aria-describedby={`${id}-title-msg`}
							/>
							<FieldMessage
								id={`${id}-title-msg`}
								error={fieldError("title")}
							/>
						</div>
						<div className="grid grid-cols-2 gap-3">
							<div className="flex flex-col gap-2">
								<Label htmlFor={`${id}-status`}>Estado</Label>
								<Select
									value={status}
									onValueChange={(v) => setStatus(v as TaskStatus)}
									disabled={!writable}
								>
									<SelectTrigger id={`${id}-status`} className="w-full">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{TASK_STATUSES.map((s) => (
											<SelectItem key={s} value={s}>
												{TASK_STATUS_LABEL[s]}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<div className="flex flex-col gap-2">
								<Label htmlFor={`${id}-priority`}>Prioridad</Label>
								<Select
									value={priority}
									onValueChange={(v) => setPriority(v as TaskPriority)}
									disabled={!writable}
								>
									<SelectTrigger id={`${id}-priority`} className="w-full">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{TASK_PRIORITIES.map((p) => (
											<SelectItem key={p} value={p}>
												{TASK_PRIORITY_LABEL[p]}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-assignee`}>Responsable</Label>
							<Select
								value={assignee}
								onValueChange={setAssignee}
								disabled={!writable}
							>
								<SelectTrigger id={`${id}-assignee`} className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value={NONE}>Sin asignar</SelectItem>
									{members.map((m) => (
										<SelectItem key={m.user_id} value={m.user_id}>
											{m.display_name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className="grid grid-cols-2 gap-3">
							<div className="flex flex-col gap-2">
								<Label htmlFor={`${id}-start`}>Inicio</Label>
								<Input
									id={`${id}-start`}
									type="date"
									value={start}
									onChange={(e) => setStart(e.target.value)}
								/>
							</div>
							<div className="flex flex-col gap-2">
								<Label htmlFor={`${id}-due`}>Vence</Label>
								<Input
									id={`${id}-due`}
									type="date"
									value={due}
									min={start || undefined}
									onChange={(e) => setDue(e.target.value)}
									aria-invalid={Boolean(fieldError("due_date"))}
									aria-describedby={`${id}-due-msg`}
								/>
							</div>
							<div className="col-span-2">
								<FieldMessage
									id={`${id}-due-msg`}
									error={fieldError("due_date")}
								/>
							</div>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-description`}>Descripción</Label>
							<Textarea
								id={`${id}-description`}
								value={description}
								onChange={(e) => setDescription(e.target.value)}
								rows={6}
								maxLength={100_000}
								aria-describedby={`${id}-description-msg`}
							/>
							<FieldMessage
								id={`${id}-description-msg`}
								hint="Admite markdown."
							/>
						</div>
					</fieldset>
					<FormError
						error={
							apiError && Object.keys(apiError.fields).length === 0
								? apiError
								: null
						}
					/>
					{writable ? (
						<div className="flex flex-wrap items-center gap-3">
							<Button type="submit" disabled={update.isPending}>
								{update.isPending ? "Guardando…" : "Guardar tarea"}
							</Button>
							<Button
								type="button"
								variant="ghost"
								onClick={() => onOpenChange(false)}
							>
								Cancelar
							</Button>
							<Button
								type="button"
								variant="ghost"
								className="ml-auto text-ink-fucsia hover:text-ink-fucsia"
								onClick={() => task && onDelete(task)}
							>
								<TrashIcon aria-hidden="true" />
								Eliminar
							</Button>
						</div>
					) : null}
				</form>
			</SheetContent>
		</Sheet>
	);
}

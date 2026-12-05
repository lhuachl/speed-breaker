import {
	ArrowDownIcon,
	ArrowUpIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	CircleSlashIcon,
	CornerDownRightIcon,
	EllipsisIcon,
	PlayIcon,
	PlusIcon,
	TimerIcon,
	TrashIcon,
} from "lucide-react";
import { type SubmitEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { markForTask, StateMarkToggle } from "@/components/ink/StateMark";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage } from "@/components/states/FormError";
import { useStartTimerFlow } from "@/components/timer/useStartTimerFlow";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { Project } from "@/hooks/use-projects";
import {
	type Task,
	type UpdateTaskInput,
	useUpdateTask,
} from "@/hooks/use-tasks";
import { useTimer } from "@/hooks/use-timer";
import { describeError } from "@/lib/errors";
import { inkFor } from "@/lib/inks";
import { formatDue } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
	type Member,
	useCreateTask,
	useDeleteTask,
	useMembers,
	useMoveTask,
	useProjectTasks,
} from "../hooks";
import {
	TASK_PRIORITIES,
	TASK_PRIORITY_LABEL,
	TASK_PRIORITY_TONE,
	TASK_STATUS_LABEL,
	TASK_STATUSES,
	type TaskPriority,
} from "../labels";
import {
	buildTaskTree,
	descendantCount,
	swapPositions,
	type TaskRow,
	visibleRows,
} from "../tree";
import { useSearchParam } from "../url";
import { TaskSheet } from "./TaskSheet";

const ALL = "all";
const OPEN = "open";
const NONE = "none";

interface TaskTreeProps {
	ws: string;
	project: Project;
	writable: boolean;
	today: string | null;
}

/**
 * Tareas del proyecto en árbol: marca de estado, prioridad, responsable,
 * vencimiento y temporizador por fila; subtareas plegables; alta en línea;
 * subir y bajar entre hermanas; filtros que conservan el contexto del padre.
 */
export function TaskTree({ ws, project, writable, today }: TaskTreeProps) {
	const tasks = useProjectTasks(ws, project.id);
	const members = useMembers(ws);
	const update = useUpdateTask(ws);
	const move = useMoveTask(ws);
	const remove = useDeleteTask(ws);
	const timer = useTimer(ws);
	const flow = useStartTimerFlow(ws);
	const [status, setStatus] = useState<string>(ALL);
	const [priority, setPriority] = useState<string>(ALL);
	const [assignee, setAssignee] = useState<string>(ALL);
	const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
	const [addingUnder, setAddingUnder] = useState<string | null>(null);
	const [selected, setSelected] = useState<Task | null>(null);
	const [deleting, setDeleting] = useState<Task | null>(null);
	// `?tarea=<id>` (p. ej. desde una mención en una página) abre su ficha.
	const [taskParam, setTaskParam] = useSearchParam("tarea");
	useEffect(() => {
		if (!taskParam || !tasks.data) return;
		const target = tasks.data.find((task) => task.id === taskParam);
		if (target) setSelected(target);
		setTaskParam(null);
	}, [taskParam, tasks.data, setTaskParam]);

	const memberList = members.data ?? [];
	const memberName = useMemo(
		() => new Map(memberList.map((m) => [m.user_id, m.display_name])),
		[memberList],
	);

	const filtered = status !== ALL || priority !== ALL || assignee !== ALL;
	const rows = useMemo(() => {
		const matches = (task: Task) => {
			if (
				status === OPEN &&
				(task.status === "done" || task.status === "cancelled")
			)
				return false;
			if (status !== ALL && status !== OPEN && task.status !== status)
				return false;
			if (priority !== ALL && task.priority !== priority) return false;
			if (assignee === NONE && task.assignee_id) return false;
			if (
				assignee !== ALL &&
				assignee !== NONE &&
				task.assignee_id !== assignee
			)
				return false;
			return true;
		};
		return visibleRows(buildTaskTree(tasks.data ?? []), {
			matches: filtered ? matches : undefined,
			collapsed,
		});
	}, [tasks.data, status, priority, assignee, collapsed, filtered]);

	const all = tasks.data ?? [];
	const doneCount = all.filter((t) => t.status === "done").length;
	const runningTaskId = timer.data?.running?.task_id ?? null;

	const change = (task: Task, changes: UpdateTaskInput) =>
		update.mutate(
			{ id: task.id, changes },
			{ onError: (e) => toast.error(describeError(e, "tasks.update").title) },
		);

	const reorder = (row: TaskRow, direction: -1 | 1) =>
		move.mutate(swapPositions(row.siblings, row.index, direction), {
			onError: (e) => toast.error(describeError(e, "tasks.move").title),
		});

	const toggleCollapsed = (id: string) =>
		setCollapsed((current) => {
			const next = new Set(current);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	if (tasks.error) {
		return (
			<ErrorNotice
				error={tasks.error}
				scope="projects.detail"
				onRetry={() => tasks.refetch()}
			/>
		);
	}

	return (
		<section aria-labelledby="tasks-title" className="flex flex-col gap-4">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<h2 id="tasks-title" className="display text-[40px] leading-none">
					Tareas
					{tasks.isSuccess ? (
						<span className="ml-3 align-middle font-sans text-sm font-semibold tracking-normal text-paper-3 normal-case">
							{doneCount} de {all.length} hechas
						</span>
					) : null}
				</h2>
				<div className="flex flex-wrap items-center gap-2">
					<FilterSelect
						label="Estado"
						value={status}
						onChange={setStatus}
						options={[
							[OPEN, "Abiertas"],
							[ALL, "Todos los estados"],
							...TASK_STATUSES.map(
								(s) => [s, TASK_STATUS_LABEL[s]] as [string, string],
							),
						]}
					/>
					<FilterSelect
						label="Prioridad"
						value={priority}
						onChange={setPriority}
						options={[
							[ALL, "Toda prioridad"],
							...TASK_PRIORITIES.map(
								(p) => [p, TASK_PRIORITY_LABEL[p]] as [string, string],
							),
						]}
					/>
					<FilterSelect
						label="Responsable"
						value={assignee}
						onChange={setAssignee}
						options={[
							[ALL, "Cualquier responsable"],
							[NONE, "Sin asignar"],
							...memberList.map(
								(m) => [m.user_id, m.display_name] as [string, string],
							),
						]}
					/>
				</div>
			</div>

			{tasks.isLoading ? (
				<div
					className="flex flex-col gap-2"
					role="status"
					aria-label="Cargando tareas"
				>
					{[0, 1, 2, 3].map((i) => (
						<Skeleton key={i} className="h-10 w-full" />
					))}
				</div>
			) : all.length === 0 ? (
				<div className="flex flex-col gap-2 border border-rule p-5">
					<p className="font-semibold">Este proyecto aún no tiene tareas.</p>
					<p className="max-w-[60ch] text-paper-3">
						{writable
							? "Escribe la primera abajo y pulsa Intro. Cada tarea puede tener subtareas, responsable y fecha, y arrancar el temporizador con un clic."
							: "Cuando alguien con permiso de edición las cree, aparecerán aquí."}
					</p>
				</div>
			) : rows.length === 0 ? (
				<p className="border border-rule p-5 text-paper-3">
					Ninguna tarea cumple estos filtros.{" "}
					<button
						type="button"
						className="font-semibold text-ink-amarillo underline"
						onClick={() => {
							setStatus(ALL);
							setPriority(ALL);
							setAssignee(ALL);
						}}
					>
						Quitar filtros
					</button>
				</p>
			) : (
				<table className="w-full border-collapse text-sm">
					<caption className="sr-only">
						Tareas de {project.name}. Las subtareas van sangradas bajo su tarea.
					</caption>
					<thead>
						<tr className="border-b border-rule text-left">
							<th scope="col" className="w-8 py-2">
								<span className="sr-only">Estado</span>
							</th>
							<th scope="col" className="label-caps px-2 py-2">
								Tarea
							</th>
							<th
								scope="col"
								className="label-caps hidden w-[120px] px-2 py-2 md:table-cell"
							>
								Prioridad
							</th>
							<th
								scope="col"
								className="label-caps hidden w-[170px] px-2 py-2 lg:table-cell"
							>
								Responsable
							</th>
							<th
								scope="col"
								className="label-caps hidden w-[150px] px-2 py-2 sm:table-cell"
							>
								Vence
							</th>
							<th scope="col" className="w-[76px] py-2">
								<span className="sr-only">Acciones</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<TaskTableRow
								key={row.task.id}
								row={row}
								project={project}
								writable={writable}
								today={today}
								members={memberList}
								memberName={memberName}
								collapsed={collapsed.has(row.task.id)}
								running={runningTaskId === row.task.id}
								adding={addingUnder === row.task.id}
								onToggleCollapsed={() => toggleCollapsed(row.task.id)}
								onChange={(changes) => change(row.task, changes)}
								onOpen={() => setSelected(row.task)}
								onMove={(d) => reorder(row, d)}
								onAddSubtask={() => {
									setAddingUnder(row.task.id);
									setCollapsed((c) => {
										const next = new Set(c);
										next.delete(row.task.id);
										return next;
									});
								}}
								onCancelAdd={() => setAddingUnder(null)}
								onStart={() =>
									flow.start({ project_id: project.id, task_id: row.task.id })
								}
								onDelete={() => setDeleting(row.task)}
								ws={ws}
							/>
						))}
					</tbody>
				</table>
			)}

			{writable && tasks.isSuccess ? (
				<InlineTaskForm ws={ws} projectId={project.id} parentId={null} />
			) : null}

			<TaskSheet
				ws={ws}
				task={selected}
				members={memberList}
				writable={writable}
				onOpenChange={(open) => !open && setSelected(null)}
				onDelete={(task) => {
					setSelected(null);
					setDeleting(task);
				}}
			/>

			<Dialog
				open={deleting !== null}
				onOpenChange={(open) => !open && setDeleting(null)}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle className="display text-3xl">
							¿Eliminar la tarea?
						</DialogTitle>
						<DialogDescription className="text-paper-2">
							«{deleting?.title}» se borra para siempre
							{deleting && descendantCount(all, deleting.id) > 0
								? `, con sus ${descendantCount(all, deleting.id)} subtareas`
								: ""}
							. El tiempo registrado en ella se conserva, sin tarea.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setDeleting(null)}>
							Conservarla
						</Button>
						<Button
							variant="destructive"
							disabled={remove.isPending}
							onClick={() =>
								deleting &&
								remove.mutate(deleting.id, {
									onSuccess: () => {
										toast.success("Tarea eliminada.");
										setDeleting(null);
									},
									onError: (e) =>
										toast.error(describeError(e, "tasks.delete").title),
								})
							}
						>
							{remove.isPending ? "Eliminando…" : "Eliminar tarea"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			{flow.dialog}
		</section>
	);
}

function FilterSelect({
	label,
	value,
	onChange,
	options,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	options: [string, string][];
}) {
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger size="sm" aria-label={label} className="min-w-[9rem]">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map(([v, text]) => (
					<SelectItem key={v} value={v}>
						{text}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

interface RowProps {
	ws: string;
	row: TaskRow;
	project: Project;
	writable: boolean;
	today: string | null;
	members: Member[];
	memberName: Map<string, string>;
	collapsed: boolean;
	running: boolean;
	adding: boolean;
	onToggleCollapsed: () => void;
	onChange: (changes: UpdateTaskInput) => void;
	onOpen: () => void;
	onMove: (direction: -1 | 1) => void;
	onAddSubtask: () => void;
	onCancelAdd: () => void;
	onStart: () => void;
	onDelete: () => void;
}

function TaskTableRow({
	ws,
	row,
	project,
	writable,
	today,
	members,
	memberName,
	collapsed,
	running,
	adding,
	onToggleCollapsed,
	onChange,
	onOpen,
	onMove,
	onAddSubtask,
	onCancelAdd,
	onStart,
	onDelete,
}: RowProps) {
	const { task, depth, childCount, contextOnly } = row;
	const closed = task.status === "done" || task.status === "cancelled";
	const overdue = Boolean(
		today && task.due_date && task.due_date < today && !closed,
	);
	const indent = { paddingLeft: `${depth * 22}px` };
	// «Añadir subtarea» abre un campo con foco: el menú no debe devolver el foco
	// a su disparador al cerrarse (llega tarde y se lleva lo que se escribe).
	const keepFocus = useRef(false);
	return (
		<>
			<tr
				className={cn(
					"border-b border-rule-soft align-middle",
					contextOnly && "opacity-60",
				)}
				data-task-id={task.id}
			>
				<td className="py-2.5">
					<StateMarkToggle
						state={markForTask(task.status)}
						subject={task.title}
						disabled={!writable}
						onToggle={(done) => onChange({ status: done ? "done" : "todo" })}
					/>
				</td>
				<td className="px-2 py-2.5">
					<div className="flex items-start gap-1.5" style={indent}>
						{childCount > 0 ? (
							<button
								type="button"
								onClick={onToggleCollapsed}
								aria-expanded={!collapsed}
								aria-label={`${collapsed ? "Mostrar" : "Ocultar"} ${childCount} subtareas de «${task.title}»`}
								className="-ml-1 inline-flex size-6 shrink-0 items-center justify-center text-paper-3 hover:text-paper"
							>
								{collapsed ? (
									<ChevronRightIcon aria-hidden="true" className="size-4" />
								) : (
									<ChevronDownIcon aria-hidden="true" className="size-4" />
								)}
							</button>
						) : depth > 0 ? (
							<CornerDownRightIcon
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-paper-4"
							/>
						) : (
							<span className="inline-block w-5 shrink-0" />
						)}
						<div className="flex min-w-0 flex-col">
							<button
								type="button"
								onClick={onOpen}
								className={cn(
									"text-left font-semibold break-words hover:underline",
									task.status === "done" && "text-paper-3",
									task.status === "cancelled" &&
										"text-paper-4 line-through decoration-ink-fucsia decoration-2",
								)}
							>
								{task.title}
							</button>
							<span className="flex flex-wrap gap-x-2 text-[12px] text-paper-4">
								{task.status === "in_progress" ? (
									<span className="font-semibold text-ink-amarillo">
										En curso
									</span>
								) : null}
								{running ? (
									<span className="font-semibold text-ink-fucsia">
										Temporizador en marcha
									</span>
								) : null}
								{childCount > 0 && collapsed ? (
									<span>{childCount} subtareas</span>
								) : null}
								{task.due_date && today ? (
									<span
										className={cn(
											"sm:hidden",
											overdue && "font-semibold text-ink-fucsia",
										)}
									>
										Vence {formatDue(task.due_date, today).toLowerCase()}
									</span>
								) : null}
								{task.assignee_id ? (
									<span className="lg:hidden">
										{memberName.get(task.assignee_id) ?? "Miembro"}
									</span>
								) : null}
							</span>
						</div>
					</div>
				</td>
				<td className="hidden px-2 py-2.5 md:table-cell">
					{writable ? (
						<Select
							value={task.priority}
							onValueChange={(v) => onChange({ priority: v as TaskPriority })}
						>
							<SelectTrigger
								size="sm"
								aria-label={`Prioridad de «${task.title}»`}
								className={cn(
									"w-full border-transparent px-2 hover:border-field",
									TASK_PRIORITY_TONE[task.priority],
								)}
							>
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
					) : (
						<span className={TASK_PRIORITY_TONE[task.priority]}>
							{TASK_PRIORITY_LABEL[task.priority]}
						</span>
					)}
				</td>
				<td className="hidden px-2 py-2.5 lg:table-cell">
					{writable ? (
						<Select
							value={task.assignee_id ?? NONE}
							onValueChange={(v) =>
								onChange({ assignee_id: v === NONE ? null : v })
							}
						>
							<SelectTrigger
								size="sm"
								aria-label={`Responsable de «${task.title}»`}
								className="w-full border-transparent px-2 hover:border-field"
							>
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
					) : (
						<span className="text-paper-2">
							{task.assignee_id
								? (memberName.get(task.assignee_id) ?? "Miembro")
								: "Sin asignar"}
						</span>
					)}
				</td>
				<td className="hidden px-2 py-2.5 sm:table-cell">
					{writable ? (
						<DueCell
							task={task}
							overdue={overdue}
							onChange={(due) => onChange({ due_date: due })}
						/>
					) : task.due_date && today ? (
						<span
							className={cn(
								overdue ? "font-semibold text-ink-fucsia" : "text-paper-2",
							)}
						>
							{formatDue(task.due_date, today)}
						</span>
					) : (
						<span className="text-paper-4">—</span>
					)}
				</td>
				<td className="py-2.5">
					<div className="flex items-center justify-end gap-0.5">
						{writable && !closed ? (
							<Button
								variant="ghost"
								size="icon-sm"
								onClick={onStart}
								disabled={running}
								aria-label={
									running
										? `«${task.title}» ya está en marcha`
										: `Iniciar el temporizador en «${task.title}»`
								}
							>
								<PlayIcon
									aria-hidden="true"
									className="fill-current"
									style={{ color: inkFor(project).cssVar }}
								/>
							</Button>
						) : null}
						{writable ? (
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button
										variant="ghost"
										size="icon-sm"
										aria-label={`Más acciones de «${task.title}»`}
									>
										<EllipsisIcon aria-hidden="true" />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent
									align="end"
									className="min-w-52"
									onCloseAutoFocus={(event) => {
										if (keepFocus.current) event.preventDefault();
										keepFocus.current = false;
									}}
								>
									<DropdownMenuItem
										onSelect={() => {
											keepFocus.current = true;
											onAddSubtask();
										}}
									>
										<PlusIcon aria-hidden="true" />
										Añadir subtarea
									</DropdownMenuItem>
									{task.status !== "in_progress" && !closed ? (
										<DropdownMenuItem
											onSelect={() => onChange({ status: "in_progress" })}
										>
											<TimerIcon aria-hidden="true" />
											Marcar en curso
										</DropdownMenuItem>
									) : null}
									{task.status !== "cancelled" ? (
										<DropdownMenuItem
											onSelect={() => onChange({ status: "cancelled" })}
										>
											<CircleSlashIcon aria-hidden="true" />
											Cancelar tarea
										</DropdownMenuItem>
									) : (
										<DropdownMenuItem
											onSelect={() => onChange({ status: "todo" })}
										>
											<CircleSlashIcon aria-hidden="true" />
											Reabrir tarea
										</DropdownMenuItem>
									)}
									<DropdownMenuSeparator />
									<DropdownMenuItem
										disabled={row.index === 0}
										onSelect={() => onMove(-1)}
									>
										<ArrowUpIcon aria-hidden="true" />
										Subir
									</DropdownMenuItem>
									<DropdownMenuItem
										disabled={row.index === row.siblings.length - 1}
										onSelect={() => onMove(1)}
									>
										<ArrowDownIcon aria-hidden="true" />
										Bajar
									</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem variant="destructive" onSelect={onDelete}>
										<TrashIcon aria-hidden="true" />
										Eliminar
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						) : null}
					</div>
				</td>
			</tr>
			{adding ? (
				<tr className="border-b border-rule-soft">
					<td />
					<td colSpan={5} className="px-2 py-2.5">
						<div style={{ paddingLeft: `${(depth + 1) * 22}px` }}>
							<InlineTaskForm
								ws={ws}
								projectId={project.id}
								parentId={task.id}
								parentTitle={task.title}
								autoFocus
								onDone={onCancelAdd}
							/>
						</div>
					</td>
				</tr>
			) : null}
		</>
	);
}

/**
 * Vencimiento editable en la fila. Sin fecha, un botón discreto «Sin fecha»
 * (el campo nativo vacío solo mostraría «dd/mm/aaaa» en cada fila).
 */
function DueCell({
	task,
	overdue,
	onChange,
}: {
	task: Task;
	overdue: boolean;
	onChange: (due: string | null) => void;
}) {
	const [editing, setEditing] = useState(false);
	if (!task.due_date && !editing) {
		return (
			<Button
				variant="ghost"
				size="sm"
				className="h-8 px-2 text-[13px] font-normal tracking-normal text-paper-4 normal-case"
				onClick={() => setEditing(true)}
				aria-label={`Poner fecha de vencimiento a «${task.title}»`}
			>
				Sin fecha
			</Button>
		);
	}
	return (
		<Input
			type="date"
			value={task.due_date ?? ""}
			aria-label={`Vencimiento de «${task.title}»`}
			// biome-ignore lint/a11y/noAutofocus: aparece al pulsar «Sin fecha»
			autoFocus={editing && !task.due_date}
			onBlur={() => setEditing(false)}
			onChange={(e) => onChange(e.target.value || null)}
			className={cn(
				"tabular h-8 border-transparent px-2 hover:border-field",
				overdue && "text-ink-fucsia",
			)}
		/>
	);
}

function InlineTaskForm({
	ws,
	projectId,
	parentId,
	parentTitle,
	autoFocus,
	onDone,
}: {
	ws: string;
	projectId: string;
	parentId: string | null;
	parentTitle?: string;
	autoFocus?: boolean;
	onDone?: () => void;
}) {
	const create = useCreateTask(ws, projectId);
	const [title, setTitle] = useState("");
	const [error, setError] = useState<string | undefined>();
	const inputId = `new-task-${parentId ?? "root"}`;
	const label = parentTitle
		? `Nueva subtarea de «${parentTitle}»`
		: "Nueva tarea";

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const value = title.trim();
		if (!value) {
			setError("Escribe el título de la tarea.");
			return;
		}
		setError(undefined);
		create.mutate(
			{ title: value, parent_task_id: parentId },
			{
				onSuccess: () => {
					setTitle("");
					if (parentId) onDone?.();
				},
				onError: (e) => {
					const described = describeError(e, "tasks.create");
					setError(
						described.fields.title ??
							described.fields.parent_task_id ??
							described.title,
					);
				},
			},
		);
	};

	return (
		<form onSubmit={submit} noValidate className="flex flex-col gap-1.5">
			<label htmlFor={inputId} className="sr-only">
				{label}
			</label>
			<div className="flex items-center gap-2">
				<Input
					id={inputId}
					value={title}
					onChange={(e) => setTitle(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Escape" && parentId) onDone?.();
					}}
					placeholder={
						parentTitle
							? "Título de la subtarea"
							: "Escribe una tarea y pulsa Intro"
					}
					maxLength={500}
					autoComplete="off"
					// biome-ignore lint/a11y/noAutofocus: se abre a petición desde «Añadir subtarea»
					autoFocus={autoFocus}
					aria-invalid={Boolean(error)}
					aria-describedby={`${inputId}-msg`}
					className="max-w-xl"
				/>
				<Button type="submit" variant="outline" disabled={create.isPending}>
					<PlusIcon aria-hidden="true" />
					{parentId ? "Añadir subtarea" : "Añadir tarea"}
				</Button>
				{parentId ? (
					<Button type="button" variant="ghost" onClick={onDone}>
						Cancelar
					</Button>
				) : null}
			</div>
			<FieldMessage id={`${inputId}-msg`} error={error} />
		</form>
	);
}

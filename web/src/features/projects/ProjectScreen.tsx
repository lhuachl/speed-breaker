import {
	ArrowLeftIcon,
	EllipsisIcon,
	PencilIcon,
	PlayIcon,
	TrashIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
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
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrencies } from "@/hooks/use-currencies";
import type { Project } from "@/hooks/use-projects";
import { useTimer } from "@/hooks/use-timer";
import { isApiError } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { inkFor } from "@/lib/inks";
import { formatAmount } from "@/lib/money";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { bindSeparators, cn } from "@/lib/utils";
import { ReadOnlyNote, useAccess } from "./access";
import { EconomicsPanel, type ProjectTab } from "./components/EconomicsPanel";
import { LinkedTransactions } from "./components/LinkedTransactions";
import { ProjectPages } from "./components/ProjectPages";
import { ProjectSheet } from "./components/ProjectSheet";
import { ProjectTime } from "./components/ProjectTime";
import { TaskTree } from "./components/TaskTree";
import { useDeleteProject, useProject, useProjectTasks } from "./hooks";
import { PROJECT_STATUS_LABEL } from "./labels";
import { useSearchParam } from "./url";

const TABS: [ProjectTab, string][] = [
	["tareas", "Tareas"],
	["rentabilidad", "Rentabilidad"],
	["transacciones", "Transacciones"],
	["tiempo", "Tiempo"],
	["paginas", "Páginas"],
];

function formatDay(day: string): string {
	const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
	return new Intl.DateTimeFormat("es-ES", {
		timeZone: "UTC",
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Ficha de un proyecto: su afiche (el nombre en Anton sobre su tinta, con
 * estado, tarifa y fechas) y las pestañas de tareas, rentabilidad,
 * transacciones vinculadas, tiempo y páginas.
 */
export function ProjectScreen({ ws, id }: { ws: string; id: string }) {
	const access = useAccess(ws);
	const project = useProject(ws, id);
	const [tabParam, setTabParam] = useSearchParam("tab");
	const tab: ProjectTab = TABS.some(([value]) => value === tabParam)
		? (tabParam as ProjectTab)
		: "tareas";
	const [editing, setEditing] = useState(false);

	if (access.notFound) return <WorkspaceMissing />;

	if (project.error) {
		const missing = isApiError(project.error) && project.error.status === 404;
		return (
			<div className="flex flex-col gap-4 p-4 sm:p-7">
				{missing ? (
					<>
						<h1 className="display text-[64px] leading-[0.85] sm:text-[96px]">
							Proyecto no encontrado
						</h1>
						<p className="max-w-[60ch] text-paper-2">
							Este proyecto no existe, se borró o es de otro workspace.
						</p>
						<a
							href={routes.projects(ws)}
							className="w-fit font-semibold text-ink-amarillo underline"
						>
							Ver todos los proyectos
						</a>
					</>
				) : (
					<ErrorNotice
						error={project.error}
						scope="projects.detail"
						onRetry={() => project.refetch()}
					/>
				)}
			</div>
		);
	}

	if (!project.data || !access.workspace) {
		return (
			<div
				className="flex flex-col gap-6 p-4 sm:p-7"
				role="status"
				aria-label="Cargando el proyecto"
			>
				<Skeleton className="h-[220px] w-full" />
				<Skeleton className="h-10 w-full max-w-xl" />
				<Skeleton className="h-40 w-full" />
			</div>
		);
	}

	const p = project.data;

	return (
		<div className="flex flex-col gap-7 p-4 sm:p-7">
			<a
				href={routes.projects(ws)}
				className="inline-flex w-fit items-center gap-1.5 text-[13px] font-semibold text-paper-3 hover:text-paper"
			>
				<ArrowLeftIcon aria-hidden="true" className="size-4" />
				Proyectos
			</a>

			<ProjectPoster
				ws={ws}
				project={p}
				writable={access.writable}
				admin={access.admin}
				onEdit={() => setEditing(true)}
			/>

			{p.description ? <Description text={p.description} /> : null}

			{!access.writable ? <ReadOnlyNote /> : null}

			<Tabs
				value={tab}
				onValueChange={(v) => setTabParam(v === "tareas" ? null : v)}
			>
				<TabsList aria-label="Secciones del proyecto">
					{TABS.map(([value, label]) => (
						<TabsTrigger key={value} value={value}>
							{label}
						</TabsTrigger>
					))}
				</TabsList>
				<TabsContent value="tareas">
					<TaskTree
						ws={ws}
						project={p}
						writable={access.writable}
						today={access.today}
					/>
				</TabsContent>
				<TabsContent value="rentabilidad">
					{access.today ? (
						<EconomicsPanel
							ws={ws}
							project={p}
							today={access.today}
							timeZone={access.timeZone}
							writable={access.writable}
							onNavigate={(next) =>
								setTabParam(next === "tareas" ? null : next)
							}
							onEditRate={() => setEditing(true)}
						/>
					) : null}
				</TabsContent>
				<TabsContent value="transacciones">
					{access.today ? (
						<LinkedTransactions
							ws={ws}
							project={p}
							writable={access.writable}
							timeZone={access.timeZone}
							today={access.today}
						/>
					) : null}
				</TabsContent>
				<TabsContent value="tiempo">
					{access.today ? (
						<ProjectTime
							ws={ws}
							project={p}
							today={access.today}
							timeZone={access.timeZone}
							writable={access.writable}
						/>
					) : null}
				</TabsContent>
				<TabsContent value="paginas">
					<ProjectPages ws={ws} project={p} writable={access.writable} />
				</TabsContent>
			</Tabs>

			<ProjectSheet
				ws={ws}
				open={editing}
				onOpenChange={setEditing}
				project={p}
			/>
		</div>
	);
}

/** Descripción del proyecto, recortada a tres líneas si es larga. */
function Description({ text }: { text: string }) {
	const [open, setOpen] = useState(false);
	const long = text.length > 220 || text.split("\n").length > 3;
	return (
		<div className="flex max-w-[72ch] flex-col items-start gap-1">
			<p
				id="project-description"
				className={cn(
					"text-[15px] leading-relaxed whitespace-pre-wrap text-paper-2",
					long && !open && "line-clamp-3",
				)}
			>
				{text}
			</p>
			{long ? (
				<button
					type="button"
					onClick={() => setOpen(!open)}
					aria-expanded={open}
					aria-controls="project-description"
					className="text-[13px] font-semibold text-paper-3 underline hover:text-paper"
				>
					{open ? "Ver menos" : "Ver toda la descripción"}
				</button>
			) : null}
		</div>
	);
}

function ProjectPoster({
	ws,
	project,
	writable,
	admin,
	onEdit,
}: {
	ws: string;
	project: Project;
	writable: boolean;
	admin: boolean;
	onEdit: () => void;
}) {
	const ink = inkFor(project);
	const currencies = useCurrencies(ws);
	const timer = useTimer(ws);
	const flow = useStartTimerFlow(ws);
	const [deleting, setDeleting] = useState(false);
	const running = timer.data?.running?.project_id === project.id;
	const rate = project.hourly_rate;
	const scale = rate ? currencies.byCode.get(rate.currency)?.scale : undefined;

	return (
		<header
			data-ink={ink.name}
			className="grid gap-5 p-5 text-ground sm:p-7 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-end xl:gap-x-10"
			style={{ background: ink.cssVar }}
		>
			<h1 className="display display-head text-balance text-[44px] leading-[1.08] break-words sm:text-[72px] xl:row-span-2 xl:text-[80px]">
				{bindSeparators(project.name)}
			</h1>
			<dl className="grid grid-cols-2 gap-x-8 gap-y-3 sm:flex sm:flex-wrap xl:grid xl:grid-cols-2">
				<PosterFact label="Estado">
					{PROJECT_STATUS_LABEL[project.status]}
				</PosterFact>
				<PosterFact label="Tarifa">
					{rate ? (
						<span className="tabular">
							{formatAmount(rate.amount, { scale })} {rate.currency}/h
						</span>
					) : (
						"Sin tarifa"
					)}
				</PosterFact>
				{project.start_date ? (
					<PosterFact label="Inicio">
						{formatDay(project.start_date)}
					</PosterFact>
				) : null}
				{project.due_date ? (
					<PosterFact label="Fecha límite">
						{formatDay(project.due_date)}
					</PosterFact>
				) : null}
			</dl>
			{writable ? (
				<div className="flex flex-wrap items-center gap-2">
					<Button
						variant="ink"
						size="lg"
						// Desactivado sobre la tinta del afiche: contorno y texto en negro
						// tinta (≥5,6:1 con cualquier tinta), sin el velo al 50 %.
						className="disabled:border disabled:border-ground disabled:bg-transparent disabled:text-ground disabled:opacity-100"
						disabled={
							running || flow.isPending || project.status === "archived"
						}
						onClick={() => flow.start({ project_id: project.id })}
					>
						<PlayIcon aria-hidden="true" className="fill-current" />
						{running ? "Temporizador en marcha" : "Iniciar temporizador"}
					</Button>
					<Button
						size="lg"
						variant="outline"
						className="border-ground text-ground hover:border-ground hover:bg-ground/10"
						onClick={onEdit}
					>
						<PencilIcon aria-hidden="true" />
						Editar
					</Button>
					{admin ? (
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									size="icon-lg"
									variant="outline"
									className="border-ground text-ground hover:border-ground hover:bg-ground/10"
									aria-label="Más acciones del proyecto"
								>
									<EllipsisIcon aria-hidden="true" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start">
								<DropdownMenuItem
									variant="destructive"
									onSelect={() => setDeleting(true)}
								>
									<TrashIcon aria-hidden="true" />
									Eliminar proyecto
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					) : null}
				</div>
			) : null}
			<DeleteProjectDialog
				ws={ws}
				project={project}
				open={deleting}
				onOpenChange={setDeleting}
			/>
			{flow.dialog}
		</header>
	);
}

function PosterFact({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex flex-col gap-0.5">
			<dt className="text-[11px] font-extrabold tracking-[0.12em] uppercase">
				{label}
			</dt>
			<dd className={cn("text-lg font-semibold")}>{children}</dd>
		</div>
	);
}

function DeleteProjectDialog({
	ws,
	project,
	open,
	onOpenChange,
}: {
	ws: string;
	project: Project;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const remove = useDeleteProject(ws);
	const tasks = useProjectTasks(ws, open ? project.id : "");
	const count = tasks.data?.length;
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle className="display text-3xl">
						¿Eliminar «{project.name}»?
					</DialogTitle>
					<DialogDescription asChild>
						<div className="flex flex-col gap-2 text-paper-2">
							<p>No se puede deshacer. Esto es lo que pasa:</p>
							<ul className="flex list-disc flex-col gap-1 pl-5">
								<li>
									Se borran el proyecto y{" "}
									{count === undefined
										? "todas sus tareas"
										: count === 1
											? "su única tarea"
											: `sus ${count} tareas`}
									, con sus subtareas.
								</li>
								<li>
									El tiempo registrado se conserva, sin proyecto ni tarea.
								</li>
								<li>
									Las transacciones vinculadas siguen en Finanzas; solo se
									pierde el vínculo.
								</li>
							</ul>
							<p>Si solo quieres sacarlo de la vista, cámbialo a Archivado.</p>
						</div>
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button variant="ghost" onClick={() => onOpenChange(false)}>
						Conservarlo
					</Button>
					<Button
						variant="destructive"
						disabled={remove.isPending}
						onClick={() =>
							remove.mutate(project.id, {
								onSuccess: () => {
									toast.success("Proyecto eliminado.");
									onOpenChange(false);
									void go(routes.projects(ws));
								},
								onError: (e) =>
									toast.error(describeError(e, "projects.delete").title),
							})
						}
					>
						{remove.isPending ? "Eliminando…" : "Eliminar proyecto"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export default island(ProjectScreen);

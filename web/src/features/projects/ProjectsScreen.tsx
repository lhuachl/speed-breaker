import {
	ArrowDownIcon,
	ArrowUpDownIcon,
	ArrowUpIcon,
	PlusIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrencies } from "@/hooks/use-currencies";
import { type Project, useProjects } from "@/hooks/use-projects";
import { INKS, type InkName, inkFor } from "@/lib/inks";
import { formatAmount } from "@/lib/money";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { formatDue, formatDurationWords, weekOf } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useSummary } from "../time/hooks";
import { ReadOnlyNote, useAccess } from "./access";
import { ProjectSheet } from "./components/ProjectSheet";
import { QuickTaskDialog } from "./components/QuickTaskDialog";
import { type ProjectSort, useProjectPages } from "./hooks";
import {
	PROJECT_STATUS_LABEL,
	PROJECT_STATUS_PLURAL,
	PROJECT_STATUSES,
	type ProjectStatus,
} from "./labels";
import { useSearchParam } from "./url";

type Column = "name" | "hours" | "created";
type Direction = "asc" | "desc";

const STATUS_TONE: Record<ProjectStatus, string> = {
	active: "text-paper",
	on_hold: "text-ink-naranja",
	completed: "text-ink-verde",
	archived: "text-paper-4",
};

/**
 * Proyectos: lista por estado con su tinta, tarifa, tus horas de esta semana
 * y fechas. Paginada por cursor; el orden por fecha de alta lo hace la API y
 * el de nombre u horas, sobre lo ya cargado.
 */
export function ProjectsScreen({ ws }: { ws: string }) {
	const access = useAccess(ws);
	const [statusParam, setStatusParam] = useSearchParam("estado");
	const status: ProjectStatus | null =
		statusParam === "todos"
			? null
			: PROJECT_STATUSES.includes(statusParam as ProjectStatus)
				? (statusParam as ProjectStatus)
				: "active";
	const [column, setColumn] = useState<Column>("created");
	const [direction, setDirection] = useState<Direction>("desc");
	const serverSort: ProjectSort =
		column === "created" && direction === "asc" ? "created_at" : "-created_at";
	const pages = useProjectPages(ws, status, serverSort);
	const all = useProjects(ws);
	const currencies = useCurrencies(ws);
	const week = access.today ? weekOf(access.today) : null;
	const summary = useSummary(ws, week?.from ?? null, week?.to ?? null);

	const [nuevo, setNuevo] = useSearchParam("nuevo");
	const [nueva, setNueva] = useSearchParam("nueva");
	const [sheetOpen, setSheetOpen] = useState(nuevo === "proyecto");

	const secondsByProject = useMemo(() => {
		const map = new Map<string, number>();
		for (const p of summary.data?.projects ?? []) {
			if (p.project_id) map.set(p.project_id, p.seconds);
		}
		return map;
	}, [summary.data]);

	const loaded = useMemo(
		() => (pages.data?.pages ?? []).flatMap((page) => page.data),
		[pages.data],
	);
	const rows = useMemo(() => {
		if (column === "created") return loaded;
		const sign = direction === "asc" ? 1 : -1;
		return [...loaded].sort((a, b) =>
			column === "name"
				? sign * a.name.localeCompare(b.name, "es", { sensitivity: "base" })
				: sign *
					((secondsByProject.get(a.id) ?? 0) -
						(secondsByProject.get(b.id) ?? 0)),
		);
	}, [loaded, column, direction, secondsByProject]);
	const maxSeconds = Math.max(
		0,
		...rows.map((p) => secondsByProject.get(p.id) ?? 0),
	);

	if (access.notFound) return <WorkspaceMissing />;

	const counts = new Map<ProjectStatus, number>();
	for (const p of all.data ?? [])
		counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
	const activeCount = counts.get("active") ?? 0;
	const workspaceEmpty = all.isSuccess && (all.data ?? []).length === 0;
	const usedInks = new Set((all.data ?? []).map((p) => p.color?.toLowerCase()));

	const sortBy = (next: Column) => {
		if (next === column) setDirection(direction === "asc" ? "desc" : "asc");
		else {
			setColumn(next);
			setDirection(next === "name" ? "asc" : "desc");
		}
	};

	const openCreate = () => {
		setSheetOpen(true);
	};

	return (
		<div className="flex flex-col gap-7 p-4 sm:p-7">
			<header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
				<div className="flex flex-wrap items-end gap-x-6 gap-y-2">
					<h1 className="display text-[64px] leading-[0.82] sm:text-[104px] xl:text-[132px]">
						Proyectos
					</h1>
					{all.isSuccess && !workspaceEmpty ? (
						<p className="mb-1 flex items-baseline gap-2">
							<span className="display ink-bands tabular text-[56px] leading-[0.85] sm:text-[80px]">
								{activeCount}
							</span>
							<span className="font-semibold text-paper-3">
								{activeCount === 1 ? "activo" : "activos"}
							</span>
						</p>
					) : null}
				</div>
				{access.writable && !workspaceEmpty ? (
					<Button size="lg" onClick={openCreate}>
						<PlusIcon aria-hidden="true" />
						Crear proyecto
					</Button>
				) : null}
			</header>

			{access.workspace && !access.writable ? <ReadOnlyNote /> : null}

			{workspaceEmpty ? (
				<EmptyWorkspace writable={access.writable} onCreate={openCreate} />
			) : (
				<section
					aria-labelledby="projects-table"
					className="flex flex-col gap-4"
				>
					<h2 id="projects-table" className="sr-only">
						Lista de proyectos
					</h2>
					<fieldset className="flex flex-wrap items-center gap-1 border-b border-rule">
						<legend className="sr-only">Filtrar por estado</legend>
						{[...PROJECT_STATUSES, null].map((s) => {
							const selected = s === status;
							const count = s ? (counts.get(s) ?? 0) : (all.data ?? []).length;
							return (
								<button
									key={s ?? "todos"}
									type="button"
									aria-pressed={selected}
									onClick={() =>
										setStatusParam(s === "active" ? null : (s ?? "todos"))
									}
									className={cn(
										"inline-flex h-10 items-center gap-2 px-3 text-sm font-semibold",
										selected
											? "bg-ink-amarillo text-ground"
											: "text-paper-3 hover:text-paper",
									)}
								>
									{s ? PROJECT_STATUS_PLURAL[s] : "Todos"}
									<span className="tabular text-[11px] opacity-80">
										{all.isSuccess ? count : ""}
									</span>
								</button>
							);
						})}
					</fieldset>

					{pages.error ? (
						<ErrorNotice
							error={pages.error}
							scope="projects.list"
							onRetry={() => pages.refetch()}
						/>
					) : pages.isLoading ? (
						<TableSkeleton />
					) : rows.length === 0 ? (
						<p className="max-w-[60ch] py-6 text-paper-3">
							{status
								? `No hay proyectos ${PROJECT_STATUS_PLURAL[status].toLowerCase()}. `
								: "No hay proyectos. "}
							{status === "active"
								? "Cambia el estado de uno a Activo o crea otro."
								: "Mira en otro estado o en Todos."}
						</p>
					) : (
						<div
							className={cn(
								pages.isFetching && !pages.isFetchingNextPage && "opacity-70",
							)}
						>
							<table className="w-full border-collapse text-sm">
								<caption className="sr-only">
									Proyectos
									{status
										? ` ${PROJECT_STATUS_PLURAL[status].toLowerCase()}`
										: ""}
									. Las horas son las tuyas de esta semana.
								</caption>
								<thead>
									<tr className="border-b border-rule text-left">
										<SortHeader
											label="Proyecto"
											active={column === "name"}
											direction={direction}
											onSort={() => sortBy("name")}
										/>
										<th
											scope="col"
											className="label-caps hidden px-2 py-2 md:table-cell"
										>
											Estado
										</th>
										<th
											scope="col"
											className="label-caps hidden px-2 py-2 text-right md:table-cell"
										>
											Tarifa
										</th>
										<SortHeader
											label="Esta semana"
											active={column === "hours"}
											direction={direction}
											onSort={() => sortBy("hours")}
											className="w-[34%] sm:w-[28%]"
										/>
										<th
											scope="col"
											className="label-caps hidden px-2 py-2 lg:table-cell"
										>
											Vence
										</th>
										<SortHeader
											label="Alta"
											active={column === "created"}
											direction={direction}
											onSort={() => sortBy("created")}
											className="hidden xl:table-cell"
										/>
									</tr>
								</thead>
								<tbody>
									{rows.map((project) => (
										<ProjectRow
											key={project.id}
											ws={ws}
											project={project}
											seconds={secondsByProject.get(project.id) ?? 0}
											maxSeconds={maxSeconds}
											scale={
												project.hourly_rate
													? currencies.byCode.get(project.hourly_rate.currency)
															?.scale
													: undefined
											}
											today={access.today}
										/>
									))}
								</tbody>
							</table>
							<div className="mt-4 flex flex-wrap items-center gap-4 text-[13px] text-paper-4">
								{pages.hasNextPage ? (
									<Button
										variant="outline"
										onClick={() => pages.fetchNextPage()}
										disabled={pages.isFetchingNextPage}
									>
										{pages.isFetchingNextPage
											? "Cargando…"
											: "Mostrar más proyectos"}
									</Button>
								) : null}
								{pages.hasNextPage && column !== "created" ? (
									<span>
										El orden por nombre u horas solo incluye los proyectos ya
										cargados.
									</span>
								) : null}
							</div>
						</div>
					)}
				</section>
			)}

			<ProjectSheet
				ws={ws}
				open={sheetOpen}
				onOpenChange={(open) => {
					setSheetOpen(open);
					if (!open && nuevo) setNuevo(null);
				}}
				defaultInk={nextInk(usedInks)}
				onSaved={(project) => void go(routes.project(ws, project.id))}
			/>
			<QuickTaskDialog
				ws={ws}
				open={nueva === "tarea" && access.writable}
				onOpenChange={(open) => !open && setNueva(null)}
			/>
		</div>
	);
}

/** Primera tinta que ningún proyecto usa aún (o fucsia si están todas). */
function nextInk(used: Set<string | undefined>): InkName {
	return INKS.find((ink) => !used.has(ink.hex))?.name ?? "fucsia";
}

function SortHeader({
	label,
	active,
	direction,
	onSort,
	className,
}: {
	label: string;
	active: boolean;
	direction: Direction;
	onSort: () => void;
	className?: string;
}) {
	const Icon = !active
		? ArrowUpDownIcon
		: direction === "asc"
			? ArrowUpIcon
			: ArrowDownIcon;
	return (
		<th
			scope="col"
			aria-sort={
				active ? (direction === "asc" ? "ascending" : "descending") : "none"
			}
			className={cn("px-2 py-1", className)}
		>
			<button
				type="button"
				onClick={onSort}
				className={cn(
					"label-caps inline-flex items-center gap-1 py-1 hover:text-paper",
					active && "text-paper",
				)}
			>
				{label}
				<Icon aria-hidden="true" className="size-3" />
			</button>
		</th>
	);
}

function ProjectRow({
	ws,
	project,
	seconds,
	maxSeconds,
	scale,
	today,
}: {
	ws: string;
	project: Project;
	seconds: number;
	maxSeconds: number;
	scale: number | undefined;
	today: string | null;
}) {
	const rate = project.hourly_rate
		? `${formatAmount(project.hourly_rate.amount, { scale })} ${project.hourly_rate.currency}`
		: null;
	const created = new Intl.DateTimeFormat("es-ES", {
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(new Date(project.created_at));
	return (
		<tr className="border-b border-rule-soft align-middle hover:bg-[#111117]">
			<td className="py-3 pr-2 pl-0">
				<div className="flex items-start gap-3">
					<ProjectInk project={project} className="mt-[3px]" />
					<div className="flex min-w-0 flex-col gap-0.5">
						<a
							href={routes.project(ws, project.id)}
							className="font-semibold text-paper hover:underline"
						>
							{project.name}
						</a>
						<span className="text-[12px] text-paper-4 md:hidden">
							<span className={STATUS_TONE[project.status]}>
								{PROJECT_STATUS_LABEL[project.status]}
							</span>
							{rate ? ` · ${rate}/h` : ""}
						</span>
					</div>
				</div>
			</td>
			<td
				className={cn(
					"hidden px-2 py-3 font-semibold md:table-cell",
					STATUS_TONE[project.status],
				)}
			>
				{PROJECT_STATUS_LABEL[project.status]}
			</td>
			<td className="tabular hidden px-2 py-3 text-right whitespace-nowrap md:table-cell">
				{rate ? (
					<>
						{rate}
						<span className="text-paper-4">/h</span>
					</>
				) : (
					<span className="text-paper-4">Sin tarifa</span>
				)}
			</td>
			<td className="px-2 py-3">
				<div className="flex items-center gap-3">
					<span
						aria-hidden="true"
						className="hidden h-3 flex-1 bg-well sm:block"
					>
						<span
							className="block h-full"
							style={{
								width: maxSeconds > 0 ? `${(seconds / maxSeconds) * 100}%` : 0,
								background: inkFor(project).cssVar,
							}}
						/>
					</span>
					<span
						className={cn(
							"tabular whitespace-nowrap",
							seconds === 0 ? "text-paper-4" : "text-paper",
						)}
					>
						{formatDurationWords(seconds)}
					</span>
				</div>
			</td>
			<td className="hidden px-2 py-3 whitespace-nowrap lg:table-cell">
				{project.due_date && today ? (
					<span
						className={cn(
							project.due_date < today && project.status === "active"
								? "font-semibold text-ink-fucsia"
								: "text-paper-2",
						)}
					>
						{formatDue(project.due_date, today)}
					</span>
				) : (
					<span className="text-paper-4">—</span>
				)}
			</td>
			<td className="hidden px-2 py-3 whitespace-nowrap text-paper-3 xl:table-cell">
				{created}
			</td>
		</tr>
	);
}

function TableSkeleton() {
	return (
		<div
			className="flex flex-col gap-3"
			role="status"
			aria-label="Cargando proyectos"
		>
			{[0, 1, 2, 3, 4].map((i) => (
				<Skeleton key={i} className="h-10 w-full" />
			))}
		</div>
	);
}

function EmptyWorkspace({
	writable,
	onCreate,
}: {
	writable: boolean;
	onCreate: () => void;
}) {
	return (
		<section
			aria-labelledby="empty-projects"
			className="flex max-w-3xl flex-col gap-4 border border-ink-amarillo p-5 sm:p-7"
		>
			<h2
				id="empty-projects"
				className="display text-[44px] leading-[0.9] sm:text-[56px]"
			>
				Aún no hay proyectos
			</h2>
			<p className="max-w-[60ch] text-paper-2">
				Un proyecto por cliente o encargo, con su tinta y su tarifa. Dentro
				viven sus tareas, el tiempo que le dedicas, los ingresos y gastos
				vinculados y cuánto te rinde cada hora.
			</p>
			{writable ? (
				<Button size="lg" className="self-start" onClick={onCreate}>
					<PlusIcon aria-hidden="true" />
					Crear el primer proyecto
				</Button>
			) : (
				<p className="text-paper-3">
					Cuando alguien con permiso de edición cree uno, aparecerá aquí.
				</p>
			)}
		</section>
	);
}

export default island(ProjectsScreen);

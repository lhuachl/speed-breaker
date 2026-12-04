import {
	ChevronLeftIcon,
	ChevronRightIcon,
	PlusIcon,
	SlidersHorizontalIcon,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage } from "@/components/states/FormError";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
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
import { Skeleton } from "@/components/ui/skeleton";
import { type Project, useProjects } from "@/hooks/use-projects";
import { inkFor } from "@/lib/inks";
import { addDays, formatHoursMinutes, weekOf } from "@/lib/time";
import { cn } from "@/lib/utils";
import { ReadOnlyNote, useAccess } from "../projects/access";
import { inclusiveDays } from "../projects/components/EconomicsPanel";
import { useSearchParam } from "../projects/url";
import { EntriesPanel } from "./components/EntriesPanel";
import { EntryDialog } from "./components/EntryDialog";
import { SummaryChart, SummaryLegend } from "./components/SummaryChart";
import { TimerControl } from "./components/TimerControl";
import { useEntries, useSummary } from "./hooks";

const ALL = "all";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function rangeLabel(from: string, to: string) {
	const fmt = (day: string, withYear: boolean) => {
		const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
		return new Intl.DateTimeFormat("es-ES", {
			timeZone: "UTC",
			day: "numeric",
			month: "short",
			...(withYear ? { year: "numeric" } : {}),
		}).format(new Date(Date.UTC(y, m - 1, d)));
	};
	return `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to, true)}`;
}

/**
 * Tiempo: tus horas, entrada a entrada, agrupadas por día local del
 * workspace; el temporizador; entradas manuales; y el resumen del periodo
 * en barras apiladas por tinta de proyecto.
 */
export function TimeScreen({ ws }: { ws: string }) {
	const id = useId();
	const access = useAccess(ws);
	const projects = useProjects(ws);
	const projectsById = useMemo(
		() => new Map<string, Project>((projects.data ?? []).map((p) => [p.id, p])),
		[projects.data],
	);
	const [fromParam, setFromParam] = useSearchParam("desde");
	const [toParam, setToParam] = useSearchParam("hasta");
	const [projectParam, setProjectParam] = useSearchParam("proyecto");
	const [billableParam, setBillableParam] = useSearchParam("facturable");
	const [nueva, setNueva] = useSearchParam("nueva");
	const [creating, setCreating] = useState(nueva === "entrada");
	const [rangeError, setRangeError] = useState<string | undefined>();
	const [moreFilters, setMoreFilters] = useState(false);

	const today = access.today;
	const week = today ? weekOf(today) : null;
	const from =
		fromParam && DAY.test(fromParam) ? fromParam : (week?.from ?? null);
	const to = toParam && DAY.test(toParam) ? toParam : (week?.to ?? null);
	const isWeek = Boolean(
		from && to && weekOf(from).from === from && weekOf(from).to === to,
	);
	const projectFilter =
		projectParam && projectParam !== ALL ? projectParam : null;
	const billable =
		billableParam === "si" ? true : billableParam === "no" ? false : null;
	const userId = access.me?.id ?? null;

	const entries = useEntries(
		ws,
		{ from, to, projectId: projectFilter, userId, billable },
		Boolean(from && to && userId),
	);
	const summary = useSummary(ws, from, to, {
		userId,
		projectId: projectFilter,
	});

	const days = useMemo(() => {
		if (!from || !to) return [];
		const n = Math.min(inclusiveDays(from, to), 366);
		return Array.from({ length: n }, (_, i) => addDays(from, i));
	}, [from, to]);

	const [draftFrom, setDraftFrom] = useState<string | null>(null);
	const [draftTo, setDraftTo] = useState<string | null>(null);

	if (access.notFound) return <WorkspaceMissing />;
	if (access.error) {
		return (
			<div className="p-4 sm:p-7">
				<ErrorNotice error={access.error} onRetry={() => access.refetch()} />
			</div>
		);
	}

	const setRange = (nextFrom: string, nextTo: string) => {
		setRangeError(undefined);
		setDraftFrom(null);
		setDraftTo(null);
		const current = today ? weekOf(today) : null;
		if (current && current.from === nextFrom && current.to === nextTo) {
			setFromParam(null);
			setToParam(null);
		} else {
			setFromParam(nextFrom);
			setToParam(nextTo);
		}
	};
	const shiftWeek = (direction: -1 | 1) => {
		if (!from) return;
		const base = weekOf(addDays(weekOf(from).from, 7 * direction));
		setRange(base.from, base.to);
	};
	const applyCustom = () => {
		const f = draftFrom ?? from ?? "";
		const t = draftTo ?? to ?? "";
		if (!f || !t) return setRangeError("Elige las dos fechas.");
		if (t < f)
			return setRangeError(
				"La fecha final debe ser igual o posterior a la inicial.",
			);
		if (inclusiveDays(f, t) > 366)
			return setRangeError("El periodo no puede pasar de 366 días.");
		setRange(f, t);
	};

	const totalSeconds = summary.data?.total_seconds ?? 0;
	const list = entries.data ?? [];
	const filtered = Boolean(projectFilter) || billable !== null;
	const thisWeek = Boolean(week && from === week.from && to === week.to);

	return (
		<div className="flex flex-col gap-7 p-4 sm:p-7">
			<header className="grid gap-6 xl:grid-cols-[1.25fr_1fr] xl:items-end">
				<div className="flex flex-wrap items-end gap-x-6 gap-y-2">
					<h1 className="display text-[64px] leading-[0.82] sm:text-[104px] xl:text-[132px]">
						Tiempo
					</h1>
					{summary.data ? (
						<p className="mb-1 flex flex-col">
							<span
								className="display ink-bands tabular text-[80px] leading-[0.8] sm:text-[120px]"
								data-testid="range-hours"
							>
								{formatHoursMinutes(totalSeconds)}
							</span>
							<span className="mt-1 text-[13px] font-semibold text-paper-3">
								{thisWeek ? "horas esta semana" : "horas en el periodo"}
								{summary.data.billable_seconds > 0
									? ` · ${formatHoursMinutes(summary.data.billable_seconds)} facturables`
									: ""}
							</span>
						</p>
					) : (
						<Skeleton className="h-[96px] w-[200px]" />
					)}
				</div>
				{access.writable ? (
					// En móvil la franja inferior ya maneja el temporizador.
					<div className="hidden sm:block">
						<TimerControl
							ws={ws}
							projects={projects.data ?? []}
							projectsById={projectsById}
						/>
					</div>
				) : access.workspace ? (
					<ReadOnlyNote>
						Tu rol en este workspace es de lectura: puedes ver tus horas, pero
						no iniciar el temporizador ni registrar tiempo.
					</ReadOnlyNote>
				) : null}
			</header>

			<section
				aria-label="Periodo y filtros"
				className="flex flex-col gap-3 border-y border-rule py-4"
			>
				<div className="flex flex-wrap items-center gap-x-4 gap-y-3">
					<div className="flex items-center gap-1">
						<Button
							variant="outline"
							size="icon"
							onClick={() => shiftWeek(-1)}
							aria-label="Semana anterior"
							disabled={!from}
						>
							<ChevronLeftIcon aria-hidden="true" />
						</Button>
						<Button
							variant={thisWeek ? "default" : "outline"}
							onClick={() => week && setRange(week.from, week.to)}
							disabled={!week}
							aria-pressed={thisWeek}
						>
							Esta semana
						</Button>
						<Button
							variant="outline"
							size="icon"
							onClick={() => shiftWeek(1)}
							aria-label="Semana siguiente"
							disabled={!from}
						>
							<ChevronRightIcon aria-hidden="true" />
						</Button>
					</div>
					<p className="text-base font-extrabold" aria-live="polite">
						{from && to ? rangeLabel(from, to) : " "}
						{from && to && !isWeek ? (
							<span className="ml-2 text-[13px] font-semibold text-paper-4">
								{inclusiveDays(from, to)} días
							</span>
						) : null}
					</p>
					<Button
						variant="ghost"
						size="sm"
						className="sm:hidden"
						aria-expanded={moreFilters}
						onClick={() => setMoreFilters(!moreFilters)}
					>
						<SlidersHorizontalIcon aria-hidden="true" />
						{moreFilters ? "Menos filtros" : "Fechas y filtros"}
					</Button>
				</div>
				<div
					className={cn(
						"flex-wrap items-end gap-x-4 gap-y-3 sm:flex",
						moreFilters ? "flex" : "hidden",
					)}
				>
					<div className="flex flex-wrap items-end gap-2">
						<div className="flex flex-col gap-1.5">
							<Label htmlFor={`${id}-from`}>Desde</Label>
							<Input
								id={`${id}-from`}
								type="date"
								className="w-[9.75rem]"
								value={draftFrom ?? from ?? ""}
								onChange={(e) => setDraftFrom(e.target.value)}
								aria-describedby={`${id}-range-msg`}
							/>
						</div>
						<div className="flex flex-col gap-1.5">
							<Label htmlFor={`${id}-to`}>Hasta</Label>
							<Input
								id={`${id}-to`}
								type="date"
								className="w-[9.75rem]"
								value={draftTo ?? to ?? ""}
								onChange={(e) => setDraftTo(e.target.value)}
								aria-describedby={`${id}-range-msg`}
							/>
						</div>
						<Button variant="outline" onClick={applyCustom}>
							Ver periodo
						</Button>
					</div>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-project`}>Proyecto</Label>
						<Select
							value={projectFilter ?? ALL}
							onValueChange={(v) => setProjectParam(v === ALL ? null : v)}
						>
							<SelectTrigger id={`${id}-project`} className="w-[12rem]">
								<SelectValue />
							</SelectTrigger>
							<SelectContent className="max-h-72">
								<SelectItem value={ALL}>Todos los proyectos</SelectItem>
								{(projects.data ?? []).map((p) => (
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
						<Label htmlFor={`${id}-billable`}>Facturable</Label>
						<Select
							value={
								billableParam === "si" || billableParam === "no"
									? billableParam
									: ALL
							}
							onValueChange={(v) => setBillableParam(v === ALL ? null : v)}
						>
							<SelectTrigger id={`${id}-billable`} className="w-[9.5rem]">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value={ALL}>Todas</SelectItem>
								<SelectItem value="si">Facturables</SelectItem>
								<SelectItem value="no">No facturables</SelectItem>
							</SelectContent>
						</Select>
					</div>
				</div>
				<FieldMessage id={`${id}-range-msg`} error={rangeError} />
			</section>

			<div className="grid gap-8 xl:grid-cols-[1.25fr_1fr]">
				<section
					aria-labelledby="entries-title"
					className="flex min-w-0 flex-col gap-4"
				>
					<div className="flex flex-wrap items-end justify-between gap-3">
						<h2 id="entries-title" className="display text-[40px] leading-none">
							Tus entradas
						</h2>
						{access.writable ? (
							<Button onClick={() => setCreating(true)}>
								<PlusIcon aria-hidden="true" />
								Añadir entrada
							</Button>
						) : null}
					</div>
					{entries.error ? (
						<ErrorNotice
							error={entries.error}
							scope="time.entries"
							onRetry={() => entries.refetch()}
						/>
					) : !entries.data ? (
						<div
							className="flex flex-col gap-2"
							role="status"
							aria-label="Cargando entradas"
						>
							{[0, 1, 2, 3, 4].map((i) => (
								<Skeleton key={i} className="h-10 w-full" />
							))}
						</div>
					) : list.length === 0 ? (
						<div className="flex flex-col gap-2 border border-rule p-5">
							<p className="font-semibold">
								{filtered
									? "Ninguna entrada cumple estos filtros."
									: thisWeek
										? "Sin entradas esta semana."
										: "Sin entradas en este periodo."}
							</p>
							<p className="max-w-[60ch] text-paper-3">
								{access.writable
									? "Inicia el temporizador cuando empieces a trabajar, o añade a mano el tiempo que ya hiciste: cada entrada se pinta con la tinta de su proyecto."
									: "Aquí aparecerán tus horas cuando las registres."}
							</p>
						</div>
					) : (
						<div className={cn(entries.isFetching && "opacity-70")}>
							<EntriesPanel
								ws={ws}
								entries={list}
								projects={(projects.data ?? []).filter(
									(p) => p.status !== "archived",
								)}
								projectsById={projectsById}
								timeZone={access.timeZone}
								today={today ?? ""}
								writable={access.writable}
							/>
						</div>
					)}
					{today ? (
						<EntryDialog
							ws={ws}
							open={creating && access.writable}
							onOpenChange={(open) => {
								setCreating(open);
								if (!open && nueva) setNueva(null);
							}}
							projects={(projects.data ?? []).filter(
								(p) => p.status !== "archived",
							)}
							timeZone={access.timeZone}
							today={today}
							defaultProjectId={projectFilter}
						/>
					) : null}
				</section>

				<section
					aria-labelledby="summary-title"
					className="flex min-w-0 flex-col gap-4 self-start border border-rule p-[18px]"
				>
					<h2 id="summary-title" className="display text-[30px] leading-none">
						{thisWeek ? "La semana" : "El periodo"}
					</h2>
					{summary.error ? (
						<ErrorNotice
							error={summary.error}
							scope="time.summary"
							onRetry={() => summary.refetch()}
						/>
					) : (
						<>
							<SummaryChart
								days={days}
								today={today}
								summary={summary.data}
								isLoading={!summary.data}
								projectsById={projectsById}
							/>
							{summary.data && summary.data.total_seconds === 0 ? (
								<p className="text-[13px] text-paper-3">
									Sin horas cerradas en el periodo. Las entradas en marcha
									cuentan al detenerlas.
								</p>
							) : (
								<SummaryLegend
									summary={summary.data}
									projectsById={projectsById}
								/>
							)}
							<p className="text-[12px] text-paper-4">
								Solo entradas cerradas, por día local en{" "}
								{summary.data?.timezone ?? access.timeZone}. Una entrada que
								cruza la medianoche se reparte entre los dos días.
							</p>
						</>
					)}
				</section>
			</div>
		</div>
	);
}

export default island(TimeScreen);

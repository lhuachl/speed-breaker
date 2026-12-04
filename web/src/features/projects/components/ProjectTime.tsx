import { PlusIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { type Project, useProjects } from "@/hooks/use-projects";
import { routes } from "@/lib/routes";
import { addDays, formatDurationWords } from "@/lib/time";
import { cn } from "@/lib/utils";
import { EntriesPanel } from "../../time/components/EntriesPanel";
import { EntryDialog } from "../../time/components/EntryDialog";
import { useEntries } from "../../time/hooks";
import { useMembers } from "../hooks";

/**
 * Tiempo del proyecto: las entradas de los últimos 30 días (admin ve las de
 * todo el equipo; el resto, las suyas), con alta manual ya en este proyecto.
 */
export function ProjectTime({
	ws,
	project,
	today,
	timeZone,
	writable,
}: {
	ws: string;
	project: Project;
	today: string;
	timeZone: string;
	writable: boolean;
}) {
	const [span, setSpan] = useState<30 | 90 | 365>(30);
	const from = addDays(today, -(span - 1));
	const entries = useEntries(ws, { from, to: today, projectId: project.id });
	const projects = useProjects(ws);
	const members = useMembers(ws);
	const [creating, setCreating] = useState(false);
	const projectsById = useMemo(
		() => new Map((projects.data ?? []).map((p) => [p.id, p])),
		[projects.data],
	);
	const memberName = useMemo(
		() => new Map((members.data ?? []).map((m) => [m.user_id, m.display_name])),
		[members.data],
	);
	const list = entries.data ?? [];
	const total = list.reduce((sum, e) => sum + e.duration_seconds, 0);

	return (
		<section
			aria-labelledby="project-time-title"
			className="flex flex-col gap-4"
		>
			<div className="flex flex-wrap items-end justify-between gap-3">
				<h2
					id="project-time-title"
					className="display text-[40px] leading-none"
				>
					Tiempo
					{entries.data ? (
						<span className="ml-3 align-middle font-sans text-sm font-semibold tracking-normal text-paper-3 normal-case">
							{formatDurationWords(total)} en{" "}
							{span === 365 ? "12 meses" : `${span} días`}
						</span>
					) : null}
				</h2>
				<div className="flex flex-wrap items-center gap-2">
					<div className="flex gap-1">
						{([30, 90, 365] as const).map((value) => (
							<button
								key={value}
								type="button"
								aria-pressed={span === value}
								onClick={() => setSpan(value)}
								className={cn(
									"h-9 px-3 text-sm font-semibold",
									span === value
										? "bg-ink-amarillo text-ground"
										: "border border-rule text-paper-3 hover:text-paper",
								)}
							>
								{value === 365 ? "12 meses" : `${value} días`}
							</button>
						))}
					</div>
					{writable ? (
						<Button onClick={() => setCreating(true)}>
							<PlusIcon aria-hidden="true" />
							Añadir entrada
						</Button>
					) : null}
				</div>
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
					aria-label="Cargando el tiempo del proyecto"
				>
					{[0, 1, 2].map((i) => (
						<Skeleton key={i} className="h-10 w-full" />
					))}
				</div>
			) : list.length === 0 ? (
				<div className="flex flex-col gap-2 border border-rule p-5">
					<p className="font-semibold">
						Sin tiempo registrado en este periodo.
					</p>
					<p className="max-w-[60ch] text-paper-3">
						Arranca el temporizador desde una tarea o añade una entrada a mano.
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
						timeZone={timeZone}
						today={today}
						writable={writable}
						memberName={memberName}
						hideProject
					/>
				</div>
			)}
			<a
				href={`${routes.time(ws)}?proyecto=${project.id}`}
				className="self-start text-[13px] font-semibold text-paper-2 underline hover:text-paper"
			>
				Ver en Tiempo, con el resumen por días
			</a>
			<EntryDialog
				ws={ws}
				open={creating}
				onOpenChange={setCreating}
				projects={(projects.data ?? []).filter((p) => p.status !== "archived")}
				timeZone={timeZone}
				today={today}
				defaultProjectId={project.id}
			/>
		</section>
	);
}

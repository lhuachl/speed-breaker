import { PlayIcon, SquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "@/components/ui/command";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjectLookup, useProjects } from "@/hooks/use-projects";
import { useTask } from "@/hooks/use-tasks";
import { useElapsedSeconds, useStopTimer, useTimer } from "@/hooks/use-timer";
import { describeError } from "@/lib/errors";
import { inkFor } from "@/lib/inks";
import { routes } from "@/lib/routes";
import { formatClock } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useStartTimerFlow } from "./useStartTimerFlow";

/** Duración total del barrido: la tercera banda termina a los ~420 ms. */
export const PRINT_MS = 440;

interface TimerStripProps {
	ws: string;
	/** Variante de la barra inferior en móvil: más baja y a todo el ancho. */
	compact?: boolean;
	className?: string;
}

/**
 * Franja del temporizador, la acción primaria de la app. Parada: un botón para
 * iniciar en un proyecto. En marcha: bandas de tinta fucsia-naranja-amarillo
 * con proyecto · tarea, el cronómetro en Anton y «Detener».
 *
 * Interacción firma: al arrancar, las bandas se «imprimen» de izquierda a
 * derecha (~420 ms, ease-out exponencial) y el cronómetro late una vez por
 * minuto. Con prefers-reduced-motion aparece sin barrido (CSS).
 */
export function TimerStrip({
	ws,
	compact = false,
	className,
}: TimerStripProps) {
	const timer = useTimer(ws);
	const entry = timer.data?.running ?? null;
	const elapsed = useElapsedSeconds(entry, timer.dataUpdatedAt);
	const stop = useStopTimer(ws);
	const { byId } = useProjectLookup(ws);
	const task = useTask(ws, entry?.task_id);
	const project = entry?.project_id ? byId.get(entry.project_id) : undefined;

	const printing = usePrinting(entry?.id ?? null, timer.isSuccess);
	const pulse = useMinutePulse(entry ? Math.floor(elapsed / 60) : null);
	const [announcement, setAnnouncement] = useState("");

	if (timer.isLoading) {
		return (
			<Skeleton
				className={cn(
					compact ? "h-12 w-full" : "h-12 w-[420px] max-w-full",
					className,
				)}
				role="status"
				aria-label="Cargando el temporizador"
			/>
		);
	}

	if (timer.isError) {
		return (
			<div
				className={cn(
					"flex items-center gap-3 text-sm text-paper-3",
					className,
				)}
			>
				<span>{describeError(timer.error, "time.timer").title}</span>
				<Button variant="outline" size="sm" onClick={() => timer.refetch()}>
					Reintentar
				</Button>
			</div>
		);
	}

	if (!entry) {
		return (
			<div className={cn("flex items-center gap-3", className)}>
				<span className="sr-only" aria-live="polite">
					{announcement}
				</span>
				<IdleStart ws={ws} compact={compact} />
			</div>
		);
	}

	const title = [
		project?.name ?? (entry.project_id ? "Proyecto" : "Sin proyecto"),
		task.data?.title,
	]
		.filter(Boolean)
		.join(" · ");
	const clock = formatClock(elapsed);

	const onStop = () => {
		stop.mutate(undefined, {
			onSuccess: () => setAnnouncement("Temporizador detenido."),
			onError: (error) => toast.error(describeError(error, "time.stop").title),
		});
	};

	return (
		<section
			aria-label="Temporizador en marcha"
			data-printing={printing}
			data-testid="timer-strip"
			className={cn(
				"relative isolate flex min-w-0 items-center text-ground",
				compact ? "h-12 gap-3 pr-2 pl-3" : "h-12 gap-3.5 py-2 pr-2.5 pl-4",
				className,
			)}
		>
			<span aria-hidden="true" className="absolute inset-0 -z-10 flex">
				<span className="timer-band h-full w-[30%] bg-ink-fucsia" />
				<span className="timer-band h-full w-[32%] bg-ink-naranja" />
				<span className="timer-band h-full flex-1 bg-ink-amarillo" />
			</span>
			<span className="sr-only" aria-live="polite">
				{announcement || `Temporizador en marcha: ${title}.`}
			</span>
			{project ? (
				<a
					href={routes.project(ws, project.id)}
					className="min-w-0 flex-1 truncate font-extrabold hover:underline"
					title={title}
				>
					{title}
				</a>
			) : (
				<span className="min-w-0 flex-1 truncate font-extrabold" title={title}>
					{title}
				</span>
			)}
			<time
				dateTime={`PT${elapsed}S`}
				data-time={clock}
				data-pulse={pulse}
				className={cn(
					"display clock-pulse tabular shrink-0 tracking-[0.02em]",
					compact ? "text-[24px]" : "text-[28px]",
				)}
			>
				<span className="sr-only">Tiempo transcurrido </span>
				{clock}
			</time>
			<Button
				variant="ink"
				size="sm"
				onClick={onStop}
				disabled={stop.isPending}
			>
				<SquareIcon aria-hidden="true" className="fill-current" />
				{stop.isPending ? "Deteniendo…" : "Detener"}
			</Button>
		</section>
	);
}

/** Botón «Iniciar» con selector de proyecto. */
function IdleStart({ ws, compact }: { ws: string; compact: boolean }) {
	const [open, setOpen] = useState(false);
	const projects = useProjects(ws, "active");
	const flow = useStartTimerFlow(ws);

	const startOn = (projectId: string | null) => {
		setOpen(false);
		flow.start(projectId ? { project_id: projectId } : {});
	};

	return (
		<>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<Button
						variant="outline"
						className={cn(
							"h-12 gap-3 border-ink-amarillo px-4",
							compact && "w-full",
						)}
						disabled={flow.isPending}
					>
						<PlayIcon
							aria-hidden="true"
							className="fill-current text-ink-amarillo"
						/>
						{flow.isPending ? "Iniciando…" : "Iniciar temporizador"}
						<span
							aria-hidden="true"
							className="display tabular text-[22px] font-normal tracking-[0.02em] text-paper-4"
						>
							00:00:00
						</span>
					</Button>
				</PopoverTrigger>
				<PopoverContent align="end" className="w-80 p-0">
					<Command>
						<CommandInput placeholder="¿En qué proyecto trabajas?" />
						<CommandList>
							<CommandEmpty>
								{projects.data?.length
									? "Ningún proyecto coincide."
									: "Aún no hay proyectos activos."}
							</CommandEmpty>
							{projects.data?.length ? (
								<CommandGroup heading="Proyectos activos">
									{projects.data.map((project) => (
										<CommandItem
											key={project.id}
											value={`${project.name} ${project.id}`}
											onSelect={() => startOn(project.id)}
										>
											<span
												aria-hidden="true"
												className="size-3 shrink-0"
												style={{ background: inkFor(project).cssVar }}
											/>
											{project.name}
										</CommandItem>
									))}
								</CommandGroup>
							) : null}
							<CommandGroup heading="Otro">
								<CommandItem
									value="sin proyecto"
									onSelect={() => startOn(null)}
								>
									Sin proyecto
								</CommandItem>
							</CommandGroup>
						</CommandList>
					</Command>
				</PopoverContent>
			</Popover>
			{flow.dialog}
		</>
	);
}

/**
 * `true` durante el barrido de impresión, solo cuando el temporizador arranca
 * en esta sesión (no al cargar la página con uno ya en marcha).
 */
function usePrinting(entryId: string | null, ready: boolean): boolean {
	const previous = useRef<string | null | undefined>(undefined);
	const [printing, setPrinting] = useState(false);
	useEffect(() => {
		if (!ready) return;
		const before = previous.current;
		previous.current = entryId;
		if (before === undefined || !entryId || before === entryId) return;
		setPrinting(true);
		const id = window.setTimeout(() => setPrinting(false), PRINT_MS + 80);
		return () => window.clearTimeout(id);
	}, [entryId, ready]);
	return printing;
}

/** `true` durante ~700 ms cada vez que cambia el minuto del cronómetro. */
function useMinutePulse(minute: number | null): boolean {
	const previous = useRef<number | null>(minute);
	const [pulse, setPulse] = useState(false);
	useEffect(() => {
		const before = previous.current;
		previous.current = minute;
		if (minute === null || before === null || before === minute) return;
		setPulse(true);
		const id = window.setTimeout(() => setPulse(false), 720);
		return () => window.clearTimeout(id);
	}, [minute]);
	return pulse;
}

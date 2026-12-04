import { useQuery } from "@tanstack/react-query";
import { FileTextIcon, PlayIcon, SearchIcon, SquareIcon } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useStartTimerFlow } from "@/components/timer/useStartTimerFlow";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandSeparator,
} from "@/components/ui/command";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { useProjects } from "@/hooks/use-projects";
import { useStopTimer, useTimer } from "@/hooks/use-timer";
import { api, unwrap } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { inkFor } from "@/lib/inks";
import { go } from "@/lib/navigation";
import { qk } from "@/lib/query";
import { routes } from "@/lib/routes";
import { paletteFilter, parseSnippet } from "@/lib/search";
import { featureCommands, type PaletteCommand } from "./commands";
import { NAV } from "./nav";

interface CommandPaletteProps {
	ws: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

function useDebounced<T>(value: T, ms: number): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const id = window.setTimeout(() => setDebounced(value), ms);
		return () => window.clearTimeout(id);
	}, [value, ms]);
	return debounced;
}

/**
 * Paleta ⌘K: ir a una sección, abrir un proyecto, iniciar o detener el
 * temporizador y buscar páginas (`GET /search`). Las áreas añaden comandos
 * propios desde `src/features/<área>/commands.ts`.
 */
export function CommandPalette({
	ws,
	open,
	onOpenChange,
}: CommandPaletteProps) {
	const [query, setQuery] = useState("");
	const term = useDebounced(query.trim(), 200);
	const projects = useProjects(ws, "active");
	const timer = useTimer(ws);
	const stop = useStopTimer(ws);
	const flow = useStartTimerFlow(ws);
	const running = timer.data?.running ?? null;

	const search = useQuery({
		queryKey: qk.search(ws, term),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/search", {
					params: { path: { workspace_id: ws }, query: { q: term, limit: 8 } },
				}),
			),
		enabled: open && term.length >= 2,
		staleTime: 10_000,
	});

	const extra = useMemo(() => featureCommands(ws), [ws]);
	const extraGroups = useMemo(() => {
		const groups = new Map<string, PaletteCommand[]>();
		for (const command of extra) {
			groups.set(command.group, [
				...(groups.get(command.group) ?? []),
				command,
			]);
		}
		return [...groups.entries()];
	}, [extra]);

	useEffect(() => {
		if (!open) setQuery("");
	}, [open]);

	const close = () => onOpenChange(false);
	const navigate = (href: string) => {
		close();
		void go(href);
	};

	return (
		<>
			<Dialog open={open} onOpenChange={onOpenChange}>
				<DialogContent
					className="top-[12vh] translate-y-0 overflow-hidden p-0 sm:max-w-xl"
					showCloseButton={false}
				>
					<DialogTitle className="sr-only">Buscar o ejecutar</DialogTitle>
					<DialogDescription className="sr-only">
						Escribe para ir a una sección, abrir un proyecto, manejar el
						temporizador o buscar páginas.
					</DialogDescription>
					<Command
						label="Buscar o ejecutar"
						filter={paletteFilter}
						className="[&_[cmdk-group-heading]]:label-caps [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-item]]:py-2.5"
					>
						<CommandInput
							value={query}
							onValueChange={setQuery}
							placeholder="Ir a, abrir un proyecto, buscar páginas…"
							className="h-12"
						/>
						<CommandList className="max-h-[min(60vh,480px)]">
							<CommandEmpty>
								{term.length >= 2 && search.isFetching
									? "Buscando…"
									: "Nada coincide. Prueba con otra palabra."}
							</CommandEmpty>

							<CommandGroup heading="Temporizador">
								{running ? (
									<CommandItem
										value="detener temporizador parar"
										onSelect={() => {
											close();
											stop.mutate(undefined, {
												onError: (error) =>
													toast.error(describeError(error, "time.stop").title),
											});
										}}
									>
										<SquareIcon
											aria-hidden="true"
											className="fill-current text-ink-fucsia"
										/>
										Detener temporizador
									</CommandItem>
								) : (
									<CommandItem
										value="iniciar temporizador sin proyecto"
										onSelect={() => {
											close();
											flow.start({});
										}}
									>
										<PlayIcon
											aria-hidden="true"
											className="fill-current text-ink-amarillo"
										/>
										Iniciar temporizador sin proyecto
									</CommandItem>
								)}
								{(projects.data ?? []).map((project) => (
									<CommandItem
										key={`start-${project.id}`}
										value={`iniciar temporizador ${project.name} ${project.id}`}
										onSelect={() => {
											close();
											flow.start({ project_id: project.id });
										}}
									>
										<PlayIcon
											aria-hidden="true"
											style={{ color: inkFor(project).cssVar }}
										/>
										Iniciar en {project.name}
									</CommandItem>
								))}
							</CommandGroup>

							<CommandSeparator />
							<CommandGroup heading="Ir a">
								{NAV.map((item) => (
									<CommandItem
										key={item.section}
										value={`ir a ${item.label}`}
										keywords={item.keywords}
										onSelect={() => navigate(item.href(ws))}
									>
										<item.icon aria-hidden="true" />
										{item.label}
									</CommandItem>
								))}
							</CommandGroup>

							{projects.data?.length ? (
								<>
									<CommandSeparator />
									<CommandGroup heading="Proyectos">
										{projects.data.map((project) => (
											<CommandItem
												key={`open-${project.id}`}
												value={`abrir proyecto ${project.name} ${project.id}`}
												onSelect={() =>
													navigate(routes.project(ws, project.id))
												}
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
								</>
							) : null}

							{term.length >= 2 ? (
								<>
									<CommandSeparator />
									<CommandGroup heading="Páginas">
										{(search.data?.data ?? []).map((hit) => (
											<CommandItem
												key={hit.page_id}
												value={`pagina ${hit.title} ${hit.page_id} ${term}`}
												onSelect={() => navigate(routes.page(ws, hit.page_id))}
											>
												<FileTextIcon aria-hidden="true" />
												<span className="flex min-w-0 flex-col">
													<span className="truncate">
														{hit.title || "Sin título"}
													</span>
													{hit.snippet ? (
														<span className="truncate text-xs text-paper-3">
															{parseSnippet(hit.snippet).map((part, i) =>
																part.highlight ? (
																	<mark
																		// biome-ignore lint/suspicious/noArrayIndexKey: trozos de un fragmento de texto, en orden fijo
																		key={i}
																		className="bg-transparent font-bold text-ink-amarillo"
																	>
																		{part.text}
																	</mark>
																) : (
																	// biome-ignore lint/suspicious/noArrayIndexKey: trozos de un fragmento de texto, en orden fijo
																	<Fragment key={i}>{part.text}</Fragment>
																),
															)}
														</span>
													) : null}
												</span>
											</CommandItem>
										))}
										<CommandItem
											value={`buscar ${term} en todas las paginas`}
											onSelect={() => navigate(routes.search(ws, term))}
										>
											<SearchIcon aria-hidden="true" />
											Buscar «{term}» en todas las páginas
										</CommandItem>
									</CommandGroup>
								</>
							) : null}

							{extraGroups.map(([group, commands]) => (
								<Fragment key={group}>
									<CommandSeparator />
									<CommandGroup heading={group}>
										{commands.map((command) => (
											<CommandItem
												key={command.id}
												value={`${command.label} ${command.id}`}
												keywords={command.keywords ?? []}
												onSelect={() => {
													if (command.href) navigate(command.href);
													else {
														close();
														command.run?.();
													}
												}}
											>
												{command.icon ? (
													<command.icon aria-hidden="true" />
												) : null}
												{command.label}
											</CommandItem>
										))}
									</CommandGroup>
								</Fragment>
							))}
						</CommandList>
					</Command>
				</DialogContent>
			</Dialog>
			{flow.dialog}
		</>
	);
}

/** Atajo global ⌘K / Ctrl+K. */
export function usePaletteHotkey(onToggle: () => void) {
	useEffect(() => {
		const handler = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				onToggle();
			}
		};
		window.addEventListener("keydown", handler);
		return () => window.removeEventListener("keydown", handler);
	}, [onToggle]);
}

import { LogOutIcon, UserRoundIcon } from "lucide-react";
import { useState } from "react";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjects } from "@/hooks/use-projects";
import { useMe } from "@/hooks/use-workspaces";
import { getQueryClient } from "@/lib/query";
import { parseWorkspacePath, routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { NAV } from "./nav";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

interface RailContentProps {
	ws: string;
	pathname: string;
	/** En el panel móvil, cierra el panel al elegir un destino. */
	onNavigate?: () => void;
}

/** Contenido del riel negro: marca, workspace, navegación, proyectos activos y sesión. */
export function RailContent({ ws, pathname, onNavigate }: RailContentProps) {
	const section = parseWorkspacePath(pathname)?.section ?? "hoy";
	const projects = useProjects(ws, "active");

	return (
		<div className="flex h-full flex-col gap-[22px] px-4 py-5">
			<a
				href={routes.hoy(ws)}
				onClick={onNavigate}
				className="display ink-bands-brand block w-fit text-[34px] leading-[0.9]"
				aria-label="Speed-Breaker, ir a Hoy"
			>
				Speed
				<br />
				Breaker
			</a>

			<WorkspaceSwitcher ws={ws} />

			<nav aria-label="Secciones">
				<ul className="flex flex-col">
					{NAV.map((item) => {
						const active = section === item.section;
						const count =
							item.section === "proyectos" && projects.data
								? projects.data.length
								: null;
						return (
							<li key={item.section}>
								<a
									href={item.href(ws)}
									onClick={onNavigate}
									aria-current={active ? "page" : undefined}
									className={cn(
										"flex items-center justify-between px-3 py-[9px] font-semibold",
										active
											? "bg-ink-amarillo text-ground"
											: "text-paper-3 hover:bg-[#121217] hover:text-paper",
									)}
								>
									{item.label}
									{count !== null ? (
										<small className="text-[11px] tabular-nums">
											{count}
											<span className="sr-only"> activos</span>
										</small>
									) : null}
								</a>
							</li>
						);
					})}
				</ul>
			</nav>

			<section
				aria-labelledby="rail-projects"
				className="mt-auto flex flex-col gap-2"
			>
				<h2 id="rail-projects" className="label-caps">
					Proyectos activos
				</h2>
				{projects.isLoading ? (
					<div className="flex flex-col gap-2">
						<Skeleton className="h-4 w-40" />
						<Skeleton className="h-4 w-32" />
						<Skeleton className="h-4 w-36" />
					</div>
				) : projects.data && projects.data.length > 0 ? (
					<ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
						{projects.data.map((project) => (
							<li key={project.id}>
								<a
									href={routes.project(ws, project.id)}
									onClick={onNavigate}
									className="flex items-center gap-2.5 py-1 text-[13px] text-paper-2 hover:text-paper"
								>
									<ProjectInk project={project} />
									<span className="truncate">{project.name}</span>
								</a>
							</li>
						))}
					</ul>
				) : (
					<p className="text-[13px] text-paper-4">
						Sin proyectos activos.{" "}
						<a
							href={routes.hoy(ws)}
							onClick={onNavigate}
							className="text-paper-2 underline"
						>
							Crea el primero en Hoy
						</a>
						.
					</p>
				)}
			</section>

			<SessionFooter ws={ws} onNavigate={onNavigate} />
		</div>
	);
}

function SessionFooter({
	ws,
	onNavigate,
}: {
	ws: string;
	onNavigate?: () => void;
}) {
	const me = useMe();
	const [leaving, setLeaving] = useState(false);

	const logout = async () => {
		setLeaving(true);
		try {
			await fetch("/bff/auth/logout", {
				method: "POST",
				credentials: "same-origin",
			});
		} finally {
			getQueryClient().clear();
			window.location.assign(routes.login());
		}
	};

	return (
		<div className="flex items-center justify-between gap-2 border-t border-rule pt-3">
			<a
				href={`${routes.settings(ws)}/perfil`}
				onClick={onNavigate}
				className="flex min-w-0 items-center gap-2 text-[13px] text-paper-3 hover:text-paper"
				aria-label={`${me.data?.display_name ?? "Tu cuenta"}: perfil y ajustes`}
			>
				<UserRoundIcon aria-hidden="true" className="size-3.5 shrink-0" />
				<span className="line-clamp-2 leading-snug break-words">
					{me.data?.display_name ?? " "}
				</span>
			</a>
			{/* Solo el icono: el nombre de la cuenta se queda con el ancho del riel. */}
			<Button
				variant="ghost"
				size="icon-sm"
				onClick={logout}
				disabled={leaving}
				title="Salir"
			>
				<LogOutIcon aria-hidden="true" />
				<span className="sr-only">Salir</span>
			</Button>
		</div>
	);
}

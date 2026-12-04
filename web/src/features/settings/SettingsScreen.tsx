import { LockIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe, useWorkspace } from "@/hooks/use-workspaces";
import { cn } from "@/lib/utils";
import { RoleBadge } from "./components";
import { SETTINGS_NAV, type SettingsSection, settingsRoutes } from "./nav";
import { canAdminister, type Role } from "./roles";
import { ApiKeysSection } from "./sections/ApiKeysSection";
import { InvitationsSection } from "./sections/InvitationsSection";
import { MembersSection } from "./sections/MembersSection";
import { ProfileSection } from "./sections/ProfileSection";
import type { SectionProps } from "./sections/types";
import { WorkspaceSection } from "./sections/WorkspaceSection";
import { WorkspacesSection } from "./sections/WorkspacesSection";

interface SettingsScreenProps {
	ws: string;
	section: SettingsSection;
}

/**
 * Ajustes: el perfil y los workspaces del usuario, y la configuración del
 * workspace actual (nombre y zona, miembros, invitaciones, API keys). Una sola
 * isla con navegación secundaria; cada subsección es su propia ruta.
 */
function SettingsScreen({ ws, section }: SettingsScreenProps) {
	const { workspace, notFound, error, refetch, isLoading } = useWorkspace(ws);
	const me = useMe();

	if (notFound) return <WorkspaceMissing />;

	const role = (workspace?.role ?? null) as Role | null;
	const ready = workspace && me.data;

	return (
		<div className="flex flex-col gap-6 p-4 sm:p-7">
			<div className="flex flex-col gap-3">
				<h1 className="display text-[64px] leading-[0.82] sm:text-[88px]">
					Ajustes
				</h1>
				{workspace ? (
					<p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-paper-3">
						<span>
							Workspace{" "}
							<strong className="font-semibold text-paper">
								{workspace.name}
							</strong>
						</span>
						<span aria-hidden="true">·</span>
						<span className="inline-flex items-center gap-2">
							tu rol {role ? <RoleBadge role={role} /> : null}
						</span>
					</p>
				) : (
					<Skeleton className="h-4 w-64" />
				)}
			</div>

			<div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-10">
				<SettingsNav ws={ws} current={section} role={role} />
				<div className="min-w-0">
					{error ? (
						<ErrorNotice error={error} onRetry={() => refetch()} />
					) : me.error ? (
						<ErrorNotice error={me.error} onRetry={() => me.refetch()} />
					) : ready ? (
						<Section
							section={section}
							props={{ ws, workspace, me: me.data, role }}
						/>
					) : isLoading || me.isLoading ? (
						<SectionSkeleton />
					) : null}
				</div>
			</div>
		</div>
	);
}

function Section({
	section,
	props,
}: {
	section: SettingsSection;
	props: SectionProps;
}) {
	switch (section) {
		case "perfil":
			return <ProfileSection {...props} />;
		case "workspaces":
			return <WorkspacesSection {...props} />;
		case "workspace":
			return <WorkspaceSection {...props} />;
		case "miembros":
			return <MembersSection {...props} />;
		case "invitaciones":
			return <InvitationsSection {...props} />;
		case "api-keys":
			return <ApiKeysSection {...props} />;
	}
}

function SettingsNav({
	ws,
	current,
	role,
}: {
	ws: string;
	current: SettingsSection;
	role: Role | null;
}) {
	const admin = canAdminister(role);
	const row = useRef<HTMLDivElement>(null);

	// En la fila desplazable (móvil), la sección actual queda a la vista.
	useEffect(() => {
		const scroller = row.current;
		const active = scroller?.querySelector<HTMLElement>(
			'[aria-current="page"]',
		);
		if (!scroller || !active || scroller.scrollWidth <= scroller.clientWidth)
			return;
		scroller.scrollLeft = active.offsetLeft - scroller.offsetLeft - 16;
	}, []);

	return (
		<nav aria-label="Ajustes" className="min-w-0">
			{/* Móvil: una fila que se desplaza dentro de sí misma; escritorio: columna por grupos. */}
			<div
				ref={row}
				className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:gap-6 lg:overflow-visible lg:px-0 lg:pb-0"
			>
				{SETTINGS_NAV.map((group) => (
					<div
						key={group.label}
						className="flex shrink-0 gap-1 lg:flex-col lg:gap-0.5"
					>
						<h2 className="label-caps mb-1.5 hidden lg:block">{group.label}</h2>
						<ul className="flex gap-1 lg:flex-col lg:gap-0.5">
							{group.items.map((item) => {
								const active = item.section === current;
								const locked = item.adminOnly && !admin;
								return (
									<li key={item.section} className="shrink-0">
										<a
											href={settingsRoutes.section(ws, item.section)}
											aria-current={active ? "page" : undefined}
											className={cn(
												"flex items-center justify-between gap-2 border px-3 py-2 text-sm font-semibold whitespace-nowrap",
												active
													? "border-ink-amarillo bg-ink-amarillo text-ground"
													: "border-rule text-paper-2 hover:border-field hover:text-paper lg:border-transparent",
											)}
										>
											{item.label}
											{locked ? (
												<>
													<LockIcon
														aria-hidden="true"
														className={cn(
															"size-3.5",
															active ? "text-ground" : "text-paper-4",
														)}
													/>
													<span className="sr-only">(solo admins)</span>
												</>
											) : null}
										</a>
									</li>
								);
							})}
						</ul>
					</div>
				))}
			</div>
		</nav>
	);
}

function SectionSkeleton() {
	return (
		<div
			className="flex flex-col gap-4"
			role="status"
			aria-label="Cargando ajustes"
		>
			<Skeleton className="h-12 w-64" />
			<Skeleton className="h-4 w-full max-w-[520px]" />
			<Skeleton className="mt-4 h-9 w-full max-w-md" />
			<Skeleton className="h-9 w-full max-w-md" />
		</div>
	);
}

export default island(SettingsScreen);

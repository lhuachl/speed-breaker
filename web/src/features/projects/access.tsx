import { EyeIcon } from "lucide-react";
import { useMounted, useNow } from "@/hooks/use-mounted";
import { canWrite, useMe, useWorkspace } from "@/hooks/use-workspaces";
import { todayIn } from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * Lo que una pantalla de Proyectos o Tiempo necesita del workspace: rol,
 * permisos, zona horaria y el día de hoy en esa zona (tras montar).
 */
export function useAccess(ws: string) {
	const mounted = useMounted();
	const now = useNow(60_000);
	const workspace = useWorkspace(ws);
	const me = useMe();
	const role = workspace.workspace?.role ?? null;
	const timeZone = workspace.workspace?.timezone ?? "UTC";
	return {
		...workspace,
		role,
		me: me.data ?? null,
		writable: canWrite(role),
		admin: role === "admin" || role === "owner",
		timeZone,
		today: mounted && workspace.workspace ? todayIn(timeZone, now) : null,
		now,
	};
}

/** Aviso para el rol de lector: explica por qué no hay botones de escritura. */
export function ReadOnlyNote({
	children,
	className,
}: {
	children?: React.ReactNode;
	className?: string;
}) {
	return (
		<p
			className={cn(
				"flex items-start gap-2 border border-rule px-3 py-2 text-[13px] text-paper-3",
				className,
			)}
		>
			<EyeIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
			<span>
				{children ??
					"Tu rol en este workspace es de lectura: puedes verlo todo, pero no crear ni cambiar nada. Pide a quien lo administra que te haga editor."}
			</span>
		</p>
	);
}

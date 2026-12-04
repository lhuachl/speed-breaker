import type { LucideIcon } from "lucide-react";

/**
 * Comando de la paleta ⌘K. Cada área puede añadir los suyos sin tocar la
 * paleta: exporta `commands: CommandProvider` desde
 * `src/features/<área>/commands.ts` y aparecen solos, agrupados por `group`.
 */
export interface PaletteCommand {
	id: string;
	/** Encabezado del grupo en la paleta («Proyectos», «Finanzas»…). */
	group: string;
	label: string;
	/** Palabras extra para el filtro (sin tildes también funciona). */
	keywords?: string[];
	icon?: LucideIcon;
	/** Destino: la paleta navega y se cierra. */
	href?: string;
	/** Acción en lugar de destino. */
	run?: () => void;
}

export type CommandProvider = (context: { ws: string }) => PaletteCommand[];

const providers = import.meta.glob<CommandProvider>(
	"../../features/*/commands.ts",
	{
		eager: true,
		import: "commands",
	},
);

/** Comandos que aportan las áreas para este workspace. */
export function featureCommands(ws: string): PaletteCommand[] {
	return Object.values(providers).flatMap((provider) => provider({ ws }));
}

import { FolderKanbanIcon, FolderPlusIcon, ListPlusIcon } from "lucide-react";
import type { CommandProvider } from "@/components/shell/commands";
import { routes } from "@/lib/routes";

/**
 * Comandos de Proyectos en la paleta ⌘K. Abrir un proyecto activo ya lo
 * ofrece la paleta; aquí van las altas y la lista completa (con los de otros
 * estados). Las altas abren su diálogo en la pantalla de Proyectos.
 */
export const commands: CommandProvider = ({ ws }) => [
	{
		id: "projects.new",
		group: "Proyectos",
		label: "Nuevo proyecto",
		keywords: ["crear", "cliente", "encargo"],
		icon: FolderPlusIcon,
		href: `${routes.projects(ws)}?nuevo=proyecto`,
	},
	{
		id: "projects.new-task",
		group: "Proyectos",
		label: "Nueva tarea en un proyecto",
		keywords: ["crear", "tarea", "pendiente", "todo"],
		icon: ListPlusIcon,
		href: `${routes.projects(ws)}?nueva=tarea`,
	},
	{
		id: "projects.all",
		group: "Proyectos",
		label: "Ir a un proyecto (todos los estados)",
		keywords: ["abrir", "archivados", "terminados", "pausa", "lista"],
		icon: FolderKanbanIcon,
		href: `${routes.projects(ws)}?estado=todos`,
	},
];

import {
	CalendarCheckIcon,
	FileTextIcon,
	FolderKanbanIcon,
	type LucideIcon,
	SettingsIcon,
	TimerIcon,
	WalletIcon,
} from "lucide-react";
import { routes, type Section } from "@/lib/routes";

export interface NavItem {
	section: Section;
	label: string;
	href: (ws: string) => string;
	/** Icono para la paleta de comandos (el riel va sin iconos, como el cartel). */
	icon: LucideIcon;
	/** Palabras extra con las que la paleta encuentra la sección. */
	keywords: string[];
}

/** Secciones del riel, en orden. Todas existen ya como ruta. */
export const NAV: readonly NavItem[] = [
	{
		section: "hoy",
		label: "Hoy",
		href: routes.hoy,
		icon: CalendarCheckIcon,
		keywords: ["inicio", "dia", "tareas"],
	},
	{
		section: "proyectos",
		label: "Proyectos",
		href: routes.projects,
		icon: FolderKanbanIcon,
		keywords: ["clientes", "tareas"],
	},
	{
		section: "tiempo",
		label: "Tiempo",
		href: routes.time,
		icon: TimerIcon,
		keywords: ["horas", "entradas", "temporizador"],
	},
	{
		section: "paginas",
		label: "Páginas",
		href: routes.pages,
		icon: FileTextIcon,
		keywords: ["notas", "documentos"],
	},
	{
		section: "finanzas",
		label: "Finanzas",
		href: routes.finance,
		icon: WalletIcon,
		keywords: ["dinero", "cuentas", "transacciones", "presupuestos"],
	},
	{
		section: "ajustes",
		label: "Ajustes",
		href: routes.settings,
		icon: SettingsIcon,
		keywords: ["workspace", "miembros", "perfil", "zona horaria"],
	},
];

import { CalendarRangeIcon, ClockPlusIcon } from "lucide-react";
import type { CommandProvider } from "@/components/shell/commands";
import { routes } from "@/lib/routes";

/** Comandos de Tiempo en la paleta ⌘K (el temporizador ya está en la paleta). */
export const commands: CommandProvider = ({ ws }) => [
	{
		id: "time.new-entry",
		group: "Tiempo",
		label: "Nueva entrada de tiempo manual",
		keywords: ["añadir", "horas", "registrar", "olvidé"],
		icon: ClockPlusIcon,
		href: `${routes.time(ws)}?nueva=entrada`,
	},
	{
		id: "time.week",
		group: "Tiempo",
		label: "Ver mis horas de esta semana",
		keywords: ["resumen", "semana", "horas", "facturables"],
		icon: CalendarRangeIcon,
		href: routes.time(ws),
	},
];

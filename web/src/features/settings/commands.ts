import {
	BuildingIcon,
	GlobeIcon,
	KeyRoundIcon,
	SparklesIcon,
	UserPlusIcon,
	UserRoundIcon,
} from "lucide-react";
import type { CommandProvider } from "@/components/shell/commands";
import { settingsRoutes } from "./nav";

/** Comandos de Ajustes en la paleta ⌘K. Cada uno abre su sección con la acción lista. */
export const commands: CommandProvider = ({ ws }) => [
	{
		id: "settings.invite",
		group: "Ajustes",
		label: "Invitar miembro",
		keywords: ["invitacion", "equipo", "email", "compartir", "miembros"],
		icon: UserPlusIcon,
		href: settingsRoutes.action(ws, "invitaciones", "invitar"),
	},
	{
		id: "settings.api-key",
		group: "Ajustes",
		label: "Crear API key",
		keywords: ["clave", "token", "integracion", "api"],
		icon: KeyRoundIcon,
		href: settingsRoutes.action(ws, "api-keys", "crear"),
	},
	{
		id: "settings.timezone",
		group: "Ajustes",
		label: "Cambiar zona horaria",
		keywords: ["zona", "hora", "timezone", "perfil", "pais"],
		icon: GlobeIcon,
		href: settingsRoutes.action(ws, "perfil", "zona"),
	},
	{
		id: "settings.create-workspace",
		group: "Ajustes",
		label: "Crear workspace",
		keywords: ["espacio", "compartido", "equipo", "cliente"],
		icon: BuildingIcon,
		href: settingsRoutes.action(ws, "workspaces", "crear"),
	},
	{
		id: "settings.profile",
		group: "Ajustes",
		label: "Ver perfil",
		keywords: ["nombre", "cuenta", "email"],
		icon: UserRoundIcon,
		href: settingsRoutes.section(ws, "perfil"),
	},
	{
		id: "settings.onboarding",
		group: "Ajustes",
		label: "Guía de inicio",
		keywords: ["bienvenida", "empezar", "primeros pasos", "onboarding"],
		icon: SparklesIcon,
		href: settingsRoutes.onboarding(ws),
	},
];

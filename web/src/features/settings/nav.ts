/** Subsecciones de Ajustes, cada una con su ruta `/w/[ws]/ajustes/<slug>`. */
export type SettingsSection =
	| "perfil"
	| "workspaces"
	| "workspace"
	| "miembros"
	| "invitaciones"
	| "api-keys";

export interface SettingsNavItem {
	section: SettingsSection;
	label: string;
	/** Solo admins y propietarios pueden usarla (los demás ven la explicación). */
	adminOnly?: boolean;
}

export interface SettingsNavGroup {
	label: string;
	items: SettingsNavItem[];
}

export const SETTINGS_NAV: readonly SettingsNavGroup[] = [
	{
		label: "Tu cuenta",
		items: [
			{ section: "perfil", label: "Perfil" },
			{ section: "workspaces", label: "Tus workspaces" },
		],
	},
	{
		label: "Este workspace",
		items: [
			{ section: "workspace", label: "Workspace" },
			{ section: "miembros", label: "Miembros" },
			{ section: "invitaciones", label: "Invitaciones", adminOnly: true },
			{ section: "api-keys", label: "API keys", adminOnly: true },
		],
	},
];

export const settingsRoutes = {
	section: (ws: string, section: SettingsSection) =>
		`/w/${ws}/ajustes/${section}`,
	/** Abre la sección y ejecuta su acción (`#invitar`, `#crear`, `#zona`). */
	action: (ws: string, section: SettingsSection, action: string) =>
		`/w/${ws}/ajustes/${section}#${action}`,
	onboarding: (ws: string) => `/w/${ws}/bienvenida`,
};

import type { ErrorCatalog } from "@/lib/errors";

const NOT_ADMIN =
	"Solo los admins y el propietario del workspace pueden hacer esto.";

/** Mensajes de Ajustes (se fusionan solos en `lib/errors.ts`). */
export const catalog: ErrorCatalog = {
	scoped: {
		"settings.profile": {
			UNAUTHENTICATED: "Tu sesión terminó. Vuelve a entrar para guardar.",
		},
		"settings.workspace": {
			FORBIDDEN:
				"Solo los admins y el propietario cambian el nombre y la zona del workspace.",
		},
		"settings.members": {
			FORBIDDEN: NOT_ADMIN,
		},
		"settings.members.role": {
			FORBIDDEN:
				"No puedes dar un rol por encima del tuyo ni cambiar el de un propietario.",
			RESOURCE_NOT_FOUND: "Esa persona ya no es miembro del workspace.",
		},
		"settings.members.remove": {
			FORBIDDEN:
				"No puedes quitar a un propietario ni a alguien con un rol por encima del tuyo.",
			RESOURCE_NOT_FOUND: "Esa persona ya no es miembro del workspace.",
		},
		"settings.transfer": {
			FORBIDDEN: "Solo el propietario puede transferir el workspace.",
			CONFLICT: "Un workspace personal no se puede transferir.",
			VALIDATION_FAILED:
				"Esa persona ya no es miembro del workspace. Recarga la página.",
		},
		"settings.leave": {
			FORBIDDEN:
				"El propietario no puede salir: el workspace se quedaría sin dueño.",
			RESOURCE_NOT_FOUND: "Ya no eres miembro de este workspace.",
		},
		"settings.invite": {
			FORBIDDEN: "No puedes invitar con un rol por encima del tuyo.",
			SERVICE_UNAVAILABLE:
				"Este servidor no tiene correo saliente configurado, así que no puede enviar invitaciones. Pide a quien lo administra que configure el SMTP.",
		},
		"settings.invitations": {
			FORBIDDEN: NOT_ADMIN,
		},
		"settings.invitations.revoke": {
			RESOURCE_NOT_FOUND: "Esa invitación ya no está pendiente.",
		},
		"settings.apikeys": {
			FORBIDDEN: NOT_ADMIN,
		},
		"settings.apikeys.create": {
			FORBIDDEN: "Una API key no puede tener un rol por encima del tuyo.",
		},
		"settings.apikeys.revoke": {
			RESOURCE_NOT_FOUND: "Esa API key ya no existe o ya estaba revocada.",
		},
		"workspaces.create": {
			RATE_LIMITED: "Demasiados workspaces seguidos. Espera un momento.",
		},
	},
	fields: {
		"settings.invite": {
			email: "Escribe el email de la persona, como nombre@dominio.com.",
			role: "Elige un rol: lector, editor o admin.",
		},
		"settings.apikeys.create": {
			name: "Ponle un nombre a la clave (hasta 80 caracteres).",
			role: "Elige un rol: lector, editor o admin.",
		},
		"settings.members.role": {
			role: "Elige un rol: lector, editor o admin.",
		},
		"settings.profile": {
			display_name: "Escribe tu nombre (hasta 80 caracteres).",
		},
		"settings.workspace": {
			name: "Escribe un nombre de 1 a 120 caracteres.",
		},
		"workspaces.create": {
			name: "Escribe un nombre de 1 a 120 caracteres.",
		},
	},
};

import type { ErrorCatalog } from "@/lib/errors";

/** Mensajes de entrar, registro e invitaciones (se fusionan solos en `lib/errors.ts`). */
export const catalog: ErrorCatalog = {
	scoped: {
		"auth.login": {
			UNAUTHENTICATED: "El email o la contraseña no coinciden.",
			RATE_LIMITED:
				"Demasiados intentos con este email. Espera unos minutos y vuelve a probar.",
		},
		"auth.register": {
			CONFLICT: "Ya hay una cuenta con ese email. Entra con ella.",
			RATE_LIMITED:
				"Demasiados registros desde esta conexión. Espera un minuto.",
		},
		"invitation.accept": {
			FORBIDDEN:
				"La invitación se envió a otro email. Entra con la cuenta de ese email para aceptarla.",
			CONFLICT:
				"Esta invitación ya no es válida o ya eres miembro del workspace.",
			RESOURCE_NOT_FOUND:
				"La invitación no existe o caducó. Pide que te la envíen de nuevo.",
		},
	},
	fields: {
		"auth.register": {
			email: "Escribe un email válido, como nombre@dominio.com.",
			password: "La contraseña debe tener entre 12 y 128 caracteres.",
		},
	},
};

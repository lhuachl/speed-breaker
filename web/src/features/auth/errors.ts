import type { ErrorCatalog } from "@/lib/errors";

/** Mensajes de entrar, registro e invitaciones (se fusionan solos en `lib/errors.ts`). */
export const catalog: ErrorCatalog = {
	codes: {
		EMAIL_NOT_VERIFIED:
			"Todavía no confirmaste tu correo. Abre el enlace que te enviamos o pide otro.",
		VERIFICATION_TOKEN_INVALID: "El enlace de confirmación caducó o ya se usó.",
	},
	scoped: {
		"auth.login": {
			UNAUTHENTICATED: "El email o la contraseña no coinciden.",
			RATE_LIMITED:
				"Demasiados intentos con este email. Espera unos minutos y vuelve a probar.",
		},
		"auth.register": {
			RATE_LIMITED:
				"Demasiados intentos de registro. Espera unos minutos y vuelve a probar.",
			SERVICE_UNAVAILABLE:
				"Ahora no podemos enviar el correo de confirmación. Prueba otra vez en un momento.",
		},
		"auth.resend": {
			RATE_LIMITED:
				"Ya pediste varios correos. Espera unos minutos antes de pedir otro.",
			SERVICE_UNAVAILABLE:
				"Ahora no podemos enviar correos. Prueba otra vez en un momento.",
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
		"auth.resend": {
			email: "Escribe un email válido, como nombre@dominio.com.",
		},
	},
};

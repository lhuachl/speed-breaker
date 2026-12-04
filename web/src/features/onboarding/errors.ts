import type { ErrorCatalog } from "@/lib/errors";

/** Mensajes de la guía de inicio (se fusionan solos en `lib/errors.ts`). */
export const catalog: ErrorCatalog = {
	scoped: {
		"onboarding.currency": {
			CONFLICT:
				"Ya existe una divisa con ese código en este workspace o en el catálogo global.",
			FORBIDDEN: "Tu rol en este workspace no permite crear divisas.",
		},
		"onboarding.account": {
			CONFLICT: "Ya tienes una cuenta con ese nombre.",
			FORBIDDEN: "Tu rol en este workspace no permite abrir cuentas.",
		},
	},
	fields: {
		"onboarding.currency": {
			code: "De 3 a 16 caracteres: letras mayúsculas, números o _, empezando por letra.",
			name: "Ponle un nombre de hasta 80 caracteres.",
			kind: "Elige propia, tiempo o cripto.",
			scale: "Entre 0 y 18 decimales.",
		},
		"onboarding.account": {
			name: "Ponle un nombre a la cuenta.",
			currency: "Esa divisa no sirve para una cuenta (las de tiempo no).",
			opening_balance: "Escribe el saldo como un número, por ejemplo 1200,50.",
		},
	},
};

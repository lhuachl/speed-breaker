import type { ErrorCatalog } from "@/lib/errors";

const READ_ONLY =
	"Tu rol en este workspace es de lectura: no puedes registrar ni cambiar tiempo.";

/** Mensajes de Tiempo (entradas manuales, resumen). Se fusionan solos en `lib/errors.ts`. */
export const catalog: ErrorCatalog = {
	scoped: {
		"time.entries": {
			RESOURCE_NOT_FOUND: "Este workspace no existe o ya no eres miembro.",
		},
		"time.summary": {
			RESOURCE_NOT_FOUND: "Este workspace no existe o ya no eres miembro.",
		},
		"time.create": { FORBIDDEN: READ_ONLY },
		"time.update": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "Esa entrada ya no existe.",
			CONFLICT:
				"La entrada cambió mientras la editabas. Recarga y vuelve a intentarlo.",
		},
		"time.delete": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "La entrada ya estaba borrada.",
		},
	},
	fields: {
		"time.create": {
			started_at: "Revisa la hora de inicio.",
			stopped_at: "El fin debe ser posterior al inicio.",
			project_id: "Ese proyecto ya no existe en este workspace.",
			task_id: "Esa tarea no es del proyecto elegido. Elige una de la lista.",
			user_id: "Solo admin puede imputar tiempo a otra persona.",
			note: "La nota es demasiado larga (hasta 2000 caracteres).",
		},
		"time.update": {
			started_at: "Revisa la hora de inicio.",
			stopped_at:
				"El fin debe ser posterior al inicio; una entrada cerrada no vuelve a ponerse en marcha.",
			project_id:
				"Ese proyecto ya no existe en este workspace. Para quitarlo, quita también la tarea.",
			task_id: "Esa tarea no es del proyecto elegido. Elige una de la lista.",
			note: "La nota es demasiado larga (hasta 2000 caracteres).",
		},
		"time.summary": {
			to: "El periodo no puede pasar de 366 días y debe terminar después de empezar.",
		},
		"time.entries": {
			to: "La fecha final debe ser igual o posterior a la inicial.",
		},
	},
};

import type { ErrorCatalog } from "@/lib/errors";

/**
 * Mensajes de Hoy y del temporizador. Se fusionan solos en `lib/errors.ts`
 * (cada área tiene su `errors.ts` con `export const catalog`).
 */
export const catalog: ErrorCatalog = {
	scoped: {
		"hoy.tasks": {
			RESOURCE_NOT_FOUND:
				"Alguno de tus proyectos ya no existe. Recarga la página.",
		},
		"hoy.economics": {
			FORBIDDEN: "Tu rol no permite ver la rentabilidad de este proyecto.",
		},
		"tasks.update": {
			FORBIDDEN:
				"Tu rol en este workspace es de lectura: no puedes cambiar tareas.",
			RESOURCE_NOT_FOUND: "Esa tarea ya no existe.",
		},
		"time.start": {
			CONFLICT: "Ya tienes un temporizador en marcha.",
			FORBIDDEN:
				"Tu rol en este workspace es de lectura: no puedes registrar tiempo.",
		},
		"time.stop": {
			RESOURCE_NOT_FOUND: "El temporizador ya estaba detenido.",
		},
		"time.timer": {
			RESOURCE_NOT_FOUND: "Este workspace no existe o ya no eres miembro.",
		},
	},
	fields: {
		"time.start": {
			project_id: "Ese proyecto ya no existe en este workspace.",
			task_id: "Esa tarea ya no existe en este workspace.",
		},
	},
};

import type { ErrorCatalog } from "@/lib/errors";

const READ_ONLY =
	"Tu rol en este workspace es de lectura: puedes ver, pero no cambiar.";

/**
 * Mensajes de Proyectos (lista, ficha, tareas, rentabilidad, transacciones
 * vinculadas y páginas). Se fusionan solos en `lib/errors.ts`.
 */
export const catalog: ErrorCatalog = {
	scoped: {
		"projects.list": {
			RESOURCE_NOT_FOUND: "Este workspace no existe o ya no eres miembro.",
		},
		"projects.detail": {
			RESOURCE_NOT_FOUND:
				"Este proyecto no existe o se borró. Vuelve a la lista de proyectos.",
		},
		"projects.create": { FORBIDDEN: READ_ONLY },
		"projects.update": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "Este proyecto ya no existe.",
		},
		"projects.delete": {
			FORBIDDEN:
				"Solo quien administra el workspace (admin o propietario) puede borrar proyectos.",
			RESOURCE_NOT_FOUND: "El proyecto ya estaba borrado.",
		},
		"tasks.create": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "El proyecto ya no existe.",
		},
		"tasks.update": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "Esa tarea ya no existe.",
		},
		"tasks.delete": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "La tarea ya estaba borrada.",
		},
		"tasks.move": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "Alguna tarea ya no existe. Recarga la lista.",
		},
		"projects.economics": {
			FORBIDDEN: "Tu rol no permite ver la rentabilidad de este proyecto.",
			RESOURCE_NOT_FOUND: "Este proyecto ya no existe.",
		},
		"projects.link": {
			FORBIDDEN: READ_ONLY,
			CONFLICT:
				"Esa transacción ya está vinculada a un proyecto: una transacción solo cuenta en uno.",
			RESOURCE_NOT_FOUND: "Este proyecto ya no existe.",
		},
		"projects.unlink": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "Esa transacción ya no estaba vinculada.",
		},
		"projects.pages": {
			FORBIDDEN: READ_ONLY,
		},
	},
	fields: {
		"projects.economics": {
			from: "Revisa la fecha inicial.",
			to: "El periodo no puede pasar de 366 días y debe terminar después de empezar.",
		},
		"projects.link": {
			transaction_id:
				"Esa transacción no se puede vincular: es una reversión (vincula la original) o ya no existe.",
		},
		"projects.update": {
			due_date: "La fecha límite no puede ser anterior a la de inicio.",
		},
		"projects.create": {
			due_date: "La fecha límite no puede ser anterior a la de inicio.",
		},
		"tasks.create": {
			title: "Escribe un título (hasta 500 caracteres).",
			parent_task_id: "La tarea padre ya no existe en este proyecto.",
		},
		"tasks.update": {
			title: "Escribe un título (hasta 500 caracteres).",
			parent_task_id:
				"Una tarea no puede colgar de sí misma ni de sus subtareas.",
		},
	},
};

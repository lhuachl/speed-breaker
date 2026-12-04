import type { ErrorCatalog } from "@/lib/errors";

/** Mensajes del área de páginas (se fusionan solos en `lib/errors.ts`). */
export const catalog: ErrorCatalog = {
	scoped: {
		"pages.load": {
			RESOURCE_NOT_FOUND: "Esta página no existe o se borró definitivamente.",
		},
		"pages.create": {
			RESOURCE_NOT_FOUND:
				"La página padre ya no existe. Crea la página en el primer nivel.",
			CONFLICT: "La página padre está archivada: restáurala primero.",
		},
		"pages.update": {
			CONFLICT:
				"La página está archivada y no se puede editar. Restáurala para seguir.",
		},
		"pages.move": {
			CONFLICT: "La página o su destino están archivados.",
			RESOURCE_NOT_FOUND: "El destino ya no existe.",
		},
		"pages.archive": {
			RESOURCE_NOT_FOUND: "La página ya no existe.",
		},
		"pages.restore": {
			CONFLICT:
				"Su página padre sigue archivada. Restaura primero la página padre.",
		},
		"pages.delete": {
			FORBIDDEN:
				"Solo un admin del workspace puede borrar páginas para siempre.",
		},
		"pages.blocks": {
			CONFLICT:
				"Esta página cambió en otra parte. Cargamos la versión guardada y tu texto sin guardar está a salvo abajo.",
			VALIDATION_FAILED:
				"Un cambio no se pudo guardar. Cargamos la versión guardada y tu texto está a salvo abajo.",
		},
		"pages.search": {
			VALIDATION_FAILED: "Escribe entre 1 y 200 caracteres para buscar.",
		},
		"pages.mention": {
			RESOURCE_NOT_FOUND: "Lo que mencionaste ya no existe en este workspace.",
		},
	},
	fields: {
		"pages.create": {
			title: "El título admite hasta 200 caracteres.",
			icon: "El icono admite hasta 32 caracteres.",
			parent_id: "La página padre ya no existe.",
		},
		"pages.update": {
			title: "El título admite hasta 200 caracteres.",
			icon: "El icono admite hasta 32 caracteres.",
		},
		"pages.move": {
			parent_id:
				"Una página no puede ir dentro de sí misma ni de una de sus subpáginas.",
		},
		"pages.blocks": {
			text: "Un bloque admite hasta 10.000 caracteres.",
			content: "El contenido de un bloque no es válido.",
		},
		"pages.search": {
			q: "Escribe entre 1 y 200 caracteres para buscar.",
		},
	},
};

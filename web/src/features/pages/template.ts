import {
	append,
	type BlockOperation,
	diff,
	emptyDoc,
	makeBlock,
} from "./model";

/**
 * Plantilla «Notas del cliente» para la primera página. Contenido sintético:
 * estructura y textos de ejemplo, sin datos de nadie. Se inserta con un solo
 * lote, igual que lo haría el editor.
 */
export const CLIENT_NOTES_TITLE = "Notas del cliente";

export function clientNotesOperations(): BlockOperation[] {
	let doc = emptyDoc();
	const add = (...args: Parameters<typeof makeBlock>) => {
		doc = append(doc, makeBlock(...args));
	};
	add("paragraph", {
		text: "Plantilla: cambia los textos de ejemplo por los de tu cliente.",
	});
	add("heading_1", { text: "Contexto" });
	add("paragraph", {
		text: "Quién es el cliente, qué necesita y cómo prefiere trabajar (canal, horarios, quién decide).",
	});
	add("heading_2", { text: "Acuerdos" });
	add("checklist", { text: "Alcance confirmado por escrito", checked: false });
	add("checklist", {
		text: "Tarifa y forma de pago acordadas",
		checked: false,
	});
	add("checklist", {
		text: "Fecha de entrega en el calendario",
		checked: false,
	});
	add("heading_2", { text: "Reuniones" });
	add("bulleted_list", { text: "Fecha · qué se decidió · próximos pasos" });
	add("quote", { text: "Lo que el cliente dijo, con sus palabras." });
	add("divider");
	add("paragraph", {
		text: "Escribe «@» para mencionar el proyecto y verlo enlazado desde aquí.",
	});
	return diff({ doc: emptyDoc(), versions: {} }, doc);
}

/** Esquema de la plantilla para la vista previa del estado vacío. */
export const CLIENT_NOTES_OUTLINE: {
	kind: "h" | "check" | "text";
	text: string;
}[] = [
	{ kind: "h", text: "Contexto" },
	{ kind: "text", text: "Quién es el cliente y cómo prefiere trabajar" },
	{ kind: "h", text: "Acuerdos" },
	{ kind: "check", text: "Alcance confirmado por escrito" },
	{ kind: "check", text: "Tarifa y forma de pago acordadas" },
	{ kind: "h", text: "Reuniones" },
	{ kind: "text", text: "Fecha · qué se decidió · próximos pasos" },
];

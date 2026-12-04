import {
	AtSignIcon,
	CodeIcon,
	Heading1Icon,
	Heading2Icon,
	Heading3Icon,
	ListChecksIcon,
	ListIcon,
	ListOrderedIcon,
	type LucideIcon,
	MinusIcon,
	PilcrowIcon,
	QuoteIcon,
} from "lucide-react";
import type { BlockType } from "./model";

export interface BlockTypeInfo {
	type: BlockType;
	label: string;
	/** Nombre accesible del campo de texto del bloque. */
	field: string;
	hint: string;
	shortcut?: string;
	keywords: string[];
	icon: LucideIcon;
}

/** Catálogo del menú `/`, en el orden en que aparece. */
export const BLOCK_TYPES: BlockTypeInfo[] = [
	{
		type: "paragraph",
		label: "Texto",
		field: "Párrafo",
		hint: "Párrafo normal",
		keywords: ["parrafo", "texto", "text"],
		icon: PilcrowIcon,
	},
	{
		type: "heading_1",
		label: "Encabezado 1",
		field: "Encabezado 1",
		hint: "Título de sección",
		shortcut: "#",
		keywords: ["titulo", "h1", "encabezado"],
		icon: Heading1Icon,
	},
	{
		type: "heading_2",
		label: "Encabezado 2",
		field: "Encabezado 2",
		hint: "Subtítulo",
		shortcut: "##",
		keywords: ["subtitulo", "h2", "encabezado"],
		icon: Heading2Icon,
	},
	{
		type: "heading_3",
		label: "Encabezado 3",
		field: "Encabezado 3",
		hint: "Apartado menor",
		shortcut: "###",
		keywords: ["h3", "encabezado"],
		icon: Heading3Icon,
	},
	{
		type: "bulleted_list",
		label: "Lista",
		field: "Elemento de lista",
		hint: "Lista con viñetas",
		shortcut: "-",
		keywords: ["vinetas", "lista", "bullet"],
		icon: ListIcon,
	},
	{
		type: "numbered_list",
		label: "Lista numerada",
		field: "Elemento de lista numerada",
		hint: "1, 2, 3…",
		shortcut: "1.",
		keywords: ["numeros", "lista", "ordenada"],
		icon: ListOrderedIcon,
	},
	{
		type: "checklist",
		label: "Checklist",
		field: "Elemento de checklist",
		hint: "Tareas con marca",
		shortcut: "[]",
		keywords: ["tareas", "check", "pendiente", "todo"],
		icon: ListChecksIcon,
	},
	{
		type: "quote",
		label: "Cita",
		field: "Cita",
		hint: "Palabras de otra persona",
		shortcut: ">",
		keywords: ["cita", "quote"],
		icon: QuoteIcon,
	},
	{
		type: "code",
		label: "Código",
		field: "Bloque de código",
		hint: "Texto monoespaciado",
		shortcut: "```",
		keywords: ["codigo", "code", "snippet"],
		icon: CodeIcon,
	},
	{
		type: "divider",
		label: "Divisor",
		field: "Divisor",
		hint: "Línea de separación",
		shortcut: "---",
		keywords: ["separador", "linea", "divisor"],
		icon: MinusIcon,
	},
	{
		type: "mention",
		label: "Mención",
		field: "Mención",
		hint: "Página, proyecto, tarea, cuenta…",
		shortcut: "@",
		keywords: ["mencion", "enlace", "link", "proyecto", "tarea"],
		icon: AtSignIcon,
	},
];

export const BLOCK_INFO = Object.fromEntries(
	BLOCK_TYPES.map((info) => [info.type, info]),
) as Record<BlockType, BlockTypeInfo>;

/** Placeholder del bloque vacío con foco. */
export function placeholderFor(type: BlockType): string {
	switch (type) {
		case "heading_1":
		case "heading_2":
		case "heading_3":
			return "Encabezado";
		case "bulleted_list":
		case "numbered_list":
			return "Elemento";
		case "checklist":
			return "Por hacer";
		case "quote":
			return "Cita";
		case "code":
			return "Código";
		default:
			return "Escribe, «/» para tipos, «@» para mencionar";
	}
}

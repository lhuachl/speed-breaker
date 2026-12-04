import {
	FilePlusIcon,
	FileSymlinkIcon,
	FilesIcon,
	TextSearchIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { CommandProvider } from "@/components/shell/commands";
import { describeError } from "@/lib/errors";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { createPage } from "./hooks";

/** Página abierta ahora (`/w/<ws>/paginas/<id>`), leída al ejecutar el comando. */
export function openPageId(pathname: string): string | null {
	const match =
		/^\/w\/[^/]+\/paginas\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i.exec(
			pathname,
		);
	return match?.[1]?.toLowerCase() ?? null;
}

async function newPage(ws: string, parentId: string | null) {
	try {
		const page = await createPage(ws, parentId ? { parent_id: parentId } : {});
		await go(routes.page(ws, page.id));
	} catch (error) {
		toast.error(describeError(error, "pages.create").title);
	}
}

/** Comandos de páginas en la paleta ⌘K. */
export const commands: CommandProvider = ({ ws }) => [
	{
		id: "pages.new",
		group: "Páginas",
		label: "Nueva página",
		keywords: ["crear", "pagina", "nota", "documento"],
		icon: FilePlusIcon,
		run: () => void newPage(ws, null),
	},
	{
		id: "pages.new-child",
		group: "Páginas",
		label: "Nueva subpágina de la página abierta",
		keywords: ["crear", "hija", "subpagina", "dentro"],
		icon: FileSymlinkIcon,
		run: () => {
			const parent = openPageId(window.location.pathname);
			if (!parent) {
				toast.info("Abre una página para crear una subpágina dentro.");
				void go(routes.pages(ws));
				return;
			}
			void newPage(ws, parent);
		},
	},
	{
		id: "pages.tree",
		group: "Páginas",
		label: "Ir a una página",
		keywords: ["arbol", "paginas", "notas", "abrir"],
		icon: FilesIcon,
		href: routes.pages(ws),
	},
	{
		id: "pages.search",
		group: "Páginas",
		label: "Buscar en las páginas",
		keywords: ["buscar", "texto", "encontrar"],
		icon: TextSearchIcon,
		href: routes.search(ws),
	},
];

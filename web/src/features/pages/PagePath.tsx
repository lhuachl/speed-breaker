import { ChevronRightIcon } from "lucide-react";
import { Fragment } from "react";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { usePage } from "./hooks";

const MAX_DEPTH = 8;

function Separator() {
	return (
		<ChevronRightIcon
			aria-hidden="true"
			className="size-3.5 shrink-0 text-paper-4"
		/>
	);
}

/** Antepasados de una página, del primer nivel hacia abajo (uno por petición, en caché). */
function Ancestors({
	ws,
	id,
	depth,
	linked,
}: {
	ws: string;
	id: string;
	depth: number;
	linked: boolean;
}) {
	const page = usePage(ws, id);
	if (!page.data) {
		return (
			<li className="flex items-center gap-1.5">
				<span className="skeleton-ink inline-block h-3 w-16" />
				<Separator />
			</li>
		);
	}
	const parent = page.data.parent_id;
	const title = page.data.title || "Sin título";
	return (
		<>
			{parent && depth < MAX_DEPTH ? (
				<Ancestors ws={ws} id={parent} depth={depth + 1} linked={linked} />
			) : null}
			<li className="flex min-w-0 items-center gap-1.5">
				{linked ? (
					<a
						href={routes.page(ws, id)}
						className="max-w-[16ch] truncate text-paper-3 hover:text-paper hover:underline"
					>
						{title}
					</a>
				) : (
					<span className="max-w-[16ch] truncate">{title}</span>
				)}
				<Separator />
			</li>
		</>
	);
}

/**
 * Ruta de una página: «Páginas › Padre › Hija». Con `current`, cierra con la
 * página abierta (miga de pan); sin él, solo los antepasados (resultados).
 */
export function PagePath({
	ws,
	parentId,
	current,
	linked = true,
	className,
}: {
	ws: string;
	parentId: string | null | undefined;
	current?: string;
	linked?: boolean;
	className?: string;
}) {
	const list = (
		<ol
			className={cn(
				"flex min-w-0 flex-wrap items-center gap-1.5 text-[13px]",
				className,
			)}
		>
			<li className="flex items-center gap-1.5">
				{linked ? (
					<a
						href={routes.pages(ws)}
						className="font-semibold text-paper-3 hover:text-paper hover:underline"
					>
						Páginas
					</a>
				) : (
					<span>Páginas</span>
				)}
				<Separator />
			</li>
			{parentId ? (
				<Ancestors ws={ws} id={parentId} depth={0} linked={linked} />
			) : null}
			{current !== undefined ? (
				<li
					aria-current="page"
					className="min-w-0 truncate font-semibold text-paper"
				>
					{current || "Sin título"}
				</li>
			) : null}
		</ol>
	);
	if (current === undefined) return <Fragment>{list}</Fragment>;
	return <nav aria-label="Ruta de la página">{list}</nav>;
}

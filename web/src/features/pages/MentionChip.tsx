import {
	ArrowLeftRightIcon,
	FileTextIcon,
	FolderIcon,
	type LucideIcon,
	SquareCheckIcon,
	WalletIcon,
} from "lucide-react";
import type { CSSProperties, KeyboardEvent } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { type InkSource, inkFor, ON_INK } from "@/lib/inks";
import { cn } from "@/lib/utils";
import { useMention } from "./hooks";
import {
	isMentionType,
	MENTION_LABELS,
	type MentionTarget,
	mentionHref,
} from "./mentions";

const ICONS: Record<string, LucideIcon> = {
	page: FileTextIcon,
	project: FolderIcon,
	task: SquareCheckIcon,
	finance_account: WalletIcon,
	finance_transaction: ArrowLeftRightIcon,
};

/**
 * Tinta de un chip. Cada proyecto tiene una tinta fija en todas las vistas:
 * un proyecto lleva la suya y una tarea, la de su proyecto. Lo demás (páginas,
 * cuentas, transacciones) no tiene tinta: va en papel con contorno (`null`).
 */
export function chipInk(
	type: string,
	project?: InkSource | null,
): string | null {
	if ((type === "project" || type === "task") && project)
		return inkFor(project).cssVar;
	return null;
}

/** Props para que el editor enfoque y maneje el chip como bloque. */
export interface ChipFocusProps {
	"data-block-id": string;
	"aria-describedby": string;
	onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * Mención como chip de tinta: el tipo con su icono y el nombre de la entidad,
 * enlazado a su pantalla. Si la entidad desapareció, queda tachada y sin enlace.
 */
export function MentionChip({
	ws,
	target,
	className,
	focusProps,
}: {
	ws: string;
	target: MentionTarget;
	className?: string;
	focusProps?: ChipFocusProps;
}) {
	const resolved = useMention(ws, target);
	const Icon = ICONS[target.type] ?? FileTextIcon;
	const typeLabel = isMentionType(target.type)
		? MENTION_LABELS[target.type]
		: "Enlace";

	if (resolved.isLoading) {
		return (
			<Skeleton
				className={cn("inline-block h-7 w-40 align-middle", className)}
				role="status"
				aria-label="Cargando la mención"
			/>
		);
	}

	const data = resolved.data;
	if (!data || data.missing || resolved.isError) {
		const Tag = focusProps ? "button" : "span";
		return (
			<Tag
				{...(focusProps ? { type: "button" as const, ...focusProps } : {})}
				className={cn(
					"inline-flex max-w-full items-center gap-1.5 border border-field px-2 py-1 text-sm text-paper-3 line-through decoration-ink-fucsia decoration-2",
					className,
				)}
			>
				<Icon aria-hidden="true" className="size-3.5 shrink-0" />
				{typeLabel} que ya no existe
			</Tag>
		);
	}

	const ink = chipInk(
		target.type,
		data.projectId ? { id: data.projectId, color: data.color ?? null } : null,
	);
	const href = mentionHref(ws, {
		...target,
		projectId: data.projectId ?? null,
	});
	const style: CSSProperties | undefined = ink
		? { background: ink, color: ON_INK }
		: undefined;
	const body = (
		<>
			<Icon aria-hidden="true" className="size-3.5 shrink-0" />
			<span className="sr-only">{typeLabel}: </span>
			<span className="truncate">{data.title}</span>
			{data.archived ? (
				<span className="text-[10px] font-extrabold tracking-[0.08em] uppercase opacity-80">
					archivado
				</span>
			) : null}
		</>
	);
	const classes = cn(
		"inline-flex max-w-full items-center gap-1.5 rounded-sm border px-2 py-1 text-[14px] leading-tight font-extrabold no-underline",
		ink ? "border-transparent" : "border-paper-3 bg-transparent text-paper",
		data.archived && "opacity-70",
		className,
	);
	if (!href) {
		const Tag = focusProps ? "button" : "span";
		return (
			<Tag
				{...(focusProps ? { type: "button" as const, ...focusProps } : {})}
				data-mention={target.type}
				className={classes}
				style={style}
			>
				{body}
			</Tag>
		);
	}
	return (
		<a
			{...focusProps}
			href={href}
			data-mention={target.type}
			className={cn(
				classes,
				"outline-offset-2 hover:underline hover:decoration-2 focus-visible:outline-2 focus-visible:outline-paper",
			)}
			style={style}
		>
			{body}
		</a>
	);
}

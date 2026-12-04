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
import { inkFor, ON_INK } from "@/lib/inks";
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

/** Tinta fija por tipo; un proyecto (o la tarea de un proyecto) lleva la suya. */
const TYPE_INK: Record<string, string> = {
	page: "var(--ink-amarillo)",
	task: "var(--ink-cian)",
	finance_account: "var(--ink-verde)",
	finance_transaction: "var(--ink-verde)",
};

export function chipInk(
	type: string,
	project?: { id: string; color?: string | null } | null,
): string {
	if (type === "project" && project) return inkFor(project).cssVar;
	return TYPE_INK[type] ?? "var(--ink-naranja)";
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
		target.type === "project"
			? { id: target.id, color: data.color ?? null }
			: null,
	);
	const href = mentionHref(ws, {
		...target,
		projectId: data.projectId ?? null,
	});
	const style = { background: ink, color: ON_INK } as CSSProperties;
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
		"inline-flex max-w-full items-center gap-1.5 rounded-sm px-2 py-1 text-[14px] leading-tight font-extrabold no-underline",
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

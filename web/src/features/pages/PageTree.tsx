import {
	ArchiveIcon,
	ChevronRightIcon,
	EllipsisIcon,
	FilePlusIcon,
	FolderInputIcon,
	PencilIcon,
} from "lucide-react";
import { type DragEvent, useState } from "react";
import { toast } from "sonner";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { describeError } from "@/lib/errors";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import {
	type Page,
	useArchivePage,
	useChildPages,
	useCreatePage,
	useRestorePage,
	useUpdatePage,
} from "./hooks";
import { MentionChip } from "./MentionChip";
import { MovePageDialog } from "./MovePageDialog";
import { PageIcon } from "./PageIcon";

export interface TreeContext {
	ws: string;
	writable: boolean;
	expanded: string[];
	toggle: (id: string, open?: boolean) => void;
	dragging: string | null;
	setDragging: (id: string | null) => void;
	movePage: (id: string, parentId: string | null) => void;
}

const INDENT = 22;

/** Árbol de páginas: cada rama pide sus hijas al desplegarse. */
export function PageTree({ pages, ctx }: { pages: Page[]; ctx: TreeContext }) {
	return (
		<ul className="flex flex-col" aria-label="Árbol de páginas">
			{pages.map((page) => (
				<TreeNode key={page.id} page={page} depth={0} ctx={ctx} />
			))}
		</ul>
	);
}

function TreeNode({
	page,
	depth,
	ctx,
}: {
	page: Page;
	depth: number;
	ctx: TreeContext;
}) {
	const { ws } = ctx;
	const open = ctx.expanded.includes(page.id);
	const children = useChildPages(ws, page.id, open);
	const [renaming, setRenaming] = useState(false);
	const [moving, setMoving] = useState(false);
	const [over, setOver] = useState(false);
	const update = useUpdatePage(ws);
	const create = useCreatePage(ws);
	const archive = useArchivePage(ws);
	const restore = useRestorePage(ws);
	const title = page.title || "Sin título";

	const rename = (value: string) => {
		setRenaming(false);
		const next = value.trim();
		if (next === page.title) return;
		update.mutate(
			{ id: page.id, changes: { title: next } },
			{
				onError: (error) =>
					toast.error(describeError(error, "pages.update").title),
			},
		);
	};

	const canDrop = ctx.dragging !== null && ctx.dragging !== page.id;
	const onDragOver = (event: DragEvent<HTMLDivElement>) => {
		if (!canDrop) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		if (!over) setOver(true);
	};
	const onDrop = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		setOver(false);
		const dragged = ctx.dragging;
		ctx.setDragging(null);
		if (!dragged || dragged === page.id) return;
		ctx.movePage(dragged, page.id);
		ctx.toggle(page.id, true);
	};

	return (
		<li className="flex flex-col">
			{/* biome-ignore lint/a11y/noStaticElementInteractions: fila arrastrable; «Mover a…» es la alternativa de teclado */}
			<div
				draggable={ctx.writable && !renaming}
				onDragStart={(event) => {
					event.dataTransfer.effectAllowed = "move";
					event.dataTransfer.setData("text/plain", page.id);
					ctx.setDragging(page.id);
				}}
				onDragEnd={() => {
					ctx.setDragging(null);
					setOver(false);
				}}
				onDragOver={onDragOver}
				onDragLeave={() => setOver(false)}
				onDrop={onDrop}
				data-page-row={page.id}
				className={cn(
					"group/row flex min-h-11 items-center gap-1.5 border-b border-rule-soft pr-1",
					over &&
						"bg-ink-amarillo/10 outline-2 -outline-offset-2 outline-ink-amarillo",
					ctx.dragging === page.id && "opacity-40",
				)}
				style={{ paddingLeft: depth * INDENT }}
			>
				<button
					type="button"
					aria-expanded={open}
					aria-label={`${open ? "Plegar" : "Desplegar"} «${title}»`}
					onClick={() => ctx.toggle(page.id)}
					className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-paper-3 hover:bg-accent hover:text-paper"
				>
					<ChevronRightIcon
						aria-hidden="true"
						className={cn("size-4", open && "rotate-90")}
					/>
				</button>
				<PageIcon icon={page.icon} className="text-paper-2" />
				{renaming ? (
					<input
						// biome-ignore lint/a11y/noAutofocus: el usuario acaba de pedir renombrar
						autoFocus
						defaultValue={page.title}
						maxLength={200}
						aria-label={`Nuevo título de «${title}»`}
						onBlur={(event) => rename(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") rename(event.currentTarget.value);
							if (event.key === "Escape") setRenaming(false);
						}}
						className="h-8 min-w-0 flex-1 rounded-sm border border-field bg-ground px-2 text-[15px] font-semibold outline-none focus:border-ink-amarillo"
					/>
				) : (
					<a
						href={routes.page(ws, page.id)}
						draggable={false}
						className={cn(
							"min-w-0 flex-1 truncate py-2 text-[15px] font-semibold hover:underline",
							page.title ? "text-paper" : "text-paper-3",
						)}
					>
						{title}
					</a>
				)}
				{page.attached_to ? (
					<span className="hidden max-w-[40%] shrink-0 sm:inline-flex">
						<MentionChip
							ws={ws}
							target={{ type: page.attached_to.type, id: page.attached_to.id }}
							className="py-0.5 text-[11px]"
						/>
					</span>
				) : null}
				{ctx.writable ? (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button
								type="button"
								aria-label={`Acciones de «${title}»`}
								className="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-paper-3 opacity-100 hover:bg-accent hover:text-paper focus-visible:opacity-100 data-[state=open]:opacity-100 sm:opacity-0 sm:group-focus-within/row:opacity-100 sm:group-hover/row:opacity-100"
							>
								<EllipsisIcon aria-hidden="true" className="size-4" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="w-52">
							<DropdownMenuItem
								onSelect={() =>
									create.mutate(
										{ parent_id: page.id },
										{
											onSuccess: (child) => {
												ctx.toggle(page.id, true);
												void go(routes.page(ws, child.id));
											},
											onError: (error) =>
												toast.error(describeError(error, "pages.create").title),
										},
									)
								}
							>
								<FilePlusIcon aria-hidden="true" />
								Nueva subpágina
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => setRenaming(true)}>
								<PencilIcon aria-hidden="true" />
								Renombrar
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => setMoving(true)}>
								<FolderInputIcon aria-hidden="true" />
								Mover a…
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								variant="destructive"
								onSelect={() =>
									archive.mutate(page.id, {
										onSuccess: () =>
											toast.success(
												`«${title}» archivada con sus subpáginas.`,
												{
													action: {
														label: "Deshacer",
														onClick: () =>
															restore.mutate(page.id, {
																onError: (error) =>
																	toast.error(
																		describeError(error, "pages.restore").title,
																	),
															}),
													},
												},
											),
										onError: (error) =>
											toast.error(describeError(error, "pages.archive").title),
									})
								}
							>
								<ArchiveIcon aria-hidden="true" />
								Archivar
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}
			</div>
			{open ? (
				children.isLoading ? (
					<div
						className="py-2"
						style={{ paddingLeft: (depth + 1) * INDENT + 36 }}
						role="status"
						aria-label="Cargando subpáginas"
					>
						<Skeleton className="h-4 w-40" />
					</div>
				) : (children.data ?? []).length === 0 ? (
					<p
						className="border-b border-rule-soft py-2 text-[13px] text-paper-4"
						style={{ paddingLeft: (depth + 1) * INDENT + 36 }}
					>
						Sin subpáginas
					</p>
				) : (
					<ul className="flex flex-col">
						{(children.data ?? []).map((child) => (
							<TreeNode
								key={child.id}
								page={child}
								depth={depth + 1}
								ctx={ctx}
							/>
						))}
					</ul>
				)
			) : null}
			{moving ? (
				<MovePageDialog
					ws={ws}
					page={page}
					open={moving}
					onOpenChange={setMoving}
				/>
			) : null}
		</li>
	);
}

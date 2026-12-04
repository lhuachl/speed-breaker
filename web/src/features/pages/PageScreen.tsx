import { useQueryClient } from "@tanstack/react-query";
import {
	ArchiveIcon,
	ArchiveRestoreIcon,
	EllipsisIcon,
	FilePlusIcon,
	FolderInputIcon,
	PaperclipIcon,
	XIcon,
} from "lucide-react";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { canWrite, useWorkspace } from "@/hooks/use-workspaces";
import { isApiError } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import type { EditorHandle } from "./BlockEditor";
import {
	type Page,
	rememberVisit,
	useArchivePage,
	useCreatePage,
	usePage,
	usePageBlocks,
	useRestorePage,
	useUpdatePage,
} from "./hooks";
import { pageKeys } from "./keys";
import { LinksPanel } from "./LinksPanel";
import { MentionChip } from "./MentionChip";
import { MovePageDialog } from "./MovePageDialog";
import { PAGE_ICONS, PageIcon } from "./PageIcon";
import { PagePath } from "./PagePath";
import { PageTitle } from "./PageTitle";
import { ReadOnlyBlocks } from "./ReadOnlyBlocks";
import { SaveIndicator, worstState } from "./SaveIndicator";
import type { SaveState } from "./useBlockSync";

const BlockEditor = lazy(() => import("./BlockEditor"));

function EditorSkeleton() {
	return (
		<div
			className="flex flex-col gap-3"
			role="status"
			aria-label="Cargando el editor"
		>
			<Skeleton className="h-5 w-full max-w-[600px]" />
			<Skeleton className="h-5 w-full max-w-[540px]" />
			<Skeleton className="h-5 w-full max-w-[580px]" />
			<Skeleton className="mt-4 h-8 w-64" />
			<Skeleton className="h-5 w-full max-w-[520px]" />
		</div>
	);
}

/**
 * Una página: miga de pan, icono, título en Anton, entidad adjunta, editor de
 * bloques (o lectura para el rol lector y las archivadas) y sus enlaces.
 */
export function PageScreen({ ws, id }: { ws: string; id: string }) {
	const {
		workspace,
		notFound,
		error: workspaceError,
		refetch,
	} = useWorkspace(ws);
	const page = usePage(ws, id);
	const blocks = usePageBlocks(ws, id);
	const client = useQueryClient();
	const editor = useRef<EditorHandle | null>(null);
	const [blocksState, setBlocksState] = useState<SaveState>("saved");
	const [titleState, setTitleState] = useState<SaveState>("saved");
	const [moving, setMoving] = useState(false);

	useEffect(() => {
		if (page.data && !page.data.archived_at) rememberVisit(ws, id);
	}, [ws, id, page.data]);

	const onConflict = useCallback(() => {
		void client.invalidateQueries({ queryKey: pageKeys.detail(ws, id) });
	}, [client, ws, id]);

	if (notFound) return <WorkspaceMissing />;
	if (workspaceError) {
		return (
			<div className="p-4 sm:p-7">
				<ErrorNotice error={workspaceError} onRetry={() => refetch()} />
			</div>
		);
	}
	if (page.isError) {
		const missing = isApiError(page.error) && page.error.status === 404;
		return (
			<div className="flex flex-col gap-5 p-4 sm:p-7">
				{missing ? (
					<>
						<h1 className="display text-[56px] leading-[0.85] sm:text-[88px]">
							Página no encontrada
						</h1>
						<p className="max-w-[60ch] text-paper-2">
							{describeError(page.error, "pages.load").title} Puede que alguien
							la borrara para siempre.
						</p>
						<a
							href={routes.pages(ws)}
							className="w-fit font-semibold text-ink-amarillo underline"
						>
							Volver a las páginas
						</a>
					</>
				) : (
					<ErrorNotice
						error={page.error}
						scope="pages.load"
						onRetry={() => page.refetch()}
					/>
				)}
			</div>
		);
	}

	const data = page.data;
	const loading = !data || !workspace;
	const archived = Boolean(data?.archived_at);
	const writable = Boolean(workspace && canWrite(workspace.role) && !archived);
	const saveState = worstState(blocksState, titleState);

	return (
		<div className="grid gap-10 p-4 sm:p-7 xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-12">
			<article className="min-w-0 sm:pl-[60px]">
				<div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
					{data ? (
						<PagePath ws={ws} parentId={data.parent_id} current={data.title} />
					) : (
						<Skeleton className="h-4 w-48" />
					)}
					<div className="flex items-center gap-3">
						{writable ? <SaveIndicator state={saveState} /> : null}
						{data && workspace && canWrite(workspace.role) ? (
							<PageActions ws={ws} page={data} onMove={() => setMoving(true)} />
						) : null}
					</div>
				</div>

				{archived && data ? (
					<ArchivedBanner
						ws={ws}
						page={data}
						writable={Boolean(workspace && canWrite(workspace.role))}
					/>
				) : null}
				{!loading && workspace && !canWrite(workspace.role) ? (
					<p className="mt-4 w-fit border border-rule px-3 py-1.5 text-sm text-paper-3">
						Solo lectura: tu rol en este workspace es lector.
					</p>
				) : null}

				<header className="mt-6 flex flex-col gap-4">
					{data ? (
						<>
							<IconControl ws={ws} page={data} editable={writable} />
							<PageTitle
								ws={ws}
								page={data}
								editable={writable}
								onStatus={setTitleState}
								onEnter={() => editor.current?.focusFirst()}
							/>
							{data.attached_to ? (
								<p className="flex flex-wrap items-center gap-2 text-sm text-paper-2">
									<PaperclipIcon
										aria-hidden="true"
										className="size-4 text-paper-3"
									/>
									Página de
									<MentionChip
										ws={ws}
										target={{
											type: data.attached_to.type,
											id: data.attached_to.id,
										}}
									/>
								</p>
							) : null}
						</>
					) : (
						<>
							<Skeleton className="size-8" />
							<Skeleton className="h-[64px] w-full max-w-[520px] sm:h-[80px]" />
						</>
					)}
				</header>

				<div className="mt-8 max-w-[44rem]">
					{loading || blocks.isLoading ? (
						<EditorSkeleton />
					) : blocks.isError ? (
						<ErrorNotice
							error={blocks.error}
							scope="pages.load"
							onRetry={() => blocks.refetch()}
						/>
					) : blocks.data && writable ? (
						<Suspense fallback={<EditorSkeleton />}>
							<BlockEditor
								key={id}
								ws={ws}
								pageId={id}
								initial={blocks.data}
								onStatus={setBlocksState}
								handleRef={editor}
								onConflict={onConflict}
							/>
						</Suspense>
					) : blocks.data ? (
						<ReadOnlyBlocks ws={ws} blocks={blocks.data.blocks} />
					) : null}
				</div>
			</article>

			<div className="min-w-0 border-t border-rule pt-8 xl:border-t-0 xl:border-l xl:pt-0 xl:pl-8">
				{data ? (
					<LinksPanel ws={ws} pageId={id} blocks={blocks.data?.blocks ?? []} />
				) : null}
			</div>

			{data ? (
				<MovePageDialog
					ws={ws}
					page={data}
					open={moving}
					onOpenChange={setMoving}
				/>
			) : null}
		</div>
	);
}

function ArchivedBanner({
	ws,
	page,
	writable,
}: {
	ws: string;
	page: Page;
	writable: boolean;
}) {
	const restore = useRestorePage(ws);
	return (
		<div
			role="status"
			className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-2 border-ink-naranja px-4 py-3"
		>
			<ArchiveIcon
				aria-hidden="true"
				className="size-5 shrink-0 text-ink-naranja"
			/>
			<p className="min-w-0 flex-1 text-sm text-paper">
				<strong className="font-extrabold">Página archivada.</strong> Se puede
				leer, pero no editar, y no aparece en la búsqueda.
			</p>
			{writable ? (
				<Button
					size="sm"
					variant="outline"
					disabled={restore.isPending}
					onClick={() =>
						restore.mutate(page.id, {
							onSuccess: () => toast.success("Página restaurada."),
							onError: (error) =>
								toast.error(describeError(error, "pages.restore").title),
						})
					}
				>
					<ArchiveRestoreIcon aria-hidden="true" />
					Restaurar
				</Button>
			) : null}
		</div>
	);
}

function PageActions({
	ws,
	page,
	onMove,
}: {
	ws: string;
	page: Page;
	onMove: () => void;
}) {
	const create = useCreatePage(ws);
	const archive = useArchivePage(ws);
	const restore = useRestorePage(ws);
	const archived = Boolean(page.archived_at);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="outline"
					size="icon-sm"
					aria-label="Acciones de la página"
				>
					<EllipsisIcon aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-56">
				{!archived ? (
					<>
						<DropdownMenuItem
							onSelect={() =>
								create.mutate(
									{ parent_id: page.id },
									{
										onSuccess: (child) => void go(routes.page(ws, child.id)),
										onError: (error) =>
											toast.error(describeError(error, "pages.create").title),
									},
								)
							}
						>
							<FilePlusIcon aria-hidden="true" />
							Nueva subpágina
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={onMove}>
							<FolderInputIcon aria-hidden="true" />
							Mover a…
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							variant="destructive"
							onSelect={() =>
								archive.mutate(page.id, {
									onSuccess: () => {
										toast.success("Página archivada con sus subpáginas.", {
											action: {
												label: "Deshacer",
												onClick: () =>
													restore.mutate(page.id, {
														onSuccess: () => void go(routes.page(ws, page.id)),
														onError: (error) =>
															toast.error(
																describeError(error, "pages.restore").title,
															),
													}),
											},
										});
										void go(routes.pages(ws));
									},
									onError: (error) =>
										toast.error(describeError(error, "pages.archive").title),
								})
							}
						>
							<ArchiveIcon aria-hidden="true" />
							Archivar
						</DropdownMenuItem>
					</>
				) : (
					<DropdownMenuItem
						onSelect={() =>
							restore.mutate(page.id, {
								onSuccess: () => toast.success("Página restaurada."),
								onError: (error) =>
									toast.error(describeError(error, "pages.restore").title),
							})
						}
					>
						<ArchiveRestoreIcon aria-hidden="true" />
						Restaurar
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function IconControl({
	ws,
	page,
	editable,
}: {
	ws: string;
	page: Page;
	editable: boolean;
}) {
	const update = useUpdatePage(ws);
	const [open, setOpen] = useState(false);
	const icon = (
		<PageIcon
			icon={page.icon}
			className={cn("size-8 text-ink-amarillo", !page.icon && "text-paper-4")}
		/>
	);
	if (!editable)
		return page.icon ? <span className="text-[32px]">{icon}</span> : null;
	const choose = (value: string | null) =>
		update.mutate(
			{ id: page.id, changes: { icon: value } },
			{
				onSuccess: () => setOpen(false),
				onError: (error) =>
					toast.error(describeError(error, "pages.update").title),
			},
		);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					aria-label={page.icon ? "Cambiar el icono" : "Elegir un icono"}
					className="inline-flex size-11 items-center justify-center rounded-sm border border-transparent text-[28px] hover:border-field"
				>
					{icon}
				</button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-[264px] p-3">
				<p className="mb-2 text-sm font-semibold">Icono de la página</p>
				<div className="grid grid-cols-6 gap-1">
					{PAGE_ICONS.map((item) => (
						<button
							key={item.name}
							type="button"
							aria-label={item.label}
							aria-pressed={page.icon === item.name}
							onClick={() => choose(item.name)}
							className={cn(
								"inline-flex size-9 items-center justify-center rounded-sm text-paper-2 hover:bg-accent hover:text-paper",
								page.icon === item.name &&
									"bg-ink-amarillo text-ground hover:bg-ink-amarillo hover:text-ground",
							)}
						>
							<item.icon aria-hidden="true" className="size-[18px]" />
						</button>
					))}
				</div>
				{page.icon ? (
					<Button
						variant="ghost"
						size="sm"
						className="mt-2 w-full"
						onClick={() => choose(null)}
					>
						<XIcon aria-hidden="true" />
						Quitar el icono
					</Button>
				) : null}
			</PopoverContent>
		</Popover>
	);
}

export default island(PageScreen);

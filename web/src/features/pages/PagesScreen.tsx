import {
	ArchiveRestoreIcon,
	CornerLeftUpIcon,
	FilePlusIcon,
	LayoutTemplateIcon,
	SearchIcon,
	Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StateMark } from "@/components/ink/StateMark";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { WorkspaceMissing } from "@/components/states/WorkspaceMissing";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { canWrite, useWorkspace } from "@/hooks/use-workspaces";
import { describeError } from "@/lib/errors";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import {
	createPage,
	type Page,
	patchBlocks,
	useCreatePage,
	useDeletePagePermanently,
	useLocalPreference,
	useRecentPages,
	useRestorePage,
	useRootPages,
	useUpdatePage,
} from "./hooks";
import { PageIcon } from "./PageIcon";
import { PageTree, type TreeContext } from "./PageTree";
import {
	CLIENT_NOTES_OUTLINE,
	CLIENT_NOTES_TITLE,
	clientNotesOperations,
} from "./template";

type View = "active" | "archived";

function isAdmin(role: string | null | undefined) {
	return role === "admin" || role === "owner";
}

/**
 * Páginas: el árbol (desplegar, crear, renombrar, mover arrastrando o con
 * «Mover a…», archivar), las archivadas con restaurar y borrado definitivo
 * (solo admin) y las páginas abiertas hace poco.
 */
export function PagesScreen({ ws }: { ws: string }) {
	const {
		workspace,
		notFound,
		error: workspaceError,
		refetch,
	} = useWorkspace(ws);
	const [view, setView] = useState<View>("active");
	const roots = useRootPages(ws, false);
	const create = useCreatePage(ws);
	const writable = canWrite(workspace?.role);

	if (notFound) return <WorkspaceMissing />;
	if (workspaceError) {
		return (
			<div className="p-4 sm:p-7">
				<ErrorNotice error={workspaceError} onRetry={() => refetch()} />
			</div>
		);
	}

	const newPage = () =>
		create.mutate(
			{},
			{
				onSuccess: (page) => void go(routes.page(ws, page.id)),
				onError: (error) =>
					toast.error(describeError(error, "pages.create").title),
			},
		);

	const empty = roots.isSuccess && roots.data.length === 0;

	return (
		<div className="flex flex-col gap-8 p-4 sm:p-7">
			<div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
				<h1 className="display text-[72px] leading-[0.82] sm:text-[104px] xl:text-[132px]">
					Páginas
				</h1>
				<div className="flex flex-wrap items-center gap-2">
					<Button variant="outline" asChild>
						<a href={routes.search(ws)}>
							<SearchIcon aria-hidden="true" />
							Buscar
						</a>
					</Button>
					{writable ? (
						<Button onClick={newPage} disabled={create.isPending}>
							<FilePlusIcon aria-hidden="true" />
							{create.isPending ? "Creando…" : "Nueva página"}
						</Button>
					) : null}
				</div>
			</div>

			<div className="grid gap-10 xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-12">
				<section
					aria-labelledby="tree-title"
					className="flex min-w-0 flex-col gap-4"
				>
					<div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-3">
						<h2 id="tree-title" className="display text-[30px] leading-none">
							{view === "active" ? "Todas" : "Archivadas"}
						</h2>
						<fieldset className="flex border border-field" aria-label="Vista">
							{(["active", "archived"] as const).map((v) => (
								<button
									key={v}
									type="button"
									aria-pressed={view === v}
									onClick={() => setView(v)}
									className={cn(
										"h-8 px-3 text-[12px] font-extrabold tracking-[0.08em] uppercase",
										view === v
											? "bg-ink-amarillo text-ground"
											: "text-paper-2 hover:bg-accent",
									)}
								>
									{v === "active" ? "Activas" : "Archivadas"}
								</button>
							))}
						</fieldset>
					</div>

					{view === "active" ? (
						roots.isLoading || !workspace ? (
							<TreeSkeleton />
						) : roots.isError ? (
							<ErrorNotice
								error={roots.error}
								onRetry={() => roots.refetch()}
							/>
						) : empty ? (
							<FirstPage ws={ws} writable={writable} />
						) : (
							<ActiveTree
								ws={ws}
								pages={roots.data ?? []}
								writable={writable}
							/>
						)
					) : (
						<ArchivedList
							ws={ws}
							writable={writable}
							admin={isAdmin(workspace?.role)}
						/>
					)}
				</section>

				<RecentPages ws={ws} />
			</div>
		</div>
	);
}

function TreeSkeleton() {
	return (
		<div
			className="flex flex-col gap-3"
			role="status"
			aria-label="Cargando páginas"
		>
			{[72, 56, 64, 48].map((w) => (
				<Skeleton key={w} className="h-6" style={{ width: `${w}%` }} />
			))}
		</div>
	);
}

function ActiveTree({
	ws,
	pages,
	writable,
}: {
	ws: string;
	pages: Page[];
	writable: boolean;
}) {
	const [expanded, setExpanded] = useLocalPreference<string[]>(
		`sb:pages:expanded:${ws}`,
		[],
	);
	const [dragging, setDragging] = useState<string | null>(null);
	const [overRoot, setOverRoot] = useState(false);
	const update = useUpdatePage(ws);

	const ctx: TreeContext = {
		ws,
		writable,
		expanded,
		dragging,
		setDragging,
		toggle: (id, open) => {
			const isOpen = expanded.includes(id);
			const next = open ?? !isOpen;
			if (next === isOpen) return;
			setExpanded(next ? [...expanded, id] : expanded.filter((x) => x !== id));
		},
		movePage: (id, parentId) =>
			update.mutate(
				{ id, changes: { parent_id: parentId } },
				{
					onSuccess: () => toast.success("Página movida."),
					onError: (error) =>
						toast.error(describeError(error, "pages.move").title),
				},
			),
	};

	return (
		<div className="flex flex-col">
			{dragging ? (
				// biome-ignore lint/a11y/noStaticElementInteractions: destino de arrastre; «Mover a…» es la alternativa de teclado
				<div
					onDragOver={(event) => {
						event.preventDefault();
						setOverRoot(true);
					}}
					onDragLeave={() => setOverRoot(false)}
					onDrop={(event) => {
						event.preventDefault();
						setOverRoot(false);
						const id = dragging;
						setDragging(null);
						const page = pages.find((p) => p.id === id);
						if (!page) ctx.movePage(id, null);
					}}
					className={cn(
						"mb-2 flex items-center gap-2 border-2 border-dashed border-field px-3 py-2.5 text-sm text-paper-3",
						overRoot && "border-ink-amarillo text-paper",
					)}
				>
					<CornerLeftUpIcon aria-hidden="true" className="size-4" />
					Suelta aquí para llevarla al primer nivel
				</div>
			) : null}
			<PageTree pages={pages} ctx={ctx} />
		</div>
	);
}

function FirstPage({ ws, writable }: { ws: string; writable: boolean }) {
	const [busy, setBusy] = useState<"blank" | "template" | null>(null);
	const create = async (template: boolean) => {
		setBusy(template ? "template" : "blank");
		try {
			const page = await createPage(
				ws,
				template ? { title: CLIENT_NOTES_TITLE, icon: "briefcase" } : {},
			);
			if (template) await patchBlocks(ws, page.id, clientNotesOperations());
			await go(routes.page(ws, page.id));
		} catch (error) {
			toast.error(describeError(error, "pages.create").title);
			setBusy(null);
		}
	};

	if (!writable) {
		return (
			<p className="max-w-[60ch] text-paper-2">
				Todavía no hay páginas en este workspace. Cuando alguien con rol de
				editor cree una, aparecerá aquí.
			</p>
		);
	}

	return (
		<section
			aria-labelledby="first-page-title"
			className="flex flex-col gap-6 border border-ink-amarillo p-5 sm:p-7"
		>
			<h3
				id="first-page-title"
				className="display text-[44px] leading-[0.9] sm:text-[56px]"
			>
				Tu primera página
			</h3>
			<p className="max-w-[62ch] text-[15px] text-paper-2">
				Notas de cliente, actas de reunión, briefs: cada página tiene bloques
				(texto, listas, checklist, código…), subpáginas y menciones con «@» a
				tus proyectos, tareas y transacciones, que luego te enlazan de vuelta.
			</p>
			<div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
				<div className="flex flex-col gap-3 border border-rule p-4">
					<p className="flex flex-wrap items-center gap-2 text-[17px] font-extrabold">
						<LayoutTemplateIcon
							aria-hidden="true"
							className="size-5 text-ink-amarillo"
						/>
						{CLIENT_NOTES_TITLE}
						<span className="bg-ink-cian px-1.5 py-0.5 text-[10px] font-extrabold tracking-[0.08em] text-ground uppercase">
							Plantilla
						</span>
					</p>
					<ul
						className="flex flex-col gap-1.5 text-sm text-paper-2"
						aria-label="Contenido de la plantilla"
					>
						{CLIENT_NOTES_OUTLINE.map((line) => (
							<li key={line.text} className="flex items-center gap-2">
								{line.kind === "h" ? (
									<span className="display text-[17px] leading-none text-paper">
										{line.text}
									</span>
								) : line.kind === "check" ? (
									<>
										<StateMark state="pending" />
										{line.text}
									</>
								) : (
									<span className="pl-[22px]">{line.text}</span>
								)}
							</li>
						))}
					</ul>
					<Button
						className="mt-auto w-fit"
						onClick={() => void create(true)}
						disabled={busy !== null}
					>
						{busy === "template" ? "Creando…" : "Usar la plantilla"}
					</Button>
				</div>
				<div className="flex flex-col gap-3 border border-rule p-4">
					<p className="flex items-center gap-2 text-[17px] font-extrabold">
						<FilePlusIcon aria-hidden="true" className="size-5 text-paper-3" />
						Página en blanco
					</p>
					<p className="text-sm text-paper-2">
						Empieza a escribir. Usa «#» y un espacio para un encabezado, «-»
						para una lista, «[]» para un checklist o «/» para elegir el tipo de
						bloque.
					</p>
					<Button
						variant="outline"
						className="mt-auto w-fit"
						onClick={() => void create(false)}
						disabled={busy !== null}
					>
						{busy === "blank" ? "Creando…" : "Crear página en blanco"}
					</Button>
				</div>
			</div>
		</section>
	);
}

function formatDate(value: string | null | undefined): string {
	if (!value) return "";
	return new Intl.DateTimeFormat("es", {
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(new Date(value));
}

function ArchivedList({
	ws,
	writable,
	admin,
}: {
	ws: string;
	writable: boolean;
	admin: boolean;
}) {
	const archived = useRootPages(ws, true);
	const restore = useRestorePage(ws);
	const remove = useDeletePagePermanently(ws);
	const [confirm, setConfirm] = useState<Page | null>(null);

	if (archived.isLoading) return <TreeSkeleton />;
	if (archived.isError)
		return (
			<ErrorNotice error={archived.error} onRetry={() => archived.refetch()} />
		);
	const pages = archived.data ?? [];
	if (pages.length === 0) {
		return (
			<p className="max-w-[60ch] text-paper-3">
				No hay páginas archivadas. Al archivar una página se van con ella sus
				subpáginas, y aquí puedes restaurarlas.
			</p>
		);
	}

	return (
		<>
			<ul className="flex flex-col">
				{pages.map((page) => {
					const title = page.title || "Sin título";
					return (
						<li
							key={page.id}
							className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule-soft py-2"
						>
							<PageIcon icon={page.icon} className="text-paper-3" />
							<a
								href={routes.page(ws, page.id)}
								className="min-w-0 flex-1 truncate text-[15px] font-semibold text-paper-2 hover:underline"
							>
								{title}
							</a>
							<span className="tabular text-xs text-paper-4">
								Archivada el {formatDate(page.archived_at)}
							</span>
							{writable ? (
								<Button
									size="sm"
									variant="outline"
									disabled={restore.isPending}
									onClick={() =>
										restore.mutate(page.id, {
											onSuccess: () => toast.success(`«${title}» restaurada.`),
											onError: (error) =>
												toast.error(
													describeError(error, "pages.restore").title,
												),
										})
									}
								>
									<ArchiveRestoreIcon aria-hidden="true" />
									Restaurar
								</Button>
							) : null}
							{admin ? (
								<Button
									size="sm"
									variant="ghost"
									className="text-ink-fucsia hover:text-ink-fucsia"
									onClick={() => setConfirm(page)}
								>
									<Trash2Icon aria-hidden="true" />
									Borrar
								</Button>
							) : null}
						</li>
					);
				})}
			</ul>
			<Dialog
				open={confirm !== null}
				onOpenChange={(open) => !open && setConfirm(null)}
			>
				<DialogContent className="sm:max-w-md">
					<DialogTitle className="display text-[30px] leading-none font-normal">
						¿Borrar para siempre?
					</DialogTitle>
					<DialogDescription className="text-paper-2">
						«{confirm?.title || "Sin título"}», sus subpáginas, sus bloques y
						sus enlaces se borran definitivamente. No se puede deshacer.
					</DialogDescription>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setConfirm(null)}>
							Cancelar
						</Button>
						<Button
							variant="destructive"
							disabled={remove.isPending}
							onClick={() => {
								if (!confirm) return;
								remove.mutate(confirm.id, {
									onSuccess: () => {
										toast.success("Página borrada definitivamente.");
										setConfirm(null);
									},
									onError: (error) =>
										toast.error(describeError(error, "pages.delete").title),
								});
							}}
						>
							{remove.isPending ? "Borrando…" : "Borrar para siempre"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}

function RecentPages({ ws }: { ws: string }) {
	const recent = useRecentPages(ws);
	return (
		<aside
			aria-labelledby="recent-title"
			className="flex flex-col gap-3 xl:border-l xl:border-rule xl:pl-8"
		>
			<h2
				id="recent-title"
				className="display border-b border-rule pb-3 text-[30px] leading-none"
			>
				Recientes
			</h2>
			{recent.isLoading ? (
				<div
					className="flex flex-col gap-2"
					role="status"
					aria-label="Cargando recientes"
				>
					<Skeleton className="h-5 w-3/4" />
					<Skeleton className="h-5 w-2/3" />
				</div>
			) : recent.pages.length === 0 ? (
				<p className="text-sm text-paper-3">
					Las páginas que abras aparecerán aquí para volver a ellas en un clic.
				</p>
			) : (
				<ol className="flex flex-col">
					{recent.pages.map((page) => (
						<li
							key={page.id}
							className="border-b border-rule-soft last:border-b-0"
						>
							<a
								href={routes.page(ws, page.id)}
								className="flex items-center gap-2 py-2.5 text-[15px] font-semibold text-paper hover:text-ink-amarillo"
							>
								<PageIcon icon={page.icon} className="text-paper-3" />
								<span className="truncate">{page.title || "Sin título"}</span>
							</a>
						</li>
					))}
				</ol>
			)}
		</aside>
	);
}

export default island(PagesScreen);

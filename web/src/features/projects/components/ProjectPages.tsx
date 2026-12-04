import { FilePlusIcon, FileTextIcon } from "lucide-react";
import { toast } from "sonner";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Project } from "@/hooks/use-projects";
import { describeError } from "@/lib/errors";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import {
	useAttachedPages,
	useCreateAttachedPage,
	useProjectBacklinks,
} from "../hooks";

const SOURCE_LABEL: Record<string, string> = {
	page: "Página",
	project: "Proyecto",
	task: "Tarea",
	finance_transaction: "Transacción",
	finance_account: "Cuenta",
};

/** Ruta de la entidad de origen de un backlink, si la app tiene una. */
function sourceHref(ws: string, type: string, id: string): string | null {
	if (type === "page") return routes.page(ws, id);
	if (type === "project") return routes.project(ws, id);
	return null;
}

/**
 * Páginas del proyecto: las adjuntas (`attached_to`) y todo lo que lo
 * menciona o enlaza (backlinks). Crear una página adjunta la abre en el
 * editor de Páginas.
 */
export function ProjectPages({
	ws,
	project,
	writable,
}: {
	ws: string;
	project: Project;
	writable: boolean;
}) {
	const attached = useAttachedPages(ws, project.id);
	const backlinks = useProjectBacklinks(ws, project.id);
	const create = useCreateAttachedPage(ws, project.id);

	const newPage = () =>
		create.mutate(`Notas de ${project.name}`.slice(0, 200), {
			onSuccess: (page) => void go(routes.page(ws, page.id)),
			onError: (e) => toast.error(describeError(e, "projects.pages").title),
		});

	const fmt = (instant: string) =>
		new Intl.DateTimeFormat("es-ES", {
			day: "numeric",
			month: "short",
			year: "numeric",
		}).format(new Date(instant));

	return (
		<div className="grid gap-8 xl:grid-cols-2">
			<section aria-labelledby="attached-title" className="flex flex-col gap-3">
				<div className="flex flex-wrap items-end justify-between gap-3">
					<h2 id="attached-title" className="display text-[40px] leading-none">
						Páginas del proyecto
					</h2>
					{writable ? (
						<Button
							variant="outline"
							onClick={newPage}
							disabled={create.isPending}
						>
							<FilePlusIcon aria-hidden="true" />
							{create.isPending ? "Creando…" : "Nueva página"}
						</Button>
					) : null}
				</div>
				{attached.error ? (
					<ErrorNotice
						error={attached.error}
						onRetry={() => attached.refetch()}
					/>
				) : attached.isLoading ? (
					<Skeleton className="h-24 w-full" />
				) : (attached.data ?? []).length === 0 ? (
					<p className="border border-rule p-5 text-paper-3">
						Ninguna página adjunta.{" "}
						{writable
							? "Crea una para el brief, las actas o las notas del cliente: quedará colgada de este proyecto."
							: ""}
					</p>
				) : (
					<ul className="flex flex-col">
						{(attached.data ?? []).map((page) => (
							<li
								key={page.id}
								className="flex items-center gap-3 border-b border-rule-soft py-2.5"
							>
								<FileTextIcon
									aria-hidden="true"
									className="size-4 shrink-0 text-paper-3"
								/>
								<a
									href={routes.page(ws, page.id)}
									className="min-w-0 flex-1 truncate font-semibold hover:underline"
								>
									{page.title || "Sin título"}
								</a>
								<span className="text-[12px] whitespace-nowrap text-paper-4">
									Editada {fmt(page.updated_at)}
								</span>
							</li>
						))}
					</ul>
				)}
			</section>

			<section
				aria-labelledby="backlinks-title"
				className="flex flex-col gap-3"
			>
				<h2 id="backlinks-title" className="display text-[40px] leading-none">
					Lo mencionan
				</h2>
				{backlinks.error ? (
					<ErrorNotice
						error={backlinks.error}
						onRetry={() => backlinks.refetch()}
					/>
				) : backlinks.isLoading ? (
					<Skeleton className="h-24 w-full" />
				) : (backlinks.data ?? []).length === 0 ? (
					<p className="border border-rule p-5 text-paper-3">
						Nada menciona este proyecto todavía. En una página, escribe @ y su
						nombre para enlazarlo: aparecerá aquí.
					</p>
				) : (
					<ul className="flex flex-col">
						{(backlinks.data ?? []).map((link) => {
							const href = sourceHref(ws, link.source.type, link.source.id);
							return (
								<li
									key={link.link_id}
									className="flex items-center gap-3 border-b border-rule-soft py-2.5"
								>
									<span className="label-caps w-24 shrink-0">
										{SOURCE_LABEL[link.source.type] ?? link.source.type}
									</span>
									{href ? (
										<a
											href={href}
											className="min-w-0 flex-1 truncate font-semibold hover:underline"
										>
											{link.source_title || "Sin título"}
										</a>
									) : (
										<span className="min-w-0 flex-1 truncate font-semibold">
											{link.source_title || "Sin título"}
										</span>
									)}
									<span className="text-[12px] whitespace-nowrap text-paper-4">
										{link.origin === "mention" ? "Mención" : "Enlace"}
									</span>
								</li>
							);
						})}
					</ul>
				)}
			</section>
		</div>
	);
}

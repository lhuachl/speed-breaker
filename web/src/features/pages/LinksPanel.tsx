import { CornerDownRightIcon } from "lucide-react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { useBacklinks } from "./hooks";
import { MentionChip } from "./MentionChip";
import {
	isMentionType,
	MENTION_LABELS,
	type MentionTarget,
	mentionHref,
	parseMention,
} from "./mentions";
import type { BlockView } from "./model";

/** Menciones de una página (sin repetir), en orden de aparición. */
export function outgoingMentions(blocks: BlockView[]): MentionTarget[] {
	const seen = new Set<string>();
	const out: MentionTarget[] = [];
	const walk = (nodes: BlockView[]) => {
		for (const node of nodes) {
			if (node.type === "mention") {
				const target = parseMention(node.content);
				const key = target ? `${target.type}:${target.id}` : "";
				if (target && !seen.has(key)) {
					seen.add(key);
					out.push(target);
				}
			}
			walk(node.children ?? []);
		}
	};
	walk(blocks);
	return out;
}

/**
 * Enlaces de la página: quién la menciona (backlinks de la API) y a qué
 * menciona ella (sus bloques de mención ya guardados).
 */
export function LinksPanel({
	ws,
	pageId,
	blocks,
}: {
	ws: string;
	pageId: string;
	blocks: BlockView[];
}) {
	const backlinks = useBacklinks(ws, pageId);
	const outgoing = outgoingMentions(blocks);

	return (
		<aside aria-label="Enlaces de la página" className="flex flex-col gap-8">
			<section
				aria-labelledby="backlinks-title"
				className="flex flex-col gap-3"
			>
				<h2
					id="backlinks-title"
					className="display border-b border-rule pb-2 text-[26px] leading-none"
				>
					La mencionan
				</h2>
				{backlinks.isLoading ? (
					<div
						className="flex flex-col gap-2"
						role="status"
						aria-label="Cargando menciones"
					>
						<Skeleton className="h-5 w-3/4" />
						<Skeleton className="h-5 w-1/2" />
					</div>
				) : backlinks.isError ? (
					<ErrorNotice
						error={backlinks.error}
						onRetry={() => backlinks.refetch()}
					/>
				) : (backlinks.data ?? []).length === 0 ? (
					<p className="text-sm text-paper-3">
						Nadie la menciona todavía. Escribe «@» en otra página y elígela para
						enlazarla aquí.
					</p>
				) : (
					<ul className="flex flex-col">
						{(backlinks.data ?? []).map((link) => {
							const href = mentionHref(ws, link.source);
							const type = isMentionType(link.source.type)
								? MENTION_LABELS[link.source.type]
								: "Enlace";
							return (
								<li
									key={link.link_id}
									className="flex items-start gap-2 border-b border-rule-soft py-2 last:border-b-0"
								>
									<CornerDownRightIcon
										aria-hidden="true"
										className="mt-0.5 size-4 shrink-0 text-ink-amarillo"
									/>
									<span className="flex min-w-0 flex-col">
										{href ? (
											<a
												href={href}
												className="truncate font-semibold text-paper hover:underline"
											>
												{link.source_title || "Sin título"}
											</a>
										) : (
											<span className="truncate font-semibold text-paper">
												{link.source_title || "Sin título"}
											</span>
										)}
										<span className="text-xs text-paper-4">
											{type}
											{link.origin === "manual"
												? " · enlace manual"
												: " · mención"}
										</span>
									</span>
								</li>
							);
						})}
					</ul>
				)}
			</section>

			<section aria-labelledby="outgoing-title" className="flex flex-col gap-3">
				<h2
					id="outgoing-title"
					className="display border-b border-rule pb-2 text-[26px] leading-none"
				>
					Menciona
				</h2>
				{outgoing.length === 0 ? (
					<p className="text-sm text-paper-3">
						Sin menciones. Escribe «@» en un bloque para enlazar un proyecto,
						una tarea, una cuenta o una transacción.
					</p>
				) : (
					<ul className="flex flex-wrap gap-2">
						{outgoing.map((target) => (
							<li key={`${target.type}:${target.id}`} className="max-w-full">
								<MentionChip ws={ws} target={target} />
							</li>
						))}
					</ul>
				)}
			</section>
		</aside>
	);
}

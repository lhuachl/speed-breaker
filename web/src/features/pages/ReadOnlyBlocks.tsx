import { QuoteIcon } from "lucide-react";
import type { ReactNode } from "react";
import { StateMark } from "@/components/ink/StateMark";
import { MentionChip } from "./MentionChip";
import { parseMention } from "./mentions";
import type { BlockView } from "./model";
import { normalizeContent } from "./model";

/**
 * Lectura de una página (rol lector o página archivada): HTML semántico,
 * listas agrupadas en `<ul>`/`<ol>` y menciones como chips enlazados.
 */
export function ReadOnlyBlocks({
	ws,
	blocks,
}: {
	ws: string;
	blocks: BlockView[];
}) {
	if (blocks.length === 0) {
		return <p className="text-[17px] text-paper-3">Esta página está vacía.</p>;
	}
	return <div className="flex flex-col">{renderSiblings(ws, blocks)}</div>;
}

function textOf(block: BlockView): string {
	const content = normalizeContent(block.type, block.content) as {
		text?: string;
	};
	return content.text ?? "";
}

function renderSiblings(ws: string, blocks: BlockView[]): ReactNode[] {
	const out: ReactNode[] = [];
	let i = 0;
	while (i < blocks.length) {
		const block = blocks[i];
		if (!block) break;
		const listType = block.type;
		if (
			listType === "bulleted_list" ||
			listType === "numbered_list" ||
			listType === "checklist"
		) {
			const items: BlockView[] = [];
			while (blocks[i]?.type === listType) {
				items.push(blocks[i] as BlockView);
				i++;
			}
			const children = items.map((item) => (
				<li
					key={item.id}
					className={
						listType === "checklist"
							? "flex flex-col"
							: "pl-1 text-[17px] leading-[1.7] marker:font-extrabold marker:text-ink-amarillo"
					}
				>
					{listType === "checklist" ? (
						<ChecklistItem block={item} />
					) : (
						<span className="whitespace-pre-wrap">{textOf(item)}</span>
					)}
					{item.children.length > 0 ? (
						<div className="pl-6">{renderSiblings(ws, item.children)}</div>
					) : null}
				</li>
			));
			out.push(
				listType === "numbered_list" ? (
					<ol key={items[0]?.id} className="my-1 list-decimal pl-7">
						{children}
					</ol>
				) : listType === "bulleted_list" ? (
					<ul key={items[0]?.id} className="my-1 list-[square] pl-7">
						{children}
					</ul>
				) : (
					<ul key={items[0]?.id} className="my-1 flex flex-col">
						{children}
					</ul>
				),
			);
			continue;
		}
		out.push(
			<div key={block.id}>
				<SingleBlock ws={ws} block={block} />
				{block.children.length > 0 ? (
					<div className="pl-7">{renderSiblings(ws, block.children)}</div>
				) : null}
			</div>,
		);
		i++;
	}
	return out;
}

function ChecklistItem({ block }: { block: BlockView }) {
	const checked = (block.content as { checked?: unknown }).checked === true;
	return (
		<span className="flex items-start gap-3 text-[17px] leading-[1.7]">
			<StateMark
				state={checked ? "done" : "pending"}
				label={checked ? "Hecho" : "Pendiente"}
				className="mt-[7px]"
			/>
			<span
				className={
					checked
						? "whitespace-pre-wrap text-paper-3 line-through decoration-paper-4"
						: "whitespace-pre-wrap"
				}
			>
				{textOf(block)}
			</span>
		</span>
	);
}

function SingleBlock({ ws, block }: { ws: string; block: BlockView }) {
	const text = textOf(block);
	switch (block.type) {
		case "heading_1":
			return (
				<h2 className="display mt-8 mb-1 text-[38px] leading-none sm:text-[44px]">
					{text}
				</h2>
			);
		case "heading_2":
			return (
				<h3 className="display mt-6 text-[28px] leading-[1.05] sm:text-[32px]">
					{text}
				</h3>
			);
		case "heading_3":
			return (
				<h4 className="mt-4 text-[20px] leading-[1.35] font-extrabold">
					{text}
				</h4>
			);
		case "quote":
			return (
				<blockquote className="my-2 flex gap-3 text-[19px] leading-[1.6] text-paper-2">
					<QuoteIcon
						aria-hidden="true"
						className="mt-1 size-5 shrink-0 fill-ink-fucsia text-ink-fucsia"
					/>
					<p className="whitespace-pre-wrap">{text}</p>
				</blockquote>
			);
		case "code":
			return (
				<pre className="my-2 overflow-x-auto rounded-sm border border-rule bg-well px-3 py-2.5 font-mono text-[14px] leading-[1.6]">
					<code>{text}</code>
				</pre>
			);
		case "divider":
			return <hr className="my-5 border-0 border-t border-field" />;
		case "mention": {
			const target = parseMention(block.content);
			return target ? (
				<p className="my-1">
					<MentionChip ws={ws} target={target} />
				</p>
			) : null;
		}
		default:
			return (
				<p className="min-h-[1.7em] text-[17px] leading-[1.7] whitespace-pre-wrap text-paper">
					{text}
				</p>
			);
	}
}

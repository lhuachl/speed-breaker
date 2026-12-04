import { useQueryClient } from "@tanstack/react-query";
import {
	ArrowDownIcon,
	ArrowUpIcon,
	CopyIcon,
	GripVerticalIcon,
	IndentDecreaseIcon,
	IndentIncreaseIcon,
	PlusIcon,
	QuoteIcon,
	Trash2Icon,
} from "lucide-react";
import {
	type ClipboardEvent,
	type DragEvent,
	type KeyboardEvent,
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { StateMarkToggle } from "@/components/ink/StateMark";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { BLOCK_INFO, BLOCK_TYPES, placeholderFor } from "./blockTypes";
import { ConflictNotice } from "./ConflictNotice";
import { caretLine } from "./caret";
import { type MentionOption, useMentionOptions } from "./hooks";
import { InlineMenu, type MenuItem } from "./InlineMenu";
import { pageKeys } from "./keys";
import { chipInk, MentionChip } from "./MentionChip";
import {
	MENTION_LABELS,
	type MentionType,
	matchesQuery,
	parseMention,
} from "./mentions";
import {
	append,
	type BlockTree,
	type BlockType,
	childrenOf,
	continuesOnEnter,
	type Doc,
	type FlatBlock,
	flatten,
	hasText,
	indent,
	insertNear,
	type LocalBlock,
	makeBlock,
	moveBlock,
	neighbours,
	outdent,
	removeBlock,
	setText,
	shift,
	textOf,
	updateBlock,
} from "./model";
import {
	findTrigger,
	markdownShortcut,
	removeTrigger,
	type Trigger,
} from "./shortcuts";
import { type FocusTarget, type SaveState, useBlockSync } from "./useBlockSync";

export interface EditorHandle {
	/** Lleva el foco al primer bloque (lo crea si la página está vacía). */
	focusFirst: () => void;
}

interface MenuState extends Trigger {
	blockId: string;
	active: number;
}

interface DragState {
	id: string;
	overId: string | null;
	where: "before" | "after";
}

const INDENT_PX = 28;
const isMac = () =>
	typeof navigator !== "undefined" &&
	/Mac|iPhone|iPad/.test(navigator.userAgent);

/**
 * Editor de bloques: un campo de texto por bloque, mapeado 1:1 con los
 * bloques de la API. Teclado primero (Intro, Retroceso, Tab, flechas, `/`,
 * `@`, atajos de Markdown), arrastre con alternativa de teclado y guardado
 * por lotes con versión optimista (ver `useBlockSync`).
 */
export default function BlockEditor({
	ws,
	pageId,
	initial,
	onStatus,
	handleRef,
	onConflict,
}: {
	ws: string;
	pageId: string;
	initial: BlockTree;
	onStatus: (status: SaveState) => void;
	handleRef?: RefObject<EditorHandle | null>;
	onConflict?: () => void;
}) {
	const sync = useBlockSync({
		ws,
		pageId,
		initial,
		enabled: true,
		...(onConflict ? { onConflict } : {}),
	});
	const { doc, commit } = sync;
	const client = useQueryClient();
	const flat = useMemo(() => flatten(doc), [doc]);
	const container = useRef<HTMLDivElement>(null);
	const focusRequest = useRef<FocusTarget | null>(null);
	const [focusTick, setFocusTick] = useState(0);
	const [menu, setMenu] = useState<MenuState | null>(null);
	const [drag, setDrag] = useState<DragState | null>(null);
	const menuId = useId();
	const helpId = useId();

	useEffect(() => onStatus(sync.status), [sync.status, onStatus]);

	// ---------------------------------------------------------------- foco

	const focus = useCallback((target: FocusTarget | null) => {
		if (!target) return;
		focusRequest.current = target;
		setFocusTick((t) => t + 1);
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: se aplica tras cada render pedido (doc o focusTick)
	useLayoutEffect(() => {
		const request = focusRequest.current;
		if (!request) return;
		const node = container.current?.querySelector<HTMLElement>(
			`[data-block-id="${request.id}"]`,
		);
		if (!node) return;
		focusRequest.current = null;
		node.focus({ preventScroll: false });
		if (node instanceof HTMLTextAreaElement) {
			const length = node.value.length;
			const at =
				request.caret === "end"
					? length
					: request.caret === "start"
						? 0
						: Math.min(request.caret, length);
			node.setSelectionRange(at, at);
		}
	}, [doc, focusTick]);

	useImperativeHandle(
		handleRef,
		() => ({
			focusFirst: () => {
				const first = flatten(sync.current())[0]?.block;
				if (first) {
					focus({ id: first.id, caret: "start" });
					return;
				}
				const block = makeBlock("paragraph");
				commit((d) => append(d, block));
				focus({ id: block.id, caret: "start" });
			},
		}),
		[commit, focus, sync],
	);

	// ------------------------------------------------------------- menús

	const mentionQuery = menu?.kind === "mention" ? menu.query : "";
	const mentionOptions = useMentionOptions(
		ws,
		mentionQuery,
		menu?.kind === "mention",
	);

	const menuItems: MenuItem[] = useMemo(() => {
		if (!menu) return [];
		if (menu.kind === "slash") {
			return BLOCK_TYPES.filter(
				(info) =>
					matchesQuery(info.label, menu.query) ||
					info.keywords.some((k) => matchesQuery(k, menu.query)),
			).map((info) => ({
				key: info.type,
				label: info.label,
				icon: info.icon,
				group: "Tipos de bloque",
				...(info.shortcut ? { hint: info.shortcut } : {}),
			}));
		}
		return mentionOptions.groups.flatMap((group) =>
			group.options.map((option) => ({
				key: `${option.type}:${option.id}`,
				label: option.label,
				group: group.heading,
				ink: chipInk(option.type, option.type === "project" ? option : null),
				...(option.detail ? { detail: option.detail } : {}),
			})),
		);
	}, [menu, mentionOptions.groups]);

	const optionByKey = useMemo(() => {
		const map = new Map<string, MentionOption>();
		for (const group of mentionOptions.groups)
			for (const option of group.options)
				map.set(`${option.type}:${option.id}`, option);
		return map;
	}, [mentionOptions.groups]);

	const updateMenu = (blockId: string, text: string, caret: number) => {
		const block = sync.current().blocks[blockId];
		const trigger =
			block && block.type !== "code" ? findTrigger(text, caret) : null;
		if (!trigger) {
			setMenu(null);
			return;
		}
		setMenu((previous) => ({
			...trigger,
			blockId,
			active:
				previous &&
				previous.blockId === blockId &&
				previous.kind === trigger.kind &&
				previous.query === trigger.query
					? previous.active
					: 0,
		}));
	};

	const pickSlash = (state: MenuState, type: BlockType) => {
		const block = sync.current().blocks[state.blockId];
		if (!block) return;
		const { text, caret } = removeTrigger(textOf(block), state);
		setMenu(null);
		if (type === "mention") {
			// Cambia «/men» por «@»: se abre el menú de menciones con su consulta.
			const withAt = `${text.slice(0, caret)}@${text.slice(caret)}`;
			commit((d) => setText(d, block.id, withAt), {
				focus: { id: block.id, caret: state.end },
			});
			focus({ id: block.id, caret: caret + 1 });
			setMenu({
				kind: "mention",
				query: "",
				start: caret,
				end: caret + 1,
				blockId: block.id,
				active: 0,
			});
			return;
		}
		const undoFocus = { id: block.id, caret: state.end };
		if (text.trim() === "") {
			if (type === "divider") {
				const paragraph = makeBlock("paragraph");
				commit(
					(d) =>
						insertNear(
							updateBlock(d, block.id, { type: "divider" }),
							block.id,
							paragraph,
						),
					{ focus: undoFocus },
				);
				focus({ id: paragraph.id, caret: "start" });
				return;
			}
			commit((d) => updateBlock(d, block.id, { type, content: { text: "" } }), {
				focus: undoFocus,
			});
			focus({ id: block.id, caret: "start" });
			return;
		}
		const created = makeBlock(type);
		commit((d) => insertNear(setText(d, block.id, text), block.id, created), {
			focus: undoFocus,
		});
		focus({ id: created.id, caret: "start" });
	};

	const pickMention = (state: MenuState, option: MentionOption) => {
		const block = sync.current().blocks[state.blockId];
		if (!block) return;
		setMenu(null);
		client.setQueryData(pageKeys.mention(ws, option.type, option.id), {
			title: option.label,
			missing: false,
			archived: false,
			projectId:
				option.projectId ?? (option.type === "project" ? option.id : null),
			color: option.color ?? null,
		});
		const { text, caret } = removeTrigger(textOf(block), state);
		const content = { target_type: option.type, target_id: option.id };
		const undoFocus = { id: block.id, caret: state.end };
		if (text.trim() === "" && block.type === "paragraph") {
			const paragraph = makeBlock("paragraph");
			commit(
				(d) =>
					insertNear(
						updateBlock(d, block.id, { type: "mention", content }),
						block.id,
						paragraph,
					),
				{ focus: undoFocus },
			);
			focus({ id: paragraph.id, caret: "start" });
			return;
		}
		const mention = makeBlock("mention", content);
		commit((d) => insertNear(setText(d, block.id, text), block.id, mention), {
			focus: undoFocus,
		});
		focus({ id: block.id, caret });
	};

	const pick = (item: MenuItem) => {
		if (!menu) return;
		if (menu.kind === "slash") pickSlash(menu, item.key as BlockType);
		else {
			const option = optionByKey.get(item.key);
			if (option) pickMention(menu, option);
		}
	};

	// ------------------------------------------------------------- edición

	const changeText = (block: LocalBlock, value: string, caret: number) => {
		const undoFocus = { id: block.id, caret };
		if (block.type === "paragraph") {
			const shortcut = markdownShortcut(value);
			if (shortcut && !markdownShortcut(textOf(block))) {
				setMenu(null);
				if (shortcut.type === "divider") {
					const paragraph = makeBlock("paragraph");
					commit(
						(d) =>
							insertNear(
								updateBlock(d, block.id, { type: "divider" }),
								block.id,
								paragraph,
							),
						{ focus: undoFocus },
					);
					focus({ id: paragraph.id, caret: "start" });
					return;
				}
				commit(
					(d) =>
						updateBlock(d, block.id, {
							type: shortcut.type,
							content: {
								text: shortcut.text,
								...(shortcut.checked !== undefined
									? { checked: shortcut.checked }
									: {}),
							},
						}),
					{ focus: undoFocus },
				);
				focus({
					id: block.id,
					caret: Math.max(0, caret - (value.length - shortcut.text.length)),
				});
				return;
			}
		}
		commit((d) => setText(d, block.id, value), {
			coalesce: `text:${block.id}`,
			focus: undoFocus,
		});
		updateMenu(block.id, value, caret);
	};

	const remove = (id: string, then: FocusTarget | null) => {
		commit((d) => removeBlock(d, id), { focus: { id, caret: "start" } });
		focus(then);
	};

	const historyKey = (event: KeyboardEvent<HTMLElement>): boolean => {
		const mod = isMac() ? event.metaKey : event.ctrlKey;
		if (!mod) return false;
		const key = event.key.toLowerCase();
		if (key === "z" && !event.shiftKey) {
			event.preventDefault();
			focus(sync.undo());
			return true;
		}
		if ((key === "z" && event.shiftKey) || key === "y") {
			event.preventDefault();
			focus(sync.redo());
			return true;
		}
		return false;
	};

	const moveKeys = (event: KeyboardEvent<HTMLElement>, id: string): boolean => {
		if (
			event.altKey &&
			event.shiftKey &&
			(event.key === "ArrowUp" || event.key === "ArrowDown")
		) {
			event.preventDefault();
			commit((d) => shift(d, id, event.key === "ArrowUp" ? -1 : 1), {
				focus: { id, caret: "start" },
			});
			focus({ id, caret: "start" });
			return true;
		}
		return false;
	};

	const toHandle = (id: string) => {
		container.current
			?.querySelector<HTMLElement>(`[data-handle-for="${id}"]`)
			?.focus();
	};

	const onTextKeyDown = (
		event: KeyboardEvent<HTMLTextAreaElement>,
		block: LocalBlock,
	) => {
		if (event.nativeEvent.isComposing) return;
		const field = event.currentTarget;
		const caret = field.selectionStart;
		const end = field.selectionEnd;
		const value = field.value;
		const current = sync.current();

		if (menu && menu.blockId === block.id) {
			const count = menuItems.length;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				if (count === 0) return;
				const delta = event.key === "ArrowDown" ? 1 : -1;
				setMenu({ ...menu, active: (menu.active + delta + count) % count });
				return;
			}
			if (event.key === "Enter" || event.key === "Tab") {
				const item = menuItems[menu.active];
				if (item) {
					event.preventDefault();
					pick(item);
					return;
				}
			}
			if (event.key === "Escape") {
				event.preventDefault();
				setMenu(null);
				return;
			}
		}

		if (historyKey(event) || moveKeys(event, block.id)) return;

		if (event.key === "Escape") {
			event.preventDefault();
			toHandle(block.id);
			return;
		}

		const mod = isMac() ? event.metaKey : event.ctrlKey;

		if (event.key === "Enter" && !event.shiftKey) {
			if (block.type === "code" && !mod) return;
			event.preventDefault();
			if (
				value === "" &&
				(continuesOnEnter(block.type) || block.type === "quote")
			) {
				if (block.parentId) {
					commit((d) => outdent(d, block.id), {
						focus: { id: block.id, caret: 0 },
					});
				} else {
					commit((d) => updateBlock(d, block.id, { type: "paragraph" }), {
						focus: { id: block.id, caret: 0 },
					});
				}
				focus({ id: block.id, caret: "start" });
				return;
			}
			const before = value.slice(0, caret);
			const after = value.slice(end);
			const nextType: BlockType = continuesOnEnter(block.type)
				? block.type
				: "paragraph";
			if (caret === 0 && end === 0 && value !== "") {
				const above = makeBlock("paragraph");
				commit((d) => insertNear(d, block.id, above, "before"), {
					focus: { id: block.id, caret: 0 },
				});
				focus({ id: block.id, caret: "start" });
				return;
			}
			const created = makeBlock(nextType, { text: after });
			const kids = childrenOf(current, block.id);
			commit(
				(d) => {
					const trimmed = setText(d, block.id, before);
					return kids.length > 0
						? insertNear(trimmed, kids[0] ?? null, created, "before", block.id)
						: insertNear(trimmed, block.id, created);
				},
				{ focus: { id: block.id, caret } },
			);
			focus({ id: created.id, caret: "start" });
			return;
		}

		if (event.key === "Backspace" && caret === 0 && end === 0) {
			event.preventDefault();
			if (block.type !== "paragraph") {
				commit((d) => updateBlock(d, block.id, { type: "paragraph" }), {
					focus: { id: block.id, caret: 0 },
				});
				focus({ id: block.id, caret: "start" });
				return;
			}
			if (block.parentId) {
				commit((d) => outdent(d, block.id), {
					focus: { id: block.id, caret: 0 },
				});
				focus({ id: block.id, caret: "start" });
				return;
			}
			const { previous, next } = neighbours(current, block.id);
			if (!previous) {
				if (value === "" && next)
					remove(block.id, { id: next.id, caret: "start" });
				return;
			}
			if (!hasText(previous.type)) {
				commit((d) => removeBlock(d, previous.id), {
					focus: { id: block.id, caret: 0 },
				});
				focus({ id: block.id, caret: "start" });
				return;
			}
			const joinAt = textOf(previous).length;
			commit(
				(d) =>
					removeBlock(
						setText(d, previous.id, textOf(previous) + value),
						block.id,
					),
				{ focus: { id: block.id, caret: 0 } },
			);
			focus({ id: previous.id, caret: joinAt });
			return;
		}

		if (event.key === "Delete" && caret === value.length && end === caret) {
			const { next } = neighbours(current, block.id);
			if (!next) return;
			event.preventDefault();
			if (!hasText(next.type)) {
				commit((d) => removeBlock(d, next.id), {
					focus: { id: block.id, caret },
				});
				focus({ id: block.id, caret });
				return;
			}
			commit(
				(d) => removeBlock(setText(d, block.id, value + textOf(next)), next.id),
				{ focus: { id: block.id, caret } },
			);
			focus({ id: block.id, caret });
			return;
		}

		if (event.key === "Tab") {
			event.preventDefault();
			if (block.type === "code" && !event.shiftKey) {
				const text = `${value.slice(0, caret)}  ${value.slice(end)}`;
				commit((d) => setText(d, block.id, text), {
					coalesce: `text:${block.id}`,
					focus: { id: block.id, caret },
				});
				focus({ id: block.id, caret: caret + 2 });
				return;
			}
			commit(
				(d) => (event.shiftKey ? outdent(d, block.id) : indent(d, block.id)),
				{
					focus: { id: block.id, caret },
				},
			);
			focus({ id: block.id, caret });
			return;
		}

		if (event.shiftKey || event.altKey || mod) return;

		if (
			event.key === "ArrowUp" ||
			(event.key === "ArrowLeft" && caret === 0 && end === 0)
		) {
			if (event.key === "ArrowUp" && !caretLine(field).first) return;
			const { previous } = neighbours(current, block.id);
			if (!previous) return;
			event.preventDefault();
			focus({ id: previous.id, caret: "end" });
			return;
		}
		if (
			event.key === "ArrowDown" ||
			(event.key === "ArrowRight" && caret === value.length && end === caret)
		) {
			if (event.key === "ArrowDown" && !caretLine(field).last) return;
			const { next } = neighbours(current, block.id);
			if (!next) return;
			event.preventDefault();
			focus({ id: next.id, caret: "start" });
		}
	};

	const onAtomKeyDown = (
		event: KeyboardEvent<HTMLElement>,
		block: LocalBlock,
	) => {
		if (event.target !== event.currentTarget) return;
		// Intro en el chip de una mención sigue su enlace.
		if (
			event.key === "Enter" &&
			event.currentTarget instanceof HTMLAnchorElement
		)
			return;
		if (historyKey(event) || moveKeys(event, block.id)) return;
		const current = sync.current();
		const { previous, next } = neighbours(current, block.id);
		switch (event.key) {
			case "Backspace":
			case "Delete": {
				event.preventDefault();
				const then = previous
					? { id: previous.id, caret: "end" as const }
					: next
						? { id: next.id, caret: "start" as const }
						: null;
				remove(block.id, then);
				return;
			}
			case "Enter": {
				event.preventDefault();
				const paragraph = makeBlock("paragraph");
				commit((d) => insertNear(d, block.id, paragraph), {
					focus: { id: block.id, caret: "start" },
				});
				focus({ id: paragraph.id, caret: "start" });
				return;
			}
			case "ArrowUp":
			case "ArrowLeft":
				if (previous) {
					event.preventDefault();
					focus({ id: previous.id, caret: "end" });
				}
				return;
			case "ArrowDown":
			case "ArrowRight":
				if (next) {
					event.preventDefault();
					focus({ id: next.id, caret: "start" });
				}
				return;
			case "Tab":
				event.preventDefault();
				commit(
					(d) => (event.shiftKey ? outdent(d, block.id) : indent(d, block.id)),
					{
						focus: { id: block.id, caret: "start" },
					},
				);
				focus({ id: block.id, caret: "start" });
				return;
			case "Escape":
				event.preventDefault();
				toHandle(block.id);
		}
	};

	/** Pegar varias líneas: la primera entra en el bloque, el resto son bloques nuevos. */
	const onPaste = (
		event: ClipboardEvent<HTMLTextAreaElement>,
		block: LocalBlock,
	) => {
		if (block.type === "code") return;
		const pasted = event.clipboardData.getData("text/plain");
		if (!pasted.includes("\n")) return;
		event.preventDefault();
		const field = event.currentTarget;
		const caret = field.selectionStart;
		const value = field.value;
		const lines = pasted.replace(/\r\n?/g, "\n").split("\n");
		const head = `${value.slice(0, caret)}${lines[0] ?? ""}`;
		const tail = value.slice(field.selectionEnd);
		const rest = lines.slice(1);
		let lastId = block.id;
		let lastLength = head.length;
		commit(
			(d) => {
				let next = setText(d, block.id, head);
				let anchor = block.id;
				rest.forEach((line, i) => {
					const isLast = i === rest.length - 1;
					const text = isLast ? `${line}${tail}` : line;
					const shortcut = markdownShortcut(text);
					const type: BlockType = shortcut
						? shortcut.type
						: continuesOnEnter(block.type)
							? block.type
							: "paragraph";
					const created = makeBlock(type, {
						text: shortcut ? shortcut.text : text,
						...(shortcut?.checked !== undefined
							? { checked: shortcut.checked }
							: {}),
					});
					next = insertNear(next, anchor, created);
					anchor = created.id;
					if (isLast) {
						lastId = created.id;
						lastLength = (shortcut ? shortcut.text : line).length;
					}
				});
				return next;
			},
			{ focus: { id: block.id, caret } },
		);
		focus({ id: lastId, caret: lastLength });
	};

	// -------------------------------------------------------------- arrastre

	const onDragStart = (event: DragEvent<HTMLElement>, id: string) => {
		event.dataTransfer.effectAllowed = "move";
		event.dataTransfer.setData("text/plain", id);
		const row = container.current?.querySelector<HTMLElement>(
			`[data-row="${id}"]`,
		);
		if (row) event.dataTransfer.setDragImage(row, 16, 16);
		setDrag({ id, overId: null, where: "after" });
	};

	const onDragOver = (event: DragEvent<HTMLElement>, id: string) => {
		if (!drag) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		const rect = event.currentTarget.getBoundingClientRect();
		const where =
			event.clientY < rect.top + rect.height / 2 ? "before" : "after";
		if (drag.overId !== id || drag.where !== where)
			setDrag({ ...drag, overId: id, where });
	};

	const onDrop = (event: DragEvent<HTMLElement>, target: LocalBlock) => {
		event.preventDefault();
		if (drag && drag.id !== target.id) {
			const { id, where } = drag;
			commit((d) => moveBlock(d, id, target.parentId, target.id, where), {
				focus: { id, caret: "start" },
			});
		}
		setDrag(null);
	};

	// --------------------------------------------------------------- render

	const insertAfter = (block: LocalBlock) => {
		const created = makeBlock("paragraph", { text: "/" });
		commit((d) => insertNear(d, block.id, created), {
			focus: { id: block.id, caret: "end" },
		});
		focus({ id: created.id, caret: "end" });
		setMenu({
			kind: "slash",
			query: "",
			start: 0,
			end: 1,
			blockId: created.id,
			active: 0,
		});
	};

	const actionsFor = (block: LocalBlock) => ({
		up: () => {
			commit((d) => shift(d, block.id, -1), {
				focus: { id: block.id, caret: "start" },
			});
			focus({ id: block.id, caret: "start" });
		},
		down: () => {
			commit((d) => shift(d, block.id, 1), {
				focus: { id: block.id, caret: "start" },
			});
			focus({ id: block.id, caret: "start" });
		},
		indent: () =>
			commit((d) => indent(d, block.id), {
				focus: { id: block.id, caret: "start" },
			}),
		outdent: () =>
			commit((d) => outdent(d, block.id), {
				focus: { id: block.id, caret: "start" },
			}),
		duplicate: () => {
			const copy = makeBlock(
				block.type,
				block.content as Record<string, never>,
			);
			commit((d) => insertNear(d, block.id, copy), {
				focus: { id: block.id, caret: "start" },
			});
			focus({ id: copy.id, caret: "end" });
		},
		convert: (type: BlockType) => {
			commit((d) => updateBlock(d, block.id, { type }), {
				focus: { id: block.id, caret: "start" },
			});
			focus({ id: block.id, caret: "end" });
		},
		remove: () => {
			const { previous, next } = neighbours(sync.current(), block.id);
			remove(
				block.id,
				previous
					? { id: previous.id, caret: "end" }
					: next
						? { id: next.id, caret: "start" }
						: null,
			);
		},
	});

	const emptyDoc = flat.length === 0;

	return (
		<div ref={container} className="relative">
			<p id={helpId} className="sr-only">
				Editor de bloques. Intro crea un bloque, Retroceso al principio lo une
				con el anterior, Tab y Mayúsculas+Tab cambian la sangría, «/» abre los
				tipos de bloque y «@» las menciones. Escape sale del bloque.
			</p>
			{sync.conflict ? (
				<ConflictNotice
					conflict={sync.conflict}
					onRestore={() => {
						const texts = sync.conflict?.texts ?? [];
						commit((d) => {
							let next: Doc = d;
							for (const item of texts) {
								const type = hasText(item.type) ? item.type : "paragraph";
								next = append(next, makeBlock(type, { text: item.text }));
							}
							return next;
						});
						sync.dismissConflict();
					}}
					onDismiss={sync.dismissConflict}
				/>
			) : null}

			<div className="flex flex-col sm:-ml-[60px]">
				{flat.map((item) => (
					<BlockRow
						key={item.block.id}
						ws={ws}
						item={item}
						helpId={helpId}
						menu={menu?.blockId === item.block.id ? menu : null}
						menuId={menuId}
						menuItems={menuItems}
						menuLoading={mentionOptions.isLoading}
						onPick={pick}
						onHover={(index) => menu && setMenu({ ...menu, active: index })}
						onChange={(value, caret) => changeText(item.block, value, caret)}
						onSelectCaret={(value, caret) => {
							if (menu?.blockId === item.block.id)
								updateMenu(item.block.id, value, caret);
						}}
						onBlur={() => {
							if (menu?.blockId === item.block.id) setMenu(null);
						}}
						onTextKeyDown={(event) => onTextKeyDown(event, item.block)}
						onAtomKeyDown={(event) => onAtomKeyDown(event, item.block)}
						onPaste={(event) => onPaste(event, item.block)}
						onToggle={(checked) =>
							commit(
								(d) =>
									updateBlock(d, item.block.id, {
										content: { text: textOf(item.block), checked },
									}),
								{ focus: { id: item.block.id, caret: "end" } },
							)
						}
						onInsertAfter={() => insertAfter(item.block)}
						actions={actionsFor(item.block)}
						dragging={drag?.id === item.block.id}
						dropIndicator={
							drag && drag.overId === item.block.id && drag.id !== item.block.id
								? drag.where
								: null
						}
						onDragStart={(event) => onDragStart(event, item.block.id)}
						onDragEnd={() => setDrag(null)}
						onDragOver={(event) => onDragOver(event, item.block.id)}
						onDrop={(event) => onDrop(event, item.block)}
					/>
				))}
			</div>

			{emptyDoc ? (
				<textarea
					rows={1}
					aria-label="Primer bloque de la página"
					aria-describedby={helpId}
					placeholder="Empieza a escribir. «/» para tipos de bloque, «@» para mencionar."
					value=""
					onChange={(event) => {
						const value = event.target.value;
						const caret = event.target.selectionStart;
						const block = makeBlock("paragraph", { text: value });
						commit((d) => append(d, block));
						focus({ id: block.id, caret });
						const trigger = findTrigger(value, caret);
						if (trigger) setMenu({ ...trigger, blockId: block.id, active: 0 });
					}}
					className="block w-full resize-none bg-transparent py-1 text-[17px] leading-[1.7] text-paper outline-none placeholder:text-paper-4"
				/>
			) : (
				<button
					type="button"
					tabIndex={-1}
					aria-hidden="true"
					className="block h-24 w-full cursor-text"
					onClick={() => {
						const last = flat[flat.length - 1]?.block;
						if (
							last &&
							last.type === "paragraph" &&
							textOf(last) === "" &&
							last.parentId === null
						) {
							focus({ id: last.id, caret: "start" });
							return;
						}
						const block = makeBlock("paragraph");
						commit((d) => append(d, block));
						focus({ id: block.id, caret: "start" });
					}}
				/>
			)}
		</div>
	);
}

// ------------------------------------------------------------------ fila

interface RowActions {
	up: () => void;
	down: () => void;
	indent: () => void;
	outdent: () => void;
	duplicate: () => void;
	convert: (type: BlockType) => void;
	remove: () => void;
}

const TEXT_STYLE: Partial<Record<BlockType, string>> = {
	paragraph: "text-[17px] leading-[1.7] text-paper",
	heading_1: "display text-[38px] leading-[1] text-paper sm:text-[44px]",
	heading_2: "display text-[28px] leading-[1.05] text-paper sm:text-[32px]",
	heading_3: "text-[20px] leading-[1.35] font-extrabold text-paper",
	bulleted_list: "text-[17px] leading-[1.7] text-paper",
	numbered_list: "text-[17px] leading-[1.7] text-paper",
	checklist: "text-[17px] leading-[1.7] text-paper",
	quote: "text-[19px] leading-[1.6] text-paper-2",
	code: "font-mono text-[14px] leading-[1.6] text-paper",
};

const ROW_SPACING: Partial<Record<BlockType, string>> = {
	heading_1: "mt-8 mb-1",
	heading_2: "mt-6 mb-0.5",
	heading_3: "mt-4",
	quote: "my-2",
	code: "my-2",
	divider: "my-2",
	mention: "my-1",
};

function useAutosize(
	ref: RefObject<HTMLTextAreaElement | null>,
	value: string,
) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: se mide de nuevo cada vez que cambia el texto
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node) return;
		node.style.height = "auto";
		node.style.height = `${node.scrollHeight}px`;
	}, [ref, value]);
	useEffect(() => {
		const node = ref.current;
		if (!node || typeof ResizeObserver === "undefined") return;
		let width = node.clientWidth;
		const observer = new ResizeObserver(() => {
			if (node.clientWidth === width) return;
			width = node.clientWidth;
			node.style.height = "auto";
			node.style.height = `${node.scrollHeight}px`;
		});
		observer.observe(node);
		return () => observer.disconnect();
	}, [ref]);
}

function BlockRow({
	ws,
	item,
	helpId,
	menu,
	menuId,
	menuItems,
	menuLoading,
	onPick,
	onHover,
	onChange,
	onSelectCaret,
	onBlur,
	onTextKeyDown,
	onAtomKeyDown,
	onPaste,
	onToggle,
	onInsertAfter,
	actions,
	dragging,
	dropIndicator,
	onDragStart,
	onDragEnd,
	onDragOver,
	onDrop,
}: {
	ws: string;
	item: FlatBlock;
	helpId: string;
	menu: MenuState | null;
	menuId: string;
	menuItems: MenuItem[];
	menuLoading: boolean;
	onPick: (item: MenuItem) => void;
	onHover: (index: number) => void;
	onChange: (value: string, caret: number) => void;
	onSelectCaret: (value: string, caret: number) => void;
	onBlur: () => void;
	onTextKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
	onAtomKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
	onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
	onToggle: (checked: boolean) => void;
	onInsertAfter: () => void;
	actions: RowActions;
	dragging: boolean;
	dropIndicator: "before" | "after" | null;
	onDragStart: (event: DragEvent<HTMLElement>) => void;
	onDragEnd: () => void;
	onDragOver: (event: DragEvent<HTMLElement>) => void;
	onDrop: (event: DragEvent<HTMLElement>) => void;
}) {
	const { block, depth, number } = item;
	const info = BLOCK_INFO[block.type];
	const text = textOf(block);
	const field = useRef<HTMLTextAreaElement>(null);
	useAutosize(field, text);
	const label = `${info.field}${depth > 0 ? `, nivel ${depth + 1}` : ""}`;
	const checked =
		block.type === "checklist" &&
		(block.content as { checked?: boolean }).checked === true;
	const menuOpen = Boolean(menu);
	const activeOption =
		menuOpen && menuItems[menu?.active ?? 0]
			? `${menuId}-${menu?.active ?? 0}`
			: undefined;

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: destino de arrastre; «Subir»/«Bajar» del menú del bloque son la alternativa de teclado
		<div
			data-row={block.id}
			onDragOver={onDragOver}
			onDrop={onDrop}
			className={cn(
				"group/block relative flex items-start",
				ROW_SPACING[block.type],
				dragging && "opacity-40",
			)}
		>
			{dropIndicator ? (
				<span
					aria-hidden="true"
					className={cn(
						"pointer-events-none absolute right-0 left-0 z-10 h-[3px] bg-ink-amarillo",
						dropIndicator === "before" ? "-top-[2px]" : "-bottom-[2px]",
					)}
					style={{ marginLeft: depth * INDENT_PX }}
				/>
			) : null}
			{depth > 0 ? (
				<span
					aria-hidden="true"
					className="shrink-0"
					style={{ width: depth * INDENT_PX }}
				/>
			) : null}

			<div
				className={cn(
					"flex w-7 shrink-0 items-center justify-end gap-0.5 pt-[5px] opacity-0 transition-opacity duration-150 group-focus-within/block:opacity-100 group-hover/block:opacity-100 focus-within:opacity-100 sm:w-[60px] sm:pr-1",
					block.type === "heading_1" && "pt-2",
				)}
			>
				<button
					type="button"
					onClick={onInsertAfter}
					aria-label="Añadir un bloque debajo"
					className="hidden size-6 items-center justify-center rounded-sm text-paper-3 hover:bg-well hover:text-paper focus-visible:opacity-100 sm:inline-flex"
				>
					<PlusIcon aria-hidden="true" className="size-4" />
				</button>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button
							type="button"
							draggable
							data-handle-for={block.id}
							onDragStart={onDragStart}
							onDragEnd={onDragEnd}
							aria-label={`Acciones del bloque: ${info.field}${text ? ` «${text.slice(0, 40)}»` : ""}`}
							className="inline-flex size-6 cursor-grab items-center justify-center rounded-sm text-paper-3 hover:bg-well hover:text-paper active:cursor-grabbing"
						>
							<GripVerticalIcon aria-hidden="true" className="size-4" />
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-60">
						<DropdownMenuItem onSelect={actions.up}>
							<ArrowUpIcon aria-hidden="true" />
							Subir
							<DropdownMenuShortcut>Alt⇧↑</DropdownMenuShortcut>
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={actions.down}>
							<ArrowDownIcon aria-hidden="true" />
							Bajar
							<DropdownMenuShortcut>Alt⇧↓</DropdownMenuShortcut>
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={actions.indent}>
							<IndentIncreaseIcon aria-hidden="true" />
							Sangrar
							<DropdownMenuShortcut>Tab</DropdownMenuShortcut>
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={actions.outdent} disabled={depth === 0}>
							<IndentDecreaseIcon aria-hidden="true" />
							Quitar sangría
							<DropdownMenuShortcut>⇧Tab</DropdownMenuShortcut>
						</DropdownMenuItem>
						{hasText(block.type) ? (
							<DropdownMenuSub>
								<DropdownMenuSubTrigger>Convertir en</DropdownMenuSubTrigger>
								<DropdownMenuSubContent className="w-52">
									{BLOCK_TYPES.filter(
										(t) => hasText(t.type) && t.type !== block.type,
									).map((t) => (
										<DropdownMenuItem
											key={t.type}
											onSelect={() => actions.convert(t.type)}
										>
											<t.icon aria-hidden="true" />
											{t.label}
										</DropdownMenuItem>
									))}
								</DropdownMenuSubContent>
							</DropdownMenuSub>
						) : null}
						<DropdownMenuItem onSelect={actions.duplicate}>
							<CopyIcon aria-hidden="true" />
							Duplicar
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem variant="destructive" onSelect={actions.remove}>
							<Trash2Icon aria-hidden="true" />
							Borrar el bloque
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>

			<Marker
				type={block.type}
				number={number}
				depth={depth}
				checked={checked}
				text={text}
				onToggle={onToggle}
			/>

			<div className="relative min-w-0 flex-1">
				{block.type === "divider" ? (
					<button
						type="button"
						data-block-id={block.id}
						aria-label="Divisor"
						aria-describedby={helpId}
						onKeyDown={onAtomKeyDown}
						className="block w-full cursor-default py-3 outline-offset-2"
					>
						<span aria-hidden="true" className="block h-px w-full bg-field" />
					</button>
				) : block.type === "mention" ? (
					<MentionAtom
						ws={ws}
						block={block}
						helpId={helpId}
						onKeyDown={onAtomKeyDown}
					/>
				) : (
					<textarea
						ref={field}
						rows={1}
						data-block-id={block.id}
						data-block-type={block.type}
						value={text}
						aria-label={label}
						aria-describedby={helpId}
						aria-autocomplete="list"
						aria-controls={menuOpen ? menuId : undefined}
						aria-activedescendant={activeOption}
						maxLength={10_000}
						spellCheck
						placeholder={placeholderFor(block.type)}
						onChange={(event) =>
							onChange(event.target.value, event.target.selectionStart)
						}
						onSelect={(event) =>
							onSelectCaret(
								event.currentTarget.value,
								event.currentTarget.selectionStart,
							)
						}
						onBlur={onBlur}
						onKeyDown={onTextKeyDown}
						onPaste={onPaste}
						className={cn(
							"block w-full resize-none overflow-hidden bg-transparent py-[3px] outline-none placeholder:text-paper-4 placeholder:opacity-0 focus:placeholder:opacity-100",
							TEXT_STYLE[block.type],
							block.type === "code" &&
								"rounded-sm border border-rule bg-well px-3 py-2.5",
							checked && "text-paper-3 line-through decoration-paper-4",
						)}
					/>
				)}
				{menu ? (
					<InlineMenu
						id={menuId}
						label={menu.kind === "slash" ? "Tipos de bloque" : "Mencionar"}
						items={menuItems}
						active={menu.active}
						onPick={onPick}
						onHover={onHover}
						loading={menu.kind === "mention" && menuLoading}
						empty={
							menu.kind === "slash"
								? "Ningún tipo de bloque se llama así."
								: "Nada coincide. Prueba con otra palabra."
						}
					/>
				) : null}
			</div>
		</div>
	);
}

function Marker({
	type,
	number,
	depth,
	checked,
	text,
	onToggle,
}: {
	type: BlockType;
	number: number;
	depth: number;
	checked: boolean;
	text: string;
	onToggle: (checked: boolean) => void;
}) {
	if (type === "bulleted_list") {
		return (
			<span
				aria-hidden="true"
				className="flex h-[32px] w-6 shrink-0 items-center"
			>
				<span
					className={cn(
						"block size-[7px]",
						depth % 2 === 0
							? "bg-ink-amarillo"
							: "border-2 border-ink-amarillo",
					)}
				/>
			</span>
		);
	}
	if (type === "numbered_list") {
		return (
			<span
				aria-hidden="true"
				className="tabular h-[32px] min-w-7 shrink-0 pr-1.5 text-right text-[17px] leading-[32px] font-extrabold text-ink-amarillo"
			>
				{number}.
			</span>
		);
	}
	if (type === "checklist") {
		return (
			<span className="flex h-[32px] w-8 shrink-0 items-center pl-2">
				<StateMarkToggle
					state={checked ? "done" : "pending"}
					subject={text || "elemento sin texto"}
					onToggle={onToggle}
				/>
			</span>
		);
	}
	if (type === "quote") {
		return (
			<span
				aria-hidden="true"
				className="flex h-[30px] w-8 shrink-0 items-center"
			>
				<QuoteIcon className="size-5 fill-ink-fucsia text-ink-fucsia" />
			</span>
		);
	}
	return null;
}

function MentionAtom({
	ws,
	block,
	helpId,
	onKeyDown,
}: {
	ws: string;
	block: LocalBlock;
	helpId: string;
	onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
	const target = parseMention(block.content);
	const typeLabel = target
		? (MENTION_LABELS[target.type as MentionType] ?? "Enlace")
		: "Mención";
	const focusProps = {
		"data-block-id": block.id,
		"aria-describedby": helpId,
		onKeyDown,
	};
	return (
		<div className="w-fit max-w-full py-0.5">
			{target ? (
				<MentionChip ws={ws} target={target} focusProps={focusProps} />
			) : (
				<button type="button" {...focusProps} className="text-sm text-paper-3">
					{typeLabel}: mención no válida
				</button>
			)}
		</div>
	);
}

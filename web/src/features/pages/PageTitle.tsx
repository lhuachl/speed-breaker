import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { isApiError } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { type Page, useUpdatePage } from "./hooks";
import type { SaveState } from "./useBlockSync";

const TITLE_MAX = 200;

/**
 * Título de la página a escala de cartel (Anton). Se guarda solo a los
 * ~600 ms de dejar de escribir y al salir del campo; Intro baja al primer
 * bloque.
 */
export function PageTitle({
	ws,
	page,
	editable,
	onStatus,
	onEnter,
}: {
	ws: string;
	page: Page;
	editable: boolean;
	onStatus: (state: SaveState) => void;
	onEnter: () => void;
}) {
	const [value, setValue] = useState(page.title);
	const saved = useRef(page.title);
	const focused = useRef(false);
	const timer = useRef<number | undefined>(undefined);
	const field = useRef<HTMLTextAreaElement>(null);
	const update = useUpdatePage(ws);

	// Un cambio de otra pantalla (renombrar en el árbol) entra si no se está escribiendo.
	useEffect(() => {
		if (!focused.current && page.title !== saved.current) {
			saved.current = page.title;
			setValue(page.title);
		}
	}, [page.title]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: se mide de nuevo cada vez que cambia el texto
	useLayoutEffect(() => {
		const node = field.current;
		if (!node) return;
		node.style.height = "auto";
		node.style.height = `${node.scrollHeight}px`;
	}, [value]);

	const save = (title: string) => {
		window.clearTimeout(timer.current);
		const trimmed = title.trim();
		if (trimmed === saved.current.trim()) {
			onStatus("saved");
			return;
		}
		onStatus("saving");
		update.mutate(
			{ id: page.id, changes: { title: trimmed } },
			{
				onSuccess: (next) => {
					saved.current = next.title;
					onStatus("saved");
				},
				onError: (error) => {
					const status = isApiError(error) ? error.status : 0;
					if (status === 0 || status >= 500) {
						onStatus("offline");
						timer.current = window.setTimeout(() => save(title), 5_000);
						return;
					}
					onStatus("conflict");
					toast.error(describeError(error, "pages.update").title);
				},
			},
		);
	};

	useEffect(() => () => window.clearTimeout(timer.current), []);

	const classes =
		"display block w-full resize-none overflow-hidden bg-transparent text-[44px] leading-[0.92] text-paper outline-none sm:text-[64px] xl:text-[80px]";

	if (!editable) {
		return (
			<h1 className={cn(classes, "break-words")}>
				{page.title || "Sin título"}
			</h1>
		);
	}

	return (
		<h1 className="m-0">
			<textarea
				ref={field}
				rows={1}
				value={value}
				maxLength={TITLE_MAX}
				aria-label="Título de la página"
				placeholder="Sin título"
				spellCheck
				onFocus={() => {
					focused.current = true;
				}}
				onBlur={() => {
					focused.current = false;
					save(value);
				}}
				onChange={(event) => {
					const next = event.target.value.replace(/\n/g, " ");
					setValue(next);
					onStatus("pending");
					window.clearTimeout(timer.current);
					timer.current = window.setTimeout(() => save(next), 600);
				}}
				onKeyDown={(event) => {
					if (event.key === "Enter" || event.key === "ArrowDown") {
						if (
							event.key === "ArrowDown" &&
							event.currentTarget.selectionStart !== value.length
						)
							return;
						event.preventDefault();
						save(value);
						onEnter();
					}
				}}
				className={cn(classes, "placeholder:text-paper-4")}
			/>
		</h1>
	);
}

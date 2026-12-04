import type { LucideIcon } from "lucide-react";
import { Fragment, useEffect, useRef } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface MenuItem {
	key: string;
	label: string;
	detail?: string;
	hint?: string;
	icon?: LucideIcon;
	/** Tinta del cuadro a la izquierda (menciones). */
	ink?: string;
	group: string;
}

/**
 * Lista desplegable del menú `/` y del menú `@`. El foco se queda en el
 * bloque (patrón combobox): el bloque lleva `aria-activedescendant` y las
 * flechas mueven la opción activa; Intro o Tab eligen, Esc cierra.
 */
export function InlineMenu({
	id,
	label,
	items,
	active,
	onPick,
	onHover,
	loading,
	empty,
}: {
	id: string;
	label: string;
	items: MenuItem[];
	active: number;
	onPick: (item: MenuItem) => void;
	onHover: (index: number) => void;
	loading?: boolean;
	empty: string;
}) {
	const list = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const node = list.current?.querySelector<HTMLElement>(
			`[data-index="${active}"]`,
		);
		node?.scrollIntoView({ block: "nearest" });
	}, [active]);

	let previousGroup = "";
	return (
		<div
			ref={list}
			id={id}
			role="listbox"
			aria-label={label}
			// Clic sin quitar el foco al bloque.
			onMouseDown={(event) => event.preventDefault()}
			className="absolute top-full left-0 z-40 mt-1 max-h-[min(50vh,360px)] w-[min(340px,calc(100vw-32px))] overflow-y-auto rounded-sm border border-field bg-raised py-1 text-paper"
		>
			{items.length === 0 ? (
				loading ? (
					<div
						className="flex flex-col gap-2 p-3"
						role="status"
						aria-label="Buscando"
					>
						<Skeleton className="h-4 w-3/4" />
						<Skeleton className="h-4 w-1/2" />
					</div>
				) : (
					<p className="px-3 py-3 text-sm text-paper-3">{empty}</p>
				)
			) : null}
			{items.map((item, index) => {
				const header = item.group !== previousGroup ? item.group : null;
				previousGroup = item.group;
				return (
					<Fragment key={item.key}>
						{header ? (
							<div role="presentation" className="label-caps px-3 pt-2.5 pb-1">
								{header}
							</div>
						) : null}
						<div
							id={`${id}-${index}`}
							role="option"
							aria-selected={index === active}
							data-index={index}
							tabIndex={-1}
							onClick={() => onPick(item)}
							onKeyDown={() => {}}
							onMouseMove={() => index !== active && onHover(index)}
							className={cn(
								"flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm",
								index === active && "bg-ink-amarillo text-ground",
							)}
						>
							{item.ink ? (
								<span
									aria-hidden="true"
									className={cn(
										"size-3 shrink-0",
										index === active && "outline-2 outline-ground",
									)}
									style={{ background: item.ink }}
								/>
							) : null}
							{item.icon ? (
								<item.icon aria-hidden="true" className="size-4 shrink-0" />
							) : null}
							<span className="min-w-0 flex-1 truncate font-semibold">
								{item.label}
							</span>
							{item.detail ? (
								<span
									className={cn(
										"max-w-[40%] shrink-0 truncate text-xs",
										index === active ? "text-ground" : "text-paper-3",
									)}
								>
									{item.detail}
								</span>
							) : null}
							{item.hint ? (
								<kbd
									className={cn(
										"shrink-0 border px-1 font-mono text-[11px]",
										index === active
											? "border-ground text-ground"
											: "border-rule text-paper-3",
									)}
								>
									{item.hint}
								</kbd>
							) : null}
						</div>
					</Fragment>
				);
			})}
		</div>
	);
}

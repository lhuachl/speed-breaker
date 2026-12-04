import { ChevronRightIcon, CornerLeftUpIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { describeError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { type Page, useChildPages, useRootPages, useUpdatePage } from "./hooks";
import { PageIcon } from "./PageIcon";

/**
 * Mover una página a otro padre (alternativa de teclado al arrastre). La
 * página no aparece como destino, así que tampoco sus subpáginas: no se puede
 * formar un ciclo (y si otro lo forma a la vez, la API responde 422).
 */
export function MovePageDialog({
	ws,
	page,
	open,
	onOpenChange,
}: {
	ws: string;
	page: Page;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const [target, setTarget] = useState<string | null | undefined>(undefined);
	const roots = useRootPages(ws);
	const update = useUpdatePage(ws);
	const current = page.parent_id ?? null;

	const move = () => {
		if (target === undefined || target === current) return;
		update.mutate(
			{ id: page.id, changes: { parent_id: target } },
			{
				onSuccess: () => {
					toast.success("Página movida.");
					onOpenChange(false);
				},
				onError: (error) =>
					toast.error(describeError(error, "pages.move").title),
			},
		);
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) setTarget(undefined);
				onOpenChange(next);
			}}
		>
			<DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-md">
				<DialogTitle className="display text-[30px] leading-none font-normal">
					Mover «{page.title || "Sin título"}»
				</DialogTitle>
				<DialogDescription className="text-paper-3">
					Elige dónde va a vivir. Sus subpáginas se mueven con ella.
				</DialogDescription>
				<fieldset
					aria-label="Destino"
					className="-mx-2 min-h-32 overflow-y-auto border-y border-rule px-2 py-2"
				>
					<Choice
						label="Primer nivel"
						icon={
							<CornerLeftUpIcon
								aria-hidden="true"
								className="size-4 text-paper-3"
							/>
						}
						selected={target === null}
						current={current === null}
						onSelect={() => setTarget(null)}
						depth={0}
					/>
					{roots.isLoading ? (
						<div
							className="flex flex-col gap-2 p-2"
							role="status"
							aria-label="Cargando páginas"
						>
							<Skeleton className="h-6 w-2/3" />
							<Skeleton className="h-6 w-1/2" />
						</div>
					) : (
						(roots.data ?? [])
							.filter((p) => p.id !== page.id)
							.map((p) => (
								<Node
									key={p.id}
									ws={ws}
									node={p}
									exclude={page.id}
									target={target}
									current={current}
									onSelect={setTarget}
									depth={0}
								/>
							))
					)}
				</fieldset>
				<DialogFooter>
					<Button variant="ghost" onClick={() => onOpenChange(false)}>
						Cancelar
					</Button>
					<Button
						onClick={move}
						disabled={
							target === undefined || target === current || update.isPending
						}
					>
						{update.isPending ? "Moviendo…" : "Mover aquí"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function Choice({
	label,
	icon,
	selected,
	current,
	onSelect,
	depth,
	toggle,
}: {
	label: string;
	icon: React.ReactNode;
	selected: boolean;
	current: boolean;
	onSelect: () => void;
	depth: number;
	toggle?: React.ReactNode;
}) {
	return (
		<div
			className="flex items-center gap-1"
			style={{ paddingLeft: depth * 20 }}
		>
			<span className="flex w-6 shrink-0 justify-center">{toggle}</span>
			<label
				className={cn(
					"flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-60 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ink-amarillo",
					selected && "bg-ink-amarillo text-ground hover:bg-ink-amarillo",
				)}
			>
				<input
					type="radio"
					name="move-target"
					className="sr-only"
					checked={selected}
					disabled={current}
					onChange={onSelect}
				/>
				{icon}
				<span className="truncate font-semibold">{label}</span>
				{current ? (
					<span className="ml-auto shrink-0 text-xs">(ahora aquí)</span>
				) : null}
			</label>
		</div>
	);
}

function Node({
	ws,
	node,
	exclude,
	target,
	current,
	onSelect,
	depth,
}: {
	ws: string;
	node: Page;
	exclude: string;
	target: string | null | undefined;
	current: string | null;
	onSelect: (id: string) => void;
	depth: number;
}) {
	const [open, setOpen] = useState(false);
	const children = useChildPages(ws, node.id, open);
	const kids = (children.data ?? []).filter((p) => p.id !== exclude);
	return (
		<>
			<Choice
				label={node.title || "Sin título"}
				icon={<PageIcon icon={node.icon} />}
				selected={target === node.id}
				current={current === node.id}
				onSelect={() => onSelect(node.id)}
				depth={depth}
				toggle={
					<button
						type="button"
						aria-expanded={open}
						aria-label={`${open ? "Plegar" : "Desplegar"} «${node.title || "Sin título"}»`}
						onClick={() => setOpen(!open)}
						className="inline-flex size-6 items-center justify-center rounded-sm text-paper-3 hover:bg-accent hover:text-paper"
					>
						<ChevronRightIcon
							aria-hidden="true"
							className={cn("size-4", open && "rotate-90")}
						/>
					</button>
				}
			/>
			{open && children.isSuccess && kids.length === 0 ? (
				<p
					className="py-1 text-xs text-paper-4"
					style={{ paddingLeft: (depth + 1) * 20 + 32 }}
				>
					Sin subpáginas
				</p>
			) : null}
			{open
				? kids.map((child) => (
						<Node
							key={child.id}
							ws={ws}
							node={child}
							exclude={exclude}
							target={target}
							current={current}
							onSelect={onSelect}
							depth={depth + 1}
						/>
					))
				: null}
		</>
	);
}

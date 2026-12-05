import { CheckIcon, PencilIcon, Trash2Icon, XIcon } from "lucide-react";
import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage, FormError } from "@/components/states/FormError";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { describeError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
	FinanceFrame,
	ReadOnlyNotice,
	ScreenTitle,
} from "./components/FinanceFrame";
import { describedBy } from "./components/fields";
import {
	type Category,
	useCategories,
	useCreateCategory,
	useDeleteCategory,
	useRenameCategory,
} from "./hooks";
import type { CategoryKind } from "./labels";
import { financeRoutes } from "./routes";

const COLUMNS: {
	kind: CategoryKind;
	title: string;
	ink: string;
	hint: string;
}[] = [
	{
		kind: "income",
		title: "Ingresos",
		ink: "bg-ink-verde",
		hint: "Honorarios, anticipos, ventas…",
	},
	{
		kind: "expense",
		title: "Gastos",
		ink: "bg-ink-fucsia",
		hint: "Software, transporte, impuestos…",
	},
];

/** Categorías de ingresos y de gastos. El nombre es único dentro de cada tipo. */
function CategoriesScreen({ ws }: { ws: string }) {
	return (
		<FinanceFrame ws={ws} section="categorias">
			{({ writable }) => <Categories ws={ws} writable={writable} />}
		</FinanceFrame>
	);
}

function Categories({ ws, writable }: { ws: string; writable: boolean }) {
	const categories = useCategories(ws);
	return (
		<div className="flex flex-col gap-6 p-4 sm:p-7">
			<ScreenTitle
				title="Categorías"
				aside="Clasifican ingresos y gastos, en cualquier divisa. Recategorizar no toca los importes."
			/>
			{!writable ? <ReadOnlyNotice /> : null}
			{categories.isLoading ? (
				<Skeleton className="h-48 w-full" />
			) : categories.error ? (
				<ErrorNotice
					error={categories.error}
					scope="finance.read"
					onRetry={() => categories.refetch()}
				/>
			) : (
				<div className="grid gap-8 lg:grid-cols-2">
					{COLUMNS.map((column) => (
						<CategoryColumn
							key={column.kind}
							ws={ws}
							{...column}
							items={(categories.data ?? []).filter(
								(c) => c.kind === column.kind,
							)}
							writable={writable}
						/>
					))}
				</div>
			)}
		</div>
	);
}

function CategoryColumn({
	ws,
	kind,
	title,
	ink,
	hint,
	items,
	writable,
}: {
	ws: string;
	kind: CategoryKind;
	title: string;
	ink: string;
	hint: string;
	items: Category[];
	writable: boolean;
}) {
	const id = useId();
	const create = useCreateCategory(ws);
	const [name, setName] = useState("");
	const [localError, setLocalError] = useState<string | undefined>();
	const apiError = create.error
		? describeError(create.error, "finance.category.save")
		: null;
	const error =
		localError ??
		apiError?.fields.name ??
		(apiError?.status === 409 ? apiError.title : undefined);

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) return setLocalError("Escribe un nombre.");
		if (
			items.some(
				(c) =>
					c.name.toLocaleLowerCase("es") === trimmed.toLocaleLowerCase("es"),
			)
		) {
			return setLocalError(
				`Ya hay una categoría «${trimmed}» en ${title.toLowerCase()}.`,
			);
		}
		setLocalError(undefined);
		create.mutate(
			{ name: trimmed, kind },
			{
				onSuccess: () => {
					setName("");
					toast.success(`Categoría «${trimmed}» creada.`);
				},
			},
		);
	};

	return (
		<section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
			<h2
				id={`${id}-title`}
				className="display flex items-center gap-3 text-[36px] leading-none"
			>
				<span aria-hidden="true" className={cn("size-4", ink)} />
				{title}
			</h2>
			{items.length === 0 ? (
				<p className="text-[13px] text-paper-3">Ninguna todavía. {hint}</p>
			) : (
				<ul className="border-t border-rule">
					{items.map((category) => (
						<CategoryRow
							key={category.id}
							ws={ws}
							category={category}
							writable={writable}
						/>
					))}
				</ul>
			)}
			{writable ? (
				<form onSubmit={submit} noValidate className="flex flex-col gap-2">
					<Label htmlFor={`${id}-new`}>
						Nueva categoría de {title.toLowerCase()}
					</Label>
					<div className="flex gap-2">
						<Input
							{...describedBy(`${id}-new`, error)}
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={80}
							placeholder={`p. ej. ${hint.split(",")[0]}`}
							autoComplete="off"
						/>
						<Button type="submit" variant="outline" disabled={create.isPending}>
							Añadir
						</Button>
					</div>
					<FieldMessage id={`${id}-new-msg`} error={error} />
					<FormError
						error={
							apiError &&
							apiError.status !== 409 &&
							Object.keys(apiError.fields).length === 0
								? apiError
								: null
						}
					/>
				</form>
			) : null}
		</section>
	);
}

function CategoryRow({
	ws,
	category,
	writable,
}: {
	ws: string;
	category: Category;
	writable: boolean;
}) {
	const id = useId();
	const rename = useRenameCategory(ws);
	const remove = useDeleteCategory(ws);
	const [editing, setEditing] = useState(false);
	const [name, setName] = useState(category.name);
	const renameError = rename.error
		? describeError(rename.error, "finance.category.save")
		: null;
	const removeError = remove.error
		? describeError(remove.error, "finance.category.delete")
		: null;
	const error =
		renameError?.fields.name ?? (renameError ? renameError.title : undefined);

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		if (!name.trim()) return;
		rename.mutate(
			{ id: category.id, name: name.trim() },
			{ onSuccess: () => setEditing(false) },
		);
	};

	return (
		<li className="flex flex-col gap-1 border-b border-rule-soft py-2.5">
			{editing ? (
				<form onSubmit={submit} noValidate className="flex items-center gap-2">
					<Label htmlFor={`${id}-name`} className="sr-only">
						Nombre de la categoría
					</Label>
					<Input
						{...describedBy(`${id}-name`, error)}
						value={name}
						onChange={(e) => setName(e.target.value)}
						maxLength={80}
						autoFocus
					/>
					<Button
						type="submit"
						variant="ghost"
						size="icon-sm"
						aria-label="Guardar nombre"
						disabled={rename.isPending}
					>
						<CheckIcon aria-hidden="true" />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						aria-label="Cancelar"
						onClick={() => {
							setEditing(false);
							setName(category.name);
							rename.reset();
						}}
					>
						<XIcon aria-hidden="true" />
					</Button>
				</form>
			) : (
				<div className="flex items-center gap-2">
					<a
						href={financeRoutes.ledger(ws, { category: category.id })}
						className="min-w-0 flex-1 truncate font-semibold hover:underline"
					>
						{category.name}
					</a>
					{writable ? (
						<>
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={`Renombrar «${category.name}»`}
								onClick={() => setEditing(true)}
							>
								<PencilIcon aria-hidden="true" />
							</Button>
							<AlertDialog>
								<AlertDialogTrigger asChild>
									<Button
										variant="ghost"
										size="icon-sm"
										aria-label={`Borrar «${category.name}»`}
									>
										<Trash2Icon aria-hidden="true" />
									</Button>
								</AlertDialogTrigger>
								<AlertDialogContent>
									<AlertDialogHeader>
										<AlertDialogTitle>
											Borrar «{category.name}»
										</AlertDialogTitle>
										<AlertDialogDescription>
											Sus transacciones se quedan sin categoría (los importes no
											cambian) y sus presupuestos se borran.
										</AlertDialogDescription>
									</AlertDialogHeader>
									<AlertDialogFooter>
										<AlertDialogCancel>Cancelar</AlertDialogCancel>
										<Button
											variant="destructive"
											disabled={remove.isPending}
											onClick={() =>
												remove.mutate(category.id, {
													onSuccess: () =>
														toast.success(
															`Categoría «${category.name}» borrada.`,
														),
												})
											}
										>
											Borrar categoría
										</Button>
									</AlertDialogFooter>
								</AlertDialogContent>
							</AlertDialog>
						</>
					) : null}
				</div>
			)}
			<FieldMessage id={`${id}-name-msg`} error={editing ? error : undefined} />
			<FormError error={removeError} />
		</li>
	);
}

export default island(CategoriesScreen);

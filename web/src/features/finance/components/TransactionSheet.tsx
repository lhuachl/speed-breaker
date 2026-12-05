import { ArrowRightIcon, LinkIcon, UnlinkIcon } from "lucide-react";
import { type SubmitEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { StateMark } from "@/components/ink/StateMark";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { Project } from "@/hooks/use-projects";
import { isApiError } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { formatAmount } from "@/lib/money";
import { localizeDescription } from "@/lib/transactions";
import { cn } from "@/lib/utils";
import {
	type Account,
	type Category,
	useLinkProject,
	useTransaction,
	useUnlinkProject,
	useUpdateTransaction,
} from "../hooks";
import { LEDGER_KIND_LABELS, transactionKindLabel } from "../labels";
import {
	movementTitle,
	summarizeMovement,
	type Transaction,
} from "../movement";
import { parseTags } from "../validation";
import { describedBy, Field } from "./fields";
import { MoneyText, useMoney } from "./money";
import { ReverseDialog } from "./ReverseDialog";

const NONE = "__none__";

interface TransactionSheetProps {
	ws: string;
	id: string | null;
	onOpenChange: (id: string | null) => void;
	accounts: Map<string, Account>;
	categories: Category[];
	projectOf: Map<string, string>;
	projects: Project[];
	timeZone: string;
	writable: boolean;
}

function longDateTime(instant: string, timeZone: string): string {
	return new Intl.DateTimeFormat("es-ES", {
		timeZone,
		weekday: "long",
		day: "numeric",
		month: "long",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}).format(new Date(instant));
}

/**
 * Detalle de una transacción en un panel lateral: importe, asientos (debe y
 * haber por cuenta y divisa), metadatos editables (nunca importes), proyecto
 * vinculado y «Revertir».
 */
export function TransactionSheet({
	ws,
	id,
	onOpenChange,
	accounts,
	categories,
	projectOf,
	projects,
	timeZone,
	writable,
}: TransactionSheetProps) {
	const tx = useTransaction(ws, id);
	return (
		<Sheet
			open={Boolean(id)}
			onOpenChange={(open) => (open ? null : onOpenChange(null))}
		>
			<SheetContent className="w-full gap-0 overflow-y-auto border-rule sm:max-w-[520px]">
				{tx.isLoading || !tx.data ? (
					<SheetHeader className="p-6">
						<SheetTitle className="sr-only">Cargando la transacción</SheetTitle>
						<SheetDescription className="sr-only">
							Detalle de la transacción
						</SheetDescription>
						{tx.error ? (
							<ErrorNotice error={tx.error} onRetry={() => tx.refetch()} />
						) : (
							<div className="flex flex-col gap-3">
								<Skeleton className="h-10 w-3/4" />
								<Skeleton className="h-16 w-1/2" />
								<Skeleton className="h-32 w-full" />
							</div>
						)}
					</SheetHeader>
				) : (
					<TransactionDetail
						key={tx.data.id}
						ws={ws}
						tx={tx.data}
						accounts={accounts}
						categories={categories}
						projectId={projectOf.get(tx.data.id) ?? null}
						projects={projects}
						timeZone={timeZone}
						writable={writable}
						onNavigate={(next) => onOpenChange(next)}
					/>
				)}
			</SheetContent>
		</Sheet>
	);
}

function TransactionDetail({
	ws,
	tx,
	accounts,
	categories,
	projectId,
	projects,
	timeZone,
	writable,
	onNavigate,
}: {
	ws: string;
	tx: Transaction;
	accounts: Map<string, Account>;
	categories: Category[];
	projectId: string | null;
	projects: Project[];
	timeZone: string;
	writable: boolean;
	onNavigate: (id: string) => void;
}) {
	const { format } = useMoney(ws);
	const reversed = tx.status === "reversed";
	const title = movementTitle(tx, transactionKindLabel);
	const summary = summarizeMovement(tx);
	const canReverse =
		writable && tx.status === "posted" && tx.kind !== "reversal";

	return (
		<div className="flex flex-col gap-7 p-6 pt-12">
			<SheetHeader className="gap-3 p-0">
				<p className="flex items-center gap-2 text-[13px] text-paper-3">
					<StateMark
						state={reversed ? "struck" : "done"}
						label={reversed ? "Revertida" : "Registrada"}
					/>
					<span
						className={cn(
							"font-semibold",
							tx.kind === "reversal" && "text-ink-fucsia",
						)}
					>
						{transactionKindLabel(tx.kind)}
					</span>
					<span>· {reversed ? "revertida" : "registrada"}</span>
				</p>
				<SheetTitle
					className={cn(
						"display text-[40px] leading-[0.9] font-normal",
						reversed &&
							"text-paper-4 line-through decoration-ink-fucsia decoration-[3px]",
					)}
				>
					{title}
				</SheetTitle>
				<SheetDescription className="text-[13px] text-paper-3 first-letter:uppercase">
					{longDateTime(tx.occurred_at, timeZone)}
				</SheetDescription>
				<HeadlineAmount tx={tx} format={format} />
			</SheetHeader>

			{reversed && tx.reversed_by_id ? (
				<p className="border border-ink-fucsia/60 p-3 text-[13px] text-paper-2">
					Revertida: ya no cuenta en saldos ni informes.{" "}
					<button
						type="button"
						className="font-semibold text-ink-fucsia underline"
						onClick={() => tx.reversed_by_id && onNavigate(tx.reversed_by_id)}
					>
						Ver su reverso
					</button>
				</p>
			) : null}
			{tx.kind === "reversal" && tx.reverses_id ? (
				<p className="border border-rule p-3 text-[13px] text-paper-2">
					Este reverso anula otra transacción.{" "}
					<button
						type="button"
						className="font-semibold text-paper underline"
						onClick={() => tx.reverses_id && onNavigate(tx.reverses_id)}
					>
						Ver la original
					</button>
				</p>
			) : null}

			<section aria-labelledby="entries-title" className="flex flex-col gap-2">
				<h3 id="entries-title" className="label-caps">
					Asientos
				</h3>
				<table className="w-full border-collapse text-[13px]">
					<caption className="sr-only">
						Asientos de la transacción: debe y haber por cuenta y divisa
					</caption>
					<thead>
						<tr className="border-b border-rule">
							<th
								scope="col"
								className="py-1.5 text-left font-semibold text-paper-3"
							>
								Cuenta
							</th>
							<th
								scope="col"
								className="py-1.5 text-right font-semibold text-paper-3"
							>
								Debe
							</th>
							<th
								scope="col"
								className="py-1.5 text-right font-semibold text-paper-3"
							>
								Haber
							</th>
						</tr>
					</thead>
					<tbody>
						{tx.entries.map((entry) => {
							const name = entry.account_id
								? (accounts.get(entry.account_id)?.name ?? "Cuenta archivada")
								: `${LEDGER_KIND_LABELS[entry.ledger_kind]} (sistema)`;
							const amount = `${format(entry.amount, entry.currency)} ${entry.currency}`;
							return (
								<tr key={entry.id} className="border-b border-rule-soft">
									<td className="py-2 pr-2">
										<span
											className={cn(
												entry.account_id
													? "font-semibold text-paper"
													: "text-paper-3",
											)}
										>
											{name}
										</span>
									</td>
									<td className="tabular py-2 text-right whitespace-nowrap">
										{entry.side === "debit" ? amount : ""}
									</td>
									<td className="tabular py-2 text-right whitespace-nowrap">
										{entry.side === "credit" ? amount : ""}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
				{tx.fx_rate ? (
					<p className="tabular text-[13px] text-paper-3">
						Tipo aplicado: 1 {summary.out[0]?.currency} ={" "}
						{formatAmount(tx.fx_rate)} {summary.in[0]?.currency}
					</p>
				) : null}
				<p className="text-[12px] text-paper-4">
					Los importes de una transacción registrada no se editan: se corrigen
					con un reverso.
				</p>
			</section>

			{writable ? (
				<MetadataForm ws={ws} tx={tx} categories={categories} />
			) : (
				<MetadataView tx={tx} categories={categories} />
			)}

			<ProjectLink
				ws={ws}
				tx={tx}
				projectId={projectId}
				projects={projects}
				writable={writable}
			/>

			{canReverse ? (
				<section className="flex flex-col gap-3 border-t border-rule pt-5">
					<p className="text-[13px] text-paper-3">
						¿Algo está mal en el importe o la cuenta? Revertir la anula sin
						borrar nada.
					</p>
					<div>
						<ReverseDialog ws={ws} transaction={tx} title={title} />
					</div>
				</section>
			) : null}
		</div>
	);
}

function HeadlineAmount({
	tx,
	format,
}: {
	tx: Transaction;
	format: (amount: string, currency: string, sign?: 1 | -1) => string;
}) {
	const summary = summarizeMovement(tx);
	const reversed = tx.status === "reversed";
	const big = "display text-[48px] leading-none";
	if (summary.result) {
		const { amount, currency, sign } = summary.result;
		return (
			<p data-testid="tx-amount">
				<MoneyText
					text={format(amount, currency, sign)}
					currency={currency}
					tone={
						tx.kind === "reversal"
							? "reversal"
							: sign < 0
								? "expense"
								: "income"
					}
					struck={reversed}
					className={big}
				/>
			</p>
		);
	}
	return (
		<p className="flex flex-wrap items-center gap-x-3" data-testid="tx-amount">
			{summary.out.map((flow) => (
				<MoneyText
					key={`o${flow.accountId}`}
					text={format(
						flow.amount,
						flow.currency,
						tx.kind === "opening" ? undefined : -1,
					)}
					currency={flow.currency}
					tone={tx.kind === "opening" ? "muted" : "neutral"}
					struck={reversed}
					className={big}
				/>
			))}
			{summary.out.length > 0 && summary.in.length > 0 ? (
				<ArrowRightIcon aria-label="hacia" className="size-7 text-paper-4" />
			) : null}
			{summary.in.map((flow) => (
				<MoneyText
					key={`i${flow.accountId}`}
					text={format(
						flow.amount,
						flow.currency,
						tx.kind === "opening" ? undefined : 1,
					)}
					currency={flow.currency}
					tone={tx.kind === "opening" ? "muted" : "neutral"}
					struck={reversed}
					className={big}
				/>
			))}
		</p>
	);
}

function categoryKindFor(tx: Transaction): "income" | "expense" | null {
	if (tx.kind === "income") return "income";
	if (tx.kind === "expense") return "expense";
	return null;
}

function MetadataView({
	tx,
	categories,
}: {
	tx: Transaction;
	categories: Category[];
}) {
	const category = categories.find((c) => c.id === tx.category_id);
	return (
		<dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-[13px]">
			<dt className="text-paper-3">Categoría</dt>
			<dd>{category?.name ?? "Sin categoría"}</dd>
			<dt className="text-paper-3">Etiquetas</dt>
			<dd>{tx.tags.length > 0 ? tx.tags.join(", ") : "Ninguna"}</dd>
			<dt className="text-paper-3">Nota</dt>
			<dd className="whitespace-pre-wrap">{tx.note || "Sin nota"}</dd>
		</dl>
	);
}

/** Metadatos editables: descripción, categoría, etiquetas y nota. Nunca importes. */
function MetadataForm({
	ws,
	tx,
	categories,
}: {
	ws: string;
	tx: Transaction;
	categories: Category[];
}) {
	const id = useId();
	const update = useUpdateTransaction(ws, tx.id);
	const [description, setDescription] = useState(tx.description ?? "");
	const [categoryId, setCategoryId] = useState(tx.category_id ?? NONE);
	const [tags, setTags] = useState(tx.tags.join(", "));
	const [note, setNote] = useState(tx.note ?? "");
	const kind = categoryKindFor(tx);
	// La descripción de un reverso la pone la API («Reversal: …», en inglés):
	// se enseña localizada y de solo lectura, como en el libro.
	const reversal = tx.kind === "reversal";
	const options = categories.filter((c) => c.kind === kind);
	const error = update.error
		? describeError(update.error, "finance.transaction.update")
		: null;
	const dirty =
		(!reversal && description !== (tx.description ?? "")) ||
		categoryId !== (tx.category_id ?? NONE) ||
		tags !== tx.tags.join(", ") ||
		note !== (tx.note ?? "");

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		update.mutate(
			{
				...(reversal ? {} : { description: description.trim() || null }),
				note: note.trim() || null,
				tags: parseTags(tags),
				...(kind
					? { category_id: categoryId === NONE ? null : categoryId }
					: {}),
			},
			{ onSuccess: () => toast.success("Cambios guardados.") },
		);
	};

	return (
		<form
			onSubmit={submit}
			noValidate
			className="flex flex-col gap-4"
			aria-label="Datos de la transacción"
		>
			<h3 className="label-caps">Datos</h3>
			<Field
				id={`${id}-desc`}
				label="Descripción"
				error={error?.fields.description}
				hint={
					reversal
						? "La pone Speed-Breaker: nombra la transacción que anula."
						: undefined
				}
			>
				{reversal ? (
					<Input
						{...describedBy(`${id}-desc`, error?.fields.description)}
						value={localizeDescription(tx.kind, tx.description) ?? ""}
						readOnly
						className="border-rule text-paper-2"
					/>
				) : (
					<Input
						{...describedBy(`${id}-desc`, error?.fields.description)}
						value={description}
						onChange={(e) => setDescription(e.target.value)}
						maxLength={200}
					/>
				)}
			</Field>
			{kind ? (
				<Field
					id={`${id}-cat`}
					label="Categoría"
					error={error?.fields.category_id}
				>
					<Select value={categoryId} onValueChange={setCategoryId}>
						<SelectTrigger
							className="w-full"
							{...describedBy(`${id}-cat`, error?.fields.category_id)}
						>
							<SelectValue placeholder="Sin categoría" />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={NONE}>Sin categoría</SelectItem>
							{options.map((c) => (
								<SelectItem key={c.id} value={c.id}>
									{c.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</Field>
			) : null}
			<Field
				id={`${id}-tags`}
				label="Etiquetas"
				error={error?.fields.tags}
				hint="Separadas por comas."
			>
				<Input
					{...describedBy(`${id}-tags`, error?.fields.tags)}
					value={tags}
					onChange={(e) => setTags(e.target.value)}
					placeholder="p. ej. cliente-a, viaje"
				/>
			</Field>
			<Field id={`${id}-note`} label="Nota" error={error?.fields.note}>
				<Textarea
					{...describedBy(`${id}-note`, error?.fields.note)}
					value={note}
					onChange={(e) => setNote(e.target.value)}
					maxLength={2000}
				/>
			</Field>
			<FormError
				error={error && Object.keys(error.fields).length === 0 ? error : null}
			/>
			<Button
				type="submit"
				variant="outline"
				disabled={!dirty || update.isPending}
				className="self-start"
			>
				{update.isPending ? "Guardando…" : "Guardar cambios"}
			</Button>
		</form>
	);
}

/** Proyecto al que se imputa la transacción (vínculo por referencia, ADR 0011). */
function ProjectLink({
	ws,
	tx,
	projectId,
	projects,
	writable,
}: {
	ws: string;
	tx: Transaction;
	projectId: string | null;
	projects: Project[];
	writable: boolean;
}) {
	const id = useId();
	const link = useLinkProject(ws);
	const unlink = useUnlinkProject(ws);
	const [choice, setChoice] = useState("");
	const project = projectId
		? projects.find((p) => p.id === projectId)
		: undefined;
	const linkError = link.error
		? describeError(link.error, "finance.link")
		: null;
	const unlinkError = unlink.error
		? describeError(unlink.error, "finance.unlink")
		: null;
	const conflictId = isApiError(link.error)
		? link.error.details.project_id
		: undefined;
	const conflictProject =
		typeof conflictId === "string"
			? projects.find((p) => p.id === conflictId)
			: undefined;

	useEffect(() => {
		if (projectId) setChoice("");
	}, [projectId]);

	if (tx.kind === "reversal") {
		return (
			<section className="flex flex-col gap-2">
				<h3 className="label-caps">Proyecto</h3>
				<p className="text-[13px] text-paper-3">
					Un reverso no se vincula a un proyecto: cuenta la transacción
					original, que al revertirse deja de sumar en su economía.
				</p>
			</section>
		);
	}

	const active = projects.filter((p) => p.status !== "archived");

	return (
		<section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
			<h3 id={`${id}-title`} className="label-caps">
				Proyecto
			</h3>
			{project ? (
				<div className="flex flex-wrap items-center gap-3">
					<a
						href={`/w/${ws}/proyectos/${project.id}`}
						className="inline-flex items-center gap-2 font-semibold hover:underline"
					>
						<ProjectInk project={project} />
						{project.name}
					</a>
					{writable ? (
						<Button
							variant="ghost"
							size="sm"
							disabled={unlink.isPending}
							onClick={() =>
								unlink.mutate(
									{ projectId: project.id, transactionId: tx.id },
									{
										onSuccess: () =>
											toast.success("Transacción desvinculada del proyecto."),
									},
								)
							}
						>
							<UnlinkIcon aria-hidden="true" />
							Desvincular
						</Button>
					) : null}
				</div>
			) : (
				<p className="text-[13px] text-paper-3">
					Sin proyecto.{" "}
					{tx.kind === "income" || tx.kind === "expense"
						? "Vincúlala para que cuente en lo que rinde ese proyecto por hora."
						: "Las transferencias, cambios y saldos iniciales no suman en la economía de un proyecto."}
				</p>
			)}
			{writable && !project && active.length > 0 ? (
				<div className="flex flex-wrap items-end gap-2">
					<div className="flex min-w-[220px] flex-1 flex-col gap-2">
						<Label htmlFor={`${id}-project`}>Vincular a</Label>
						<Select value={choice} onValueChange={setChoice}>
							<SelectTrigger id={`${id}-project`} className="w-full">
								<SelectValue placeholder="Elegir proyecto" />
							</SelectTrigger>
							<SelectContent>
								{active.map((p) => (
									<SelectItem key={p.id} value={p.id}>
										<ProjectInk project={p} />
										{p.name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<Button
						variant="outline"
						disabled={!choice || link.isPending}
						onClick={() =>
							link.mutate(
								{ projectId: choice, transactionId: tx.id },
								{
									onSuccess: () =>
										toast.success("Transacción vinculada al proyecto."),
								},
							)
						}
					>
						<LinkIcon aria-hidden="true" />
						Vincular
					</Button>
				</div>
			) : null}
			{linkError ? (
				<FormError
					error={
						conflictProject
							? {
									...linkError,
									title: `Ya está vinculada a «${conflictProject.name}». Desvincúlala allí antes.`,
								}
							: linkError.fields.transaction_id
								? { ...linkError, title: linkError.fields.transaction_id }
								: linkError
					}
				/>
			) : null}
			<FormError error={unlinkError} />
		</section>
	);
}

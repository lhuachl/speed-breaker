import { LinkIcon, SearchIcon, UnlinkIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrencies } from "@/hooks/use-currencies";
import type { Project } from "@/hooks/use-projects";
import { isApiError } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { decimalsOf, formatAmount, parseMoney } from "@/lib/money";
import { addDays, startOfLocalDay } from "@/lib/time";
import { localizeDescription, transactionTitle } from "@/lib/transactions";
import { cn } from "@/lib/utils";
import {
	type Transaction,
	type TransactionFilter,
	useLinkedTransactions,
	useLinkTransaction,
	useTransactionPicker,
	useUnlinkTransaction,
} from "../hooks";

const KIND_LABEL: Record<string, string> = {
	income: "Ingreso",
	expense: "Gasto",
	transfer: "Transferencia",
	exchange: "Cambio",
	reversal: "Reversión",
	opening: "Apertura",
};

function formatWhen(instant: string, timeZone: string) {
	return new Intl.DateTimeFormat("es-ES", {
		timeZone,
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(new Date(instant));
}

function normalizeText(text: string) {
	return text
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase();
}

interface LinkedTransactionsProps {
	ws: string;
	project: Project;
	writable: boolean;
	timeZone: string;
	today: string;
}

/**
 * Transacciones de Finanzas vinculadas al proyecto, por referencia: el
 * importe y el estado se leen de Finanzas; las revertidas van tachadas en
 * fucsia y no cuentan en la rentabilidad.
 */
export function LinkedTransactions({
	ws,
	project,
	writable,
	timeZone,
	today,
}: LinkedTransactionsProps) {
	const linked = useLinkedTransactions(ws, project.id);
	const unlink = useUnlinkTransaction(ws, project.id);
	const currencies = useCurrencies(ws);
	const [picking, setPicking] = useState(false);

	const scaleOf = (code: string, amount: string) =>
		currencies.byCode.get(code)?.scale ?? decimalsOf(amount);

	const signed = (kind: string, text: string) => {
		const money = parseMoney(text);
		if (!money) return text;
		const negative = kind === "expense";
		return `${formatAmount(`${negative ? "-" : ""}${money.amount}`, {
			scale: scaleOf(money.currency, money.amount),
			signDisplay:
				kind === "income" || kind === "expense" ? "exceptZero" : "auto",
		})} ${money.currency}`;
	};

	const items = linked.data ?? [];

	return (
		<section aria-labelledby="linked-title" className="flex flex-col gap-4">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<h2 id="linked-title" className="display text-[40px] leading-none">
					Transacciones vinculadas
				</h2>
				{writable ? (
					<Button onClick={() => setPicking(true)}>
						<LinkIcon aria-hidden="true" />
						Vincular transacción
					</Button>
				) : null}
			</div>
			<p className="max-w-[70ch] text-[13px] text-paper-3">
				Se vinculan por referencia: el importe y el estado vienen de Finanzas.
				Una transacción solo puede contar en un proyecto. Desvincular no borra
				nada del ledger.
			</p>

			{linked.error ? (
				<ErrorNotice error={linked.error} onRetry={() => linked.refetch()} />
			) : linked.isLoading ? (
				<div
					className="flex flex-col gap-2"
					role="status"
					aria-label="Cargando transacciones vinculadas"
				>
					{[0, 1, 2].map((i) => (
						<Skeleton key={i} className="h-10 w-full" />
					))}
				</div>
			) : items.length === 0 ? (
				<div className="flex flex-col gap-2 border border-rule p-5">
					<p className="font-semibold">
						Ninguna transacción vinculada todavía.
					</p>
					<p className="max-w-[60ch] text-paper-3">
						Vincula los cobros y gastos de este proyecto para saber cuánto te
						rinde cada hora.
					</p>
				</div>
			) : (
				<table className="w-full border-collapse text-sm">
					<caption className="sr-only">
						Transacciones vinculadas a {project.name}
					</caption>
					<thead>
						<tr className="border-b border-rule text-left">
							<th scope="col" className="label-caps py-2 pr-2">
								Transacción
							</th>
							<th
								scope="col"
								className="label-caps hidden px-2 py-2 sm:table-cell"
							>
								Tipo
							</th>
							<th
								scope="col"
								className="label-caps hidden px-2 py-2 md:table-cell"
							>
								Fecha
							</th>
							<th scope="col" className="label-caps px-2 py-2 text-right">
								Importe
							</th>
							{writable ? (
								<th scope="col" className="w-10 py-2">
									<span className="sr-only">Acciones</span>
								</th>
							) : null}
						</tr>
					</thead>
					<tbody>
						{items.map((link) => {
							const tx = link.transaction;
							const reversed = tx.status === "reversed";
							const struck =
								"text-paper-4 line-through decoration-ink-fucsia decoration-2";
							return (
								<tr key={tx.id} className="border-b border-rule-soft">
									<td className="py-3 pr-2 font-semibold">
										<span className={cn(reversed && struck)}>
											{localizeDescription(tx.kind, tx.title) ?? tx.title}
										</span>
										{reversed ? (
											<span className="ml-2 inline-block text-[11px] font-extrabold tracking-[0.08em] text-ink-fucsia uppercase">
												Revertida
											</span>
										) : null}
									</td>
									<td className="hidden px-2 py-3 text-paper-3 sm:table-cell">
										{KIND_LABEL[tx.kind] ?? tx.kind}
									</td>
									<td className="hidden px-2 py-3 whitespace-nowrap text-paper-3 md:table-cell">
										{formatWhen(tx.occurred_at, timeZone)}
									</td>
									<td
										className={cn(
											"tabular px-2 py-3 text-right font-semibold whitespace-nowrap",
											reversed
												? struck
												: tx.kind === "income"
													? "text-ink-verde"
													: tx.kind === "expense"
														? "text-ink-fucsia"
														: "text-paper-2",
										)}
									>
										{tx.amounts.map((a) => signed(tx.kind, a)).join(" · ")}
									</td>
									{writable ? (
										<td className="py-3 text-right">
											<Button
												variant="ghost"
												size="icon-sm"
												aria-label={`Desvincular «${tx.title}»`}
												disabled={unlink.isPending}
												onClick={() =>
													unlink.mutate(tx.id, {
														onSuccess: () =>
															toast.success("Transacción desvinculada."),
														onError: (e) =>
															toast.error(
																describeError(e, "projects.unlink").title,
															),
													})
												}
											>
												<UnlinkIcon aria-hidden="true" />
											</Button>
										</td>
									) : null}
								</tr>
							);
						})}
					</tbody>
				</table>
			)}

			<LinkTransactionDialog
				ws={ws}
				project={project}
				open={picking}
				onOpenChange={setPicking}
				linkedIds={new Set(items.map((l) => l.transaction.id))}
				timeZone={timeZone}
				today={today}
				scaleOf={scaleOf}
			/>
		</section>
	);
}

/** Importes que muestra Finanzas para una transacción: sus débitos por divisa. */
function debitAmounts(tx: Transaction): { amount: string; currency: string }[] {
	return tx.entries
		.filter((e) => e.side === "debit")
		.map((e) => ({ amount: e.amount, currency: e.currency }));
}

function LinkTransactionDialog({
	ws,
	project,
	open,
	onOpenChange,
	linkedIds,
	timeZone,
	today,
	scaleOf,
}: {
	ws: string;
	project: Project;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	linkedIds: Set<string>;
	timeZone: string;
	today: string;
	scaleOf: (code: string, amount: string) => number;
}) {
	const id = useId();
	const [kind, setKind] = useState<"all" | "income" | "expense">("all");
	const [from, setFrom] = useState(addDays(today, -90));
	const [to, setTo] = useState(today);
	const [text, setText] = useState("");
	const [error, setError] = useState<string | null>(null);
	const link = useLinkTransaction(ws, project.id);

	const filter: TransactionFilter = useMemo(
		() => ({
			kind: kind === "all" ? null : kind,
			from: from ? startOfLocalDay(from, timeZone).toISOString() : null,
			to: to
				? new Date(
						startOfLocalDay(addDays(to, 1), timeZone).getTime() - 1,
					).toISOString()
				: null,
		}),
		[kind, from, to, timeZone],
	);
	const picker = useTransactionPicker(ws, filter, open);

	const candidates = useMemo(() => {
		const needle = normalizeText(text.trim());
		return (picker.data?.data ?? []).filter((tx) => {
			// Solo ingresos y gastos cuentan en la rentabilidad.
			if (tx.kind !== "income" && tx.kind !== "expense") return false;
			if (!needle) return true;
			return normalizeText(
				`${tx.description ?? ""} ${tx.note ?? ""} ${tx.tags.join(" ")}`,
			).includes(needle);
		});
	}, [picker.data, text]);

	const choose = (tx: Transaction) => {
		setError(null);
		link.mutate(tx.id, {
			onSuccess: () => {
				toast.success("Transacción vinculada.");
				onOpenChange(false);
			},
			onError: (e) => {
				if (isApiError(e) && e.status === 409) {
					const current = e.details.project_id;
					setError(
						current === project.id
							? "Esa transacción ya está vinculada a este proyecto."
							: "Esa transacción ya está vinculada a otro proyecto. Desvincúlala allí primero: una transacción solo cuenta en un proyecto.",
					);
					return;
				}
				const described = describeError(e, "projects.link");
				setError(described.fields.transaction_id ?? described.title);
			},
		});
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle className="display text-3xl">
						Vincular una transacción
					</DialogTitle>
					<DialogDescription className="text-paper-3">
						Elige un ingreso o un gasto de Finanzas. Las reversiones no se
						vinculan: vincula la transacción original.
					</DialogDescription>
				</DialogHeader>
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(12rem,1fr)_8rem_9.5rem_9.5rem]">
					<div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
						<Label htmlFor={`${id}-q`}>Buscar</Label>
						<div className="relative">
							<SearchIcon
								aria-hidden="true"
								className="absolute top-2.5 left-2.5 size-4 text-paper-4"
							/>
							<Input
								id={`${id}-q`}
								value={text}
								onChange={(e) => setText(e.target.value)}
								placeholder="Descripción, nota o etiqueta"
								className="pl-8"
								autoComplete="off"
							/>
						</div>
					</div>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-kind`}>Tipo</Label>
						<Select
							value={kind}
							onValueChange={(v) => setKind(v as typeof kind)}
						>
							<SelectTrigger id={`${id}-kind`} className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="all">Todos</SelectItem>
								<SelectItem value="income">Ingresos</SelectItem>
								<SelectItem value="expense">Gastos</SelectItem>
							</SelectContent>
						</Select>
					</div>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-from`}>Desde</Label>
						<Input
							id={`${id}-from`}
							type="date"
							value={from}
							max={to || undefined}
							onChange={(e) => setFrom(e.target.value)}
						/>
					</div>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-to`}>Hasta</Label>
						<Input
							id={`${id}-to`}
							type="date"
							value={to}
							min={from || undefined}
							onChange={(e) => setTo(e.target.value)}
						/>
					</div>
				</div>

				<div role="alert" aria-live="polite">
					{error ? <FieldMessage id={`${id}-err`} error={error} /> : null}
				</div>

				{picker.error ? (
					<ErrorNotice error={picker.error} onRetry={() => picker.refetch()} />
				) : picker.isLoading ? (
					<div
						className="flex flex-col gap-2"
						role="status"
						aria-label="Cargando transacciones"
					>
						{[0, 1, 2].map((i) => (
							<Skeleton key={i} className="h-10 w-full" />
						))}
					</div>
				) : candidates.length === 0 ? (
					<p className="border border-rule p-4 text-paper-3">
						Ninguna transacción coincide. Prueba con otras fechas o regístrala
						antes en Finanzas.
					</p>
				) : (
					<ul
						className={cn("flex flex-col", picker.isFetching && "opacity-70")}
						aria-label="Transacciones"
					>
						{candidates.map((tx) => {
							const already = linkedIds.has(tx.id);
							const amounts = debitAmounts(tx)
								.map(
									(m) =>
										`${formatAmount(
											tx.kind === "expense" ? `-${m.amount}` : m.amount,
											{
												scale: scaleOf(m.currency, m.amount),
												signDisplay:
													tx.kind === "income" || tx.kind === "expense"
														? "exceptZero"
														: "auto",
											},
										)} ${m.currency}`,
								)
								.join(" · ");
							return (
								<li
									key={tx.id}
									className="flex items-center gap-3 border-b border-rule-soft py-2.5"
								>
									<div className="flex min-w-0 flex-1 flex-col">
										<span className="truncate font-semibold">
											{transactionTitle(tx, (kind) => KIND_LABEL[kind] ?? kind)}
										</span>
										<span className="text-[12px] text-paper-4">
											{KIND_LABEL[tx.kind] ?? tx.kind} ·{" "}
											{formatWhen(tx.occurred_at, timeZone)}
										</span>
									</div>
									<span
										className={cn(
											"tabular font-semibold whitespace-nowrap",
											tx.kind === "income"
												? "text-ink-verde"
												: tx.kind === "expense"
													? "text-ink-fucsia"
													: "text-paper-2",
										)}
									>
										{amounts}
									</span>
									<Button
										size="sm"
										variant={already ? "ghost" : "outline"}
										disabled={already || link.isPending}
										onClick={() => choose(tx)}
										aria-label={
											already
												? `«${transactionTitle(tx, (kind) => KIND_LABEL[kind] ?? kind)}» ya está vinculada`
												: `Vincular «${transactionTitle(tx, (kind) => KIND_LABEL[kind] ?? kind)}»`
										}
									>
										{already ? "Vinculada" : "Vincular"}
									</Button>
								</li>
							);
						})}
					</ul>
				)}
				<p className="text-[12px] text-paper-4">
					Ingresos y gastos vigentes del periodo, los 100 más recientes. Las
					transferencias y aperturas no cuentan en la rentabilidad.
				</p>
			</DialogContent>
		</Dialog>
	);
}

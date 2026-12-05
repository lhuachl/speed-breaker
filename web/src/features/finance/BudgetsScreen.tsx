import { PencilIcon, Trash2Icon } from "lucide-react";
import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FormError } from "@/components/states/FormError";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { describeError } from "@/lib/errors";
import { addDays, localDate } from "@/lib/time";
import { BudgetMeter } from "./components/BudgetMeter";
import {
	FinanceFrame,
	ReadOnlyNotice,
	ScreenTitle,
} from "./components/FinanceFrame";
import { CurrencySelect, describedBy, Field } from "./components/fields";
import { useMoney } from "./components/money";
import { checkAmount } from "./decimal";
import {
	type Budget,
	type BudgetStatus,
	useBudgetStatuses,
	useBudgets,
	useCategories,
	useCreateBudget,
	useDeleteBudget,
	useUpdateBudget,
} from "./hooks";
import { type BudgetPeriod, PERIOD_LABELS } from "./labels";
import { periodRange } from "./period";
import { financeRoutes } from "./routes";

/** Presupuestos: un tope por categoría de gastos, periodo y divisa, con su estado. */
function BudgetsScreen({ ws }: { ws: string }) {
	return (
		<FinanceFrame ws={ws} section="presupuestos">
			{({ timeZone, writable }) => (
				<Budgets ws={ws} timeZone={timeZone} writable={writable} />
			)}
		</FinanceFrame>
	);
}

function Budgets({
	ws,
	timeZone,
	writable,
}: {
	ws: string;
	timeZone: string;
	writable: boolean;
}) {
	const id = useId();
	const budgets = useBudgets(ws);
	const list = budgets.data ?? [];
	const statuses = useBudgetStatuses(ws, list);
	const categories = useCategories(ws);
	const names = new Map((categories.data ?? []).map((c) => [c.id, c.name]));

	return (
		<div className="grid gap-x-10 gap-y-8 p-4 sm:p-7 xl:grid-cols-[1.4fr_1fr]">
			<div className="flex min-w-0 flex-col gap-6">
				<ScreenTitle
					title="Presupuestos"
					aside={`Periodos en días de ${timeZone.replaceAll("_", " ")}. Cuenta el gasto neto de la categoría en la divisa del presupuesto.`}
				/>
				{!writable ? <ReadOnlyNotice /> : null}
				{budgets.isLoading ? (
					<Skeleton className="h-40 w-full" />
				) : budgets.error ? (
					<ErrorNotice
						error={budgets.error}
						scope="finance.read"
						onRetry={() => budgets.refetch()}
					/>
				) : list.length === 0 ? (
					<p className="max-w-[60ch] text-paper-3">
						Sin presupuestos. Un presupuesto pone un tope a una categoría de
						gastos por semana, mes o año, y aquí ves cuánto queda.
					</p>
				) : (
					<ul className="flex flex-col">
						{list.map((budget, index) => (
							<BudgetRow
								key={budget.id}
								ws={ws}
								budget={budget}
								status={statuses[index]?.data}
								statusError={statuses[index]?.error ?? null}
								onRetry={() => void statuses[index]?.refetch()}
								name={names.get(budget.category_id) ?? "Categoría borrada"}
								timeZone={timeZone}
								writable={writable}
							/>
						))}
					</ul>
				)}
			</div>
			{writable ? (
				<section
					aria-labelledby={`${id}-new`}
					className="h-fit border border-rule p-[18px]"
				>
					<h2
						id={`${id}-new`}
						className="display mb-4 text-[30px] leading-none"
					>
						Nuevo presupuesto
					</h2>
					<BudgetForm ws={ws} />
				</section>
			) : null}
		</div>
	);
}

function BudgetRow({
	ws,
	budget,
	status,
	statusError,
	onRetry,
	name,
	timeZone,
	writable,
}: {
	ws: string;
	budget: Budget;
	status: BudgetStatus | undefined;
	statusError: unknown;
	onRetry: () => void;
	name: string;
	timeZone: string;
	writable: boolean;
}) {
	const id = useId();
	const { format, scaleOf } = useMoney(ws);
	const update = useUpdateBudget(ws);
	const remove = useDeleteBudget(ws);
	const [editing, setEditing] = useState(false);
	const [amount, setAmount] = useState(budget.amount);
	const [localError, setLocalError] = useState<string | undefined>();
	const apiError = update.error
		? describeError(update.error, "finance.budget.save")
		: null;
	const removeError = remove.error
		? describeError(remove.error, "finance.budget.delete")
		: null;

	const save = (event: SubmitEvent) => {
		event.preventDefault();
		const check = checkAmount(amount, scaleOf(budget.currency, budget.amount));
		if (!check.ok) {
			setLocalError(check.message);
			return;
		}
		setLocalError(undefined);
		update.mutate(
			{ id: budget.id, amount: check.value },
			{
				onSuccess: () => {
					setEditing(false);
					toast.success("Presupuesto actualizado.");
				},
			},
		);
	};

	const ledgerLink = status
		? financeRoutes.ledger(ws, {
				category: budget.category_id,
				kind: "expense",
				from: localDate(new Date(status.period_start), timeZone),
				to: addDays(localDate(new Date(status.period_end), timeZone), -1),
			})
		: financeRoutes.ledger(ws, { category: budget.category_id });

	return (
		<li
			className="flex flex-col gap-3 border-b border-rule py-5"
			data-testid="budget-row"
		>
			<div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
				<h2 className="text-lg font-semibold">{name}</h2>
				<p className="text-[13px] text-paper-3">
					{PERIOD_LABELS[budget.period]} ·{" "}
					{format(budget.amount, budget.currency)} {budget.currency}
					{status
						? ` · ${periodRange(status.period_start, status.period_end, status.timezone)}`
						: ""}
				</p>
			</div>
			{status ? (
				<BudgetMeter status={status} format={format} />
			) : statusError ? (
				<ErrorNotice error={statusError} onRetry={onRetry} />
			) : (
				<Skeleton className="h-8 w-full" />
			)}
			<div className="flex flex-wrap items-center gap-2">
				<a
					href={ledgerLink}
					className="text-[13px] font-semibold text-paper-2 underline hover:text-paper"
				>
					Ver los gastos del periodo
				</a>
				{writable ? (
					<>
						<Button
							variant="ghost"
							size="sm"
							className="ml-auto"
							onClick={() => setEditing((v) => !v)}
							aria-expanded={editing}
						>
							<PencilIcon aria-hidden="true" />
							Cambiar importe
						</Button>
						<AlertDialog>
							<AlertDialogTrigger asChild>
								<Button variant="ghost" size="sm">
									<Trash2Icon aria-hidden="true" />
									Borrar
								</Button>
							</AlertDialogTrigger>
							<AlertDialogContent>
								<AlertDialogHeader>
									<AlertDialogTitle>
										Borrar el presupuesto de «{name}»
									</AlertDialogTitle>
									<AlertDialogDescription>
										Los gastos no cambian: solo desaparece el tope. Puedes
										crearlo de nuevo cuando quieras.
									</AlertDialogDescription>
								</AlertDialogHeader>
								<AlertDialogFooter>
									<AlertDialogCancel>Cancelar</AlertDialogCancel>
									<Button
										variant="destructive"
										disabled={remove.isPending}
										onClick={() =>
											remove.mutate(budget.id, {
												onSuccess: () => toast.success("Presupuesto borrado."),
											})
										}
									>
										Borrar presupuesto
									</Button>
								</AlertDialogFooter>
							</AlertDialogContent>
						</AlertDialog>
					</>
				) : null}
			</div>
			{editing ? (
				<form
					onSubmit={save}
					noValidate
					className="flex flex-wrap items-end gap-2"
				>
					<Field
						id={`${id}-amount`}
						label={`Importe por periodo (${budget.currency})`}
						error={localError ?? apiError?.fields.amount}
						className="min-w-[200px] flex-1"
					>
						<Input
							{...describedBy(
								`${id}-amount`,
								localError ?? apiError?.fields.amount,
							)}
							value={amount}
							onChange={(e) => setAmount(e.target.value)}
							inputMode="decimal"
							className="tabular"
						/>
					</Field>
					<Button type="submit" variant="outline" disabled={update.isPending}>
						Guardar
					</Button>
				</form>
			) : null}
			<FormError
				error={
					apiError && Object.keys(apiError.fields).length === 0
						? apiError
						: null
				}
			/>
			<FormError error={removeError} />
		</li>
	);
}

function BudgetForm({ ws }: { ws: string }) {
	const id = useId();
	const categories = useCategories(ws);
	const { currencies } = useMoney(ws);
	const create = useCreateBudget(ws);
	const [categoryId, setCategoryId] = useState("");
	const [period, setPeriod] = useState<BudgetPeriod>("monthly");
	const [currency, setCurrency] = useState("");
	const [amount, setAmount] = useState("");
	const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
	const apiError = create.error
		? describeError(create.error, "finance.budget.save")
		: null;
	const fieldError = (field: string) =>
		localErrors[field] ?? apiError?.fields[field];
	const expense = (categories.data ?? []).filter((c) => c.kind === "expense");

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const errors: Record<string, string> = {};
		if (!categoryId) errors.category_id = "Elige una categoría de gastos.";
		if (!currency) errors.currency = "Elige la divisa.";
		const check = checkAmount(
			amount,
			currency ? currencies.byCode.get(currency)?.scale : undefined,
		);
		if (!check.ok) errors.amount = check.message;
		setLocalErrors(errors);
		if (Object.keys(errors).length > 0 || !check.ok) return;
		create.mutate(
			{ category_id: categoryId, period, currency, amount: check.value },
			{
				onSuccess: () => {
					setAmount("");
					setCategoryId("");
					toast.success("Presupuesto creado.");
				},
			},
		);
	};

	if (categories.isSuccess && expense.length === 0) {
		return (
			<div className="flex flex-col items-start gap-3">
				<p className="text-[13px] text-paper-3">
					Un presupuesto se pone sobre una categoría de gastos, y aún no hay
					ninguna.
				</p>
				<Button asChild size="sm" variant="outline">
					<a href={financeRoutes.categories(ws)}>Crear categorías</a>
				</Button>
			</div>
		);
	}

	return (
		<form onSubmit={submit} noValidate className="flex flex-col gap-4">
			<Field
				id={`${id}-cat`}
				label="Categoría de gastos"
				error={fieldError("category_id")}
			>
				<Select value={categoryId} onValueChange={setCategoryId}>
					<SelectTrigger
						className="w-full"
						{...describedBy(`${id}-cat`, fieldError("category_id"))}
					>
						<SelectValue placeholder="Elegir categoría" />
					</SelectTrigger>
					<SelectContent>
						{expense.map((c) => (
							<SelectItem key={c.id} value={c.id}>
								{c.name}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</Field>
			<div className="grid gap-4 sm:grid-cols-2">
				<Field id={`${id}-period`} label="Periodo" error={fieldError("period")}>
					<Select
						value={period}
						onValueChange={(v) => setPeriod(v as BudgetPeriod)}
					>
						<SelectTrigger
							className="w-full"
							{...describedBy(`${id}-period`, fieldError("period"))}
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{Object.entries(PERIOD_LABELS).map(([value, label]) => (
								<SelectItem key={value} value={value}>
									{label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</Field>
				<Field
					id={`${id}-currency`}
					label="Divisa"
					error={fieldError("currency")}
				>
					<CurrencySelect
						id={`${id}-currency`}
						value={currency}
						onChange={setCurrency}
						currencies={currencies.data ?? []}
						error={fieldError("currency")}
					/>
				</Field>
			</div>
			<Field
				id={`${id}-amount`}
				label="Tope por periodo"
				error={fieldError("amount")}
			>
				<div className="flex items-center gap-2">
					<Input
						{...describedBy(`${id}-amount`, fieldError("amount"))}
						value={amount}
						onChange={(e) => setAmount(e.target.value)}
						inputMode="decimal"
						placeholder="p. ej. 300,00"
						className="tabular"
						autoComplete="off"
					/>
					<span className="w-12 shrink-0 text-sm font-semibold text-paper-3">
						{currency}
					</span>
				</div>
			</Field>
			<FormError
				error={
					apiError && Object.keys(apiError.fields).length === 0
						? apiError
						: null
				}
			/>
			<Button
				type="submit"
				size="lg"
				disabled={create.isPending}
				className="self-start"
			>
				{create.isPending ? "Creando…" : "Crear presupuesto"}
			</Button>
		</form>
	);
}

export default island(BudgetsScreen);

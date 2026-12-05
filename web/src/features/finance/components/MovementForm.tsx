import {
	ArrowDownLeftIcon,
	ArrowLeftRightIcon,
	ArrowUpRightIcon,
	CheckIcon,
	RepeatIcon,
} from "lucide-react";
import { type SubmitEvent, useId, useMemo, useState } from "react";
import { FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/lib/errors";
import { formatAmount } from "@/lib/money";
import { exchangePreview } from "../decimal";
import {
	type Account,
	moneyCalls,
	type Transaction,
	useAccounts,
	useCategories,
	useExchangeRates,
	useInvalidateFinance,
} from "../hooks";
import { useIdempotentMutation } from "../idempotency";
import { TRANSACTION_KIND_LABELS } from "../labels";
import { summarizeMovement } from "../movement";
import { shortDate } from "../period";
import { financeRoutes, type MovementTab } from "../routes";
import {
	type MovementBody,
	type MovementValues,
	validateMovement,
} from "../validation";
import { AccountSelect, describedBy, Field } from "./fields";
import { MoneyText, useMoney } from "./money";

const NONE = "__none__";

const TABS: {
	id: MovementTab;
	label: string;
	icon: typeof RepeatIcon;
	scope: string;
}[] = [
	{
		id: "ingreso",
		label: "Ingreso",
		icon: ArrowDownLeftIcon,
		scope: "finance.transaction.create",
	},
	{
		id: "gasto",
		label: "Gasto",
		icon: ArrowUpRightIcon,
		scope: "finance.transaction.create",
	},
	{
		id: "transferencia",
		label: "Transferencia",
		icon: ArrowLeftRightIcon,
		scope: "finance.transfer",
	},
	{
		id: "cambio",
		label: "Cambio de divisa",
		icon: RepeatIcon,
		scope: "finance.exchange",
	},
];

const SUBMIT: Record<MovementTab, string> = {
	ingreso: "Registrar ingreso",
	gasto: "Registrar gasto",
	transferencia: "Registrar transferencia",
	cambio: "Registrar cambio",
};

export function isMovementTab(value: string | undefined): value is MovementTab {
	return (
		value === "ingreso" ||
		value === "gasto" ||
		value === "transferencia" ||
		value === "cambio"
	);
}

interface MovementFormProps {
	ws: string;
	today: string;
	timeZone: string;
	initialTab: MovementTab;
	initialAccount?: string | undefined;
	onTabChange?: (tab: MovementTab) => void;
}

/**
 * Un formulario, cuatro pestañas: Ingreso, Gasto, Transferencia y Cambio de
 * divisa. Cada envío lleva una `Idempotency-Key` nueva por intento (la misma
 * si se reintenta igual) y un doble clic solo registra uno.
 */
export function MovementForm({
	ws,
	today,
	timeZone,
	initialTab,
	initialAccount,
	onTabChange,
}: MovementFormProps) {
	const id = useId();
	const [tab, setTab] = useState<MovementTab>(initialTab);
	const accounts = useAccounts(ws);
	const categories = useCategories(ws);
	const rates = useExchangeRates(ws);
	const { format, scaleOf, currencies } = useMoney(ws);
	const invalidate = useInvalidateFinance(ws);

	const open = useMemo(
		() => (accounts.data ?? []).filter((a) => !a.archived_at),
		[accounts.data],
	);
	const byId = useMemo(() => new Map(open.map((a) => [a.id, a])), [open]);
	const [values, setValues] = useState<MovementValues>({
		accountId: initialAccount && byId.has(initialAccount) ? initialAccount : "",
		toAccountId: "",
		amount: "",
		rate: "",
		categoryId: "",
		date: today,
		description: "",
		note: "",
		tags: "",
	});
	// La cuenta de la URL llega antes que la lista de cuentas: se aplica al cargar.
	const accountId =
		values.accountId ||
		(initialAccount && byId.has(initialAccount) ? initialAccount : "");
	const set = (field: keyof MovementValues) => (value: string) =>
		setValues((current) => ({ ...current, [field]: value }));
	const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
	const [done, setDone] = useState<{
		tab: MovementTab;
		tx: Transaction;
	} | null>(null);

	const mutation = useIdempotentMutation<MovementBody, Transaction>({
		mutationFn: (request, key) => {
			switch (request.tab) {
				case "ingreso":
				case "gasto":
					return moneyCalls.createTransaction(ws, request.body, key);
				case "transferencia":
					return moneyCalls.createTransfer(ws, request.body, key);
				case "cambio":
					return moneyCalls.createExchange(ws, request.body, key);
			}
		},
		onSuccess: async (tx, request) => {
			setDone({ tab: request.tab, tx });
			setValues((current) => ({
				...current,
				amount: "",
				description: "",
				note: "",
				tags: "",
			}));
			await invalidate();
		},
	});

	const scope =
		TABS.find((t) => t.id === tab)?.scope ?? "finance.transaction.create";
	const apiError = mutation.error ? describeError(mutation.error, scope) : null;
	const fieldError = (field: string) =>
		localErrors[field] ?? apiError?.fields[field];
	const general =
		apiError && Object.keys(apiError.fields).length === 0 ? apiError : null;

	const from = byId.get(accountId);
	const to = byId.get(values.toAccountId);
	const fromScale = from ? scaleOf(from.currency) : undefined;

	const changeTab = (next: string) => {
		if (!isMovementTab(next)) return;
		setTab(next);
		setLocalErrors({});
		mutation.reset();
		setValues((current) => ({ ...current, categoryId: "", toAccountId: "" }));
		onTabChange?.(next);
	};

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setDone(null);
		const result = validateMovement(
			tab,
			{ ...values, accountId },
			{
				accounts: byId,
				scaleOf: (code) => currencies.byCode.get(code)?.scale,
				today,
				timeZone,
			},
		);
		if (!result.ok) {
			setLocalErrors(result.errors);
			return;
		}
		setLocalErrors({});
		void mutation.submit(result.value);
	};

	if (accounts.isSuccess && open.length === 0) {
		return (
			<div className="flex max-w-[60ch] flex-col items-start gap-3 border border-rule p-5">
				<p className="font-semibold">Primero, una cuenta.</p>
				<p className="text-[13px] text-paper-3">
					Todo movimiento sale de una cuenta o entra en ella. Crea la primera
					con su divisa y vuelve aquí.
				</p>
				<Button asChild size="sm">
					<a href={financeRoutes.accounts(ws)}>Crear una cuenta</a>
				</Button>
			</div>
		);
	}

	const toOptions = open.filter((a) => {
		if (!from || a.id === from.id) return false;
		return tab === "transferencia"
			? a.currency === from.currency
			: a.currency !== from.currency;
	});
	const categoryKind = tab === "ingreso" ? "income" : "expense";
	const categoryOptions = (categories.data ?? []).filter(
		(c) => c.kind === categoryKind,
	);

	const amountId = `${id}-amount`;
	const amountField = tab === "cambio" ? "from_amount" : "amount";

	return (
		<Tabs value={tab} onValueChange={changeTab}>
			<TabsList
				aria-label="Tipo de movimiento"
				className="grid w-full grid-cols-2 sm:inline-flex sm:w-fit"
			>
				{TABS.map((t) => (
					<TabsTrigger key={t.id} value={t.id} className="flex-1 sm:flex-none">
						<t.icon aria-hidden="true" />
						{t.label}
					</TabsTrigger>
				))}
			</TabsList>
			{TABS.map((t) => (
				<TabsContent key={t.id} value={t.id}>
					<p className="mb-5 max-w-[68ch] text-[13px] text-paper-3">
						{TAB_HINTS[t.id]}
					</p>
				</TabsContent>
			))}

			<form
				onSubmit={submit}
				noValidate
				className="flex max-w-[720px] flex-col gap-5"
				aria-label={SUBMIT[tab]}
			>
				<div className="grid gap-4 sm:grid-cols-2">
					<Field
						id={`${id}-from`}
						label={
							tab === "ingreso"
								? "Cuenta que recibe"
								: tab === "gasto"
									? "Cuenta que paga"
									: "Desde la cuenta"
						}
						error={fieldError(
							tab === "ingreso" || tab === "gasto"
								? "account_id"
								: "from_account_id",
						)}
					>
						<AccountSelect
							id={`${id}-from`}
							value={accountId}
							onChange={(value) =>
								setValues((current) => ({
									...current,
									accountId: value,
									toAccountId: "",
								}))
							}
							accounts={open}
							error={fieldError(
								tab === "ingreso" || tab === "gasto"
									? "account_id"
									: "from_account_id",
							)}
						/>
					</Field>
					{tab === "transferencia" || tab === "cambio" ? (
						<Field
							id={`${id}-to`}
							label="Hacia la cuenta"
							error={fieldError("to_account_id")}
							hint={
								!from
									? "Elige primero la cuenta de origen."
									: toOptions.length === 0
										? tab === "transferencia"
											? `No hay otra cuenta en ${from.currency}.`
											: `No hay cuentas en otra divisa que ${from.currency}.`
										: tab === "transferencia"
											? `Solo cuentas en ${from.currency}.`
											: `Cuentas en otra divisa que ${from.currency}.`
							}
						>
							<AccountSelect
								id={`${id}-to`}
								value={values.toAccountId}
								onChange={set("toAccountId")}
								accounts={toOptions}
								error={fieldError("to_account_id")}
								placeholder="Elegir destino"
							/>
						</Field>
					) : (
						<Field
							id={`${id}-category`}
							label="Categoría (opcional)"
							error={fieldError("category_id")}
							hint={
								categoryOptions.length === 0
									? "Aún no hay categorías de este tipo: créalas en Categorías."
									: undefined
							}
						>
							<Select
								value={values.categoryId || NONE}
								onValueChange={(v) => set("categoryId")(v === NONE ? "" : v)}
							>
								<SelectTrigger
									className="w-full"
									{...describedBy(`${id}-category`, fieldError("category_id"))}
								>
									<SelectValue placeholder="Sin categoría" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value={NONE}>Sin categoría</SelectItem>
									{categoryOptions.map((c) => (
										<SelectItem key={c.id} value={c.id}>
											{c.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Field>
					)}
				</div>

				<div className="grid gap-4 sm:grid-cols-2">
					<Field
						id={amountId}
						label={tab === "cambio" ? "Importe que sale" : "Importe"}
						error={fieldError(amountField)}
						hint={
							from
								? `En ${from.currency}, hasta ${fromScale} decimales.`
								: undefined
						}
					>
						<div className="flex items-center gap-2">
							<Input
								{...describedBy(amountId, fieldError(amountField))}
								value={values.amount}
								onChange={(e) => set("amount")(e.target.value)}
								inputMode="decimal"
								placeholder="p. ej. 250,00"
								autoComplete="off"
								className="tabular h-11 text-lg font-semibold"
							/>
							<span className="w-14 shrink-0 text-sm font-semibold text-paper-3">
								{from?.currency}
							</span>
						</div>
					</Field>
					{tab === "cambio" ? (
						<RateField
							id={`${id}-rate`}
							value={values.rate}
							onChange={set("rate")}
							error={fieldError("fx_rate")}
							from={from}
							to={to}
							suggestion={
								from && to
									? (rates.data ?? [])
											.filter(
												(r) =>
													r.base === from.currency &&
													r.quote === to.currency &&
													new Date(r.valid_at) <= new Date(),
											)
											.sort((a, b) => b.valid_at.localeCompare(a.valid_at))[0]
									: undefined
							}
							timeZone={timeZone}
						/>
					) : (
						<Field
							id={`${id}-date`}
							label="Fecha"
							error={fieldError("occurred_at")}
							hint={`Día en ${timeZone.replaceAll("_", " ")}.`}
						>
							<Input
								{...describedBy(`${id}-date`, fieldError("occurred_at"))}
								type="date"
								value={values.date}
								max={today}
								onChange={(e) => set("date")(e.target.value)}
							/>
						</Field>
					)}
				</div>

				{tab === "cambio" ? (
					<>
						<ExchangePreview
							amount={values.amount}
							rate={values.rate}
							from={from}
							to={to}
							toScale={to ? scaleOf(to.currency) : undefined}
						/>
						<Field
							id={`${id}-date`}
							label="Fecha"
							error={fieldError("occurred_at")}
							hint={`Día en ${timeZone.replaceAll("_", " ")}.`}
							className="sm:max-w-[calc(50%-0.5rem)]"
						>
							<Input
								{...describedBy(`${id}-date`, fieldError("occurred_at"))}
								type="date"
								value={values.date}
								max={today}
								onChange={(e) => set("date")(e.target.value)}
							/>
						</Field>
					</>
				) : null}

				<Field
					id={`${id}-desc`}
					label="Descripción"
					error={fieldError("description")}
				>
					<Input
						{...describedBy(`${id}-desc`, fieldError("description"))}
						value={values.description}
						onChange={(e) => set("description")(e.target.value)}
						maxLength={200}
						placeholder={PLACEHOLDERS[tab]}
						autoComplete="off"
					/>
				</Field>
				<div className="grid gap-4 sm:grid-cols-2">
					<Field
						id={`${id}-tags`}
						label="Etiquetas"
						error={fieldError("tags")}
						hint="Separadas por comas."
					>
						<Input
							{...describedBy(`${id}-tags`, fieldError("tags"))}
							value={values.tags}
							onChange={(e) => set("tags")(e.target.value)}
							autoComplete="off"
						/>
					</Field>
					<Field id={`${id}-note`} label="Nota" error={fieldError("note")}>
						<Textarea
							{...describedBy(`${id}-note`, fieldError("note"))}
							value={values.note}
							onChange={(e) => set("note")(e.target.value)}
							maxLength={2000}
							className="min-h-9"
						/>
					</Field>
				</div>

				<FormError error={general} />

				<div className="flex flex-wrap items-center gap-4">
					<Button type="submit" size="lg" disabled={mutation.isPending}>
						{mutation.isPending ? "Registrando…" : SUBMIT[tab]}
					</Button>
					<a
						href={financeRoutes.ledger(ws)}
						className="text-[13px] font-semibold text-paper-2 underline hover:text-paper"
					>
						Ver movimientos
					</a>
				</div>

				{done ? (
					<Done ws={ws} done={done} accounts={byId} format={format} />
				) : null}
			</form>
		</Tabs>
	);
}

const TAB_HINTS: Record<MovementTab, string> = {
	ingreso: "Dinero que entra en una cuenta: un cobro, una factura pagada.",
	gasto:
		"Dinero que sale de una cuenta. Con tarjeta de crédito, sube su deuda.",
	transferencia:
		"Mover dinero entre dos cuentas de la misma divisa. No es ingreso ni gasto: el patrimonio no cambia.",
	cambio:
		"Cambiar dinero de una divisa a otra con el tipo que te aplicaron. La API calcula el importe de destino.",
};

const PLACEHOLDERS: Record<MovementTab, string> = {
	ingreso: "p. ej. Anticipo de diseño",
	gasto: "p. ej. Hosting anual",
	transferencia: "p. ej. Ahorro del mes",
	cambio: "p. ej. Dólares para el viaje",
};

function RateField({
	id,
	value,
	onChange,
	error,
	from,
	to,
	suggestion,
	timeZone,
}: {
	id: string;
	value: string;
	onChange: (value: string) => void;
	error: string | undefined;
	from: Account | undefined;
	to: Account | undefined;
	suggestion: { rate: string; valid_at: string } | undefined;
	timeZone: string;
}) {
	return (
		<Field
			id={id}
			label={
				from && to
					? `Tipo: 1 ${from.currency} = ? ${to.currency}`
					: "Tipo de cambio"
			}
			error={error}
			hint={
				from && to
					? `Unidades de ${to.currency} por cada ${from.currency}.`
					: "Elige las dos cuentas."
			}
		>
			<Input
				{...describedBy(id, error)}
				value={value}
				onChange={(e) => onChange(e.target.value)}
				inputMode="decimal"
				placeholder={
					suggestion ? `p. ej. ${formatAmount(suggestion.rate)}` : "p. ej. 6,96"
				}
				autoComplete="off"
				className="tabular h-11 text-lg font-semibold"
			/>
			{suggestion && from && to ? (
				<button
					type="button"
					onClick={() => onChange(suggestion.rate)}
					className="w-fit text-left text-[12px] font-semibold text-paper-2 underline hover:text-paper"
				>
					Usar el tipo registrado: 1 {from.currency} ={" "}
					{formatAmount(suggestion.rate)} {to.currency} (desde{" "}
					{shortDate(suggestion.valid_at, timeZone)})
				</button>
			) : null}
		</Field>
	);
}

/**
 * Vista previa del importe de destino: `importe × tipo` con aritmética
 * decimal exacta y redondeado a la escala de la divisa destino, como la API.
 * Es solo una vista previa: el importe registrado lo calcula la API.
 */
function ExchangePreview({
	amount,
	rate,
	from,
	to,
	toScale,
}: {
	amount: string;
	rate: string;
	from: Account | undefined;
	to: Account | undefined;
	toScale: number | undefined;
}) {
	const normal = (text: string) => text.trim().replace(",", ".");
	const preview =
		from && to && toScale !== undefined
			? exchangePreview(normal(amount), normal(rate), toScale)
			: null;
	return (
		<div
			className="flex flex-col gap-1 border border-dashed border-field px-4 py-3"
			aria-live="polite"
			data-testid="exchange-preview"
		>
			<p className="label-caps">Vista previa</p>
			{preview && from && to ? (
				<p className="tabular text-[15px]">
					{formatAmount(normal(amount))} {from.currency} ×{" "}
					{formatAmount(normal(rate))} ={" "}
					<strong className="display text-[28px] leading-none font-normal text-ink-cian">
						{formatAmount(preview, { scale: toScale })} {to.currency}
					</strong>
				</p>
			) : (
				<p className="text-[13px] text-paper-3">
					Importe que entra = importe que sale × tipo, redondeado a los
					decimales de la divisa de destino.
				</p>
			)}
			<p className="text-[12px] text-paper-4">
				El importe definitivo lo calcula y registra la API con este mismo tipo.
			</p>
		</div>
	);
}

function Done({
	ws,
	done,
	accounts,
	format,
}: {
	ws: string;
	done: { tab: MovementTab; tx: Transaction };
	accounts: Map<string, Account>;
	format: (amount: string, currency: string, sign?: 1 | -1) => string;
}) {
	const summary = summarizeMovement(done.tx);
	const name = (id: string) => accounts.get(id)?.name ?? "la cuenta";
	return (
		<div
			role="status"
			className="flex flex-col gap-2 border border-ink-verde/70 p-4"
			data-testid="movement-done"
		>
			<p className="flex items-center gap-2 font-semibold">
				<CheckIcon aria-hidden="true" className="size-4 text-ink-verde" />
				{TRANSACTION_KIND_LABELS[done.tx.kind]}{" "}
				{done.tx.kind === "transfer" ? "registrada" : "registrado"}
			</p>
			<p className="flex flex-wrap items-center gap-x-2 text-[13px] text-paper-2">
				{summary.result ? (
					<>
						<MoneyText
							text={format(
								summary.result.amount,
								summary.result.currency,
								summary.result.sign,
							)}
							currency={summary.result.currency}
							tone={summary.result.sign < 0 ? "expense" : "income"}
						/>
						{summary.in[0]
							? `en ${name(summary.in[0].accountId)}`
							: summary.out[0]
								? `desde ${name(summary.out[0].accountId)}`
								: ""}
					</>
				) : (
					<>
						Salieron{" "}
						{summary.out.map((f) => (
							<MoneyText
								key={f.accountId}
								text={format(f.amount, f.currency)}
								currency={f.currency}
								tone="neutral"
							/>
						))}{" "}
						de {summary.out.map((f) => name(f.accountId)).join(", ")} y entraron{" "}
						{summary.in.map((f) => (
							<MoneyText
								key={f.accountId}
								text={format(f.amount, f.currency)}
								currency={f.currency}
								tone="neutral"
							/>
						))}{" "}
						en {summary.in.map((f) => name(f.accountId)).join(", ")}.
					</>
				)}
			</p>
			<a
				href={financeRoutes.transaction(ws, done.tx.id)}
				className="w-fit text-[13px] font-semibold text-paper underline"
			>
				Ver en movimientos
			</a>
		</div>
	);
}

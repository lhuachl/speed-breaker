import { type SubmitEvent, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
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
import { Skeleton } from "@/components/ui/skeleton";
import { type Currency, useCurrencies } from "@/hooks/use-currencies";
import { useMounted } from "@/hooks/use-mounted";
import { describeError } from "@/lib/errors";
import { formatAmount } from "@/lib/money";
import { startOfLocalDay, todayIn } from "@/lib/time";
import {
	FinanceFrame,
	ReadOnlyNotice,
	ScreenTitle,
} from "./components/FinanceFrame";
import { CurrencySelect, describedBy, Field } from "./components/fields";
import { checkAmount } from "./decimal";
import { useCreateCurrency, useCreateRate, useExchangeRates } from "./hooks";
import { CURRENCY_KIND_LABELS, type CurrencyKind } from "./labels";
import { shortDate } from "./period";
import { useSearchState } from "./url";

/** Divisas (catálogo global y propias) y tipos de cambio registrados. */
function CurrenciesScreen({ ws }: { ws: string }) {
	return (
		<FinanceFrame ws={ws} section="divisas">
			{({ timeZone, writable }) => (
				<Currencies ws={ws} timeZone={timeZone} writable={writable} />
			)}
		</FinanceFrame>
	);
}

function Currencies({
	ws,
	timeZone,
	writable,
}: {
	ws: string;
	timeZone: string;
	writable: boolean;
}) {
	const currencies = useCurrencies(ws);
	const rates = useExchangeRates(ws);
	const all = currencies.data ?? [];
	const own = all.filter((c) => c.custom);

	return (
		<div className="flex flex-col gap-10 p-4 sm:p-7">
			<ScreenTitle
				title="Divisas"
				aside="Nunca se suman divisas distintas. Para convertir el patrimonio, registra el tipo de cambio: nunca se adivina."
			/>
			{!writable ? <ReadOnlyNotice /> : null}

			<div className="grid gap-x-10 gap-y-8 xl:grid-cols-[1.3fr_1fr]">
				<section
					aria-labelledby="rates-title"
					className="flex min-w-0 flex-col gap-4"
				>
					<h2 id="rates-title" className="display text-[40px] leading-none">
						Tipos de cambio
					</h2>
					<p className="max-w-[64ch] text-[13px] text-paper-3">
						1 base = tipo × cotizada, vigente desde su fecha hasta el siguiente
						del mismo par. Sirven para los informes; un cambio de divisa lleva
						su propio tipo.
					</p>
					{rates.isLoading ? (
						<Skeleton className="h-32 w-full" />
					) : rates.error ? (
						<ErrorNotice
							error={rates.error}
							scope="finance.read"
							onRetry={() => rates.refetch()}
						/>
					) : (rates.data ?? []).length === 0 ? (
						<p className="text-paper-3">Ningún tipo registrado todavía.</p>
					) : (
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-sm">
								<caption className="sr-only">
									Tipos de cambio registrados
								</caption>
								<thead>
									<tr className="border-b border-rule">
										<th scope="col" className="label-caps py-2 text-left">
											Par
										</th>
										<th scope="col" className="label-caps py-2 text-right">
											Tipo
										</th>
										<th scope="col" className="label-caps py-2 pl-4 text-left">
											Vigente desde
										</th>
									</tr>
								</thead>
								<tbody>
									{[...(rates.data ?? [])]
										.sort((a, b) =>
											`${a.base}${a.quote}${b.valid_at}`.localeCompare(
												`${b.base}${b.quote}${a.valid_at}`,
											),
										)
										.map((rate) => (
											<tr key={rate.id} className="border-b border-rule-soft">
												<td className="py-2 font-semibold">
													{rate.base} <span className="text-paper-4">a</span>{" "}
													{rate.quote}
												</td>
												<td className="tabular py-2 text-right">
													1 {rate.base} = {formatAmount(rate.rate)} {rate.quote}
												</td>
												<td className="py-2 pl-4 text-paper-3">
													{shortDate(rate.valid_at, timeZone)}
												</td>
											</tr>
										))}
								</tbody>
							</table>
						</div>
					)}
				</section>
				{writable ? (
					<section
						aria-labelledby="new-rate-title"
						className="h-fit border border-rule p-[18px]"
					>
						<h2
							id="new-rate-title"
							className="display mb-4 text-[30px] leading-none"
						>
							Registrar un tipo
						</h2>
						<RateForm ws={ws} currencies={all} timeZone={timeZone} />
					</section>
				) : null}
			</div>

			<div className="grid gap-x-10 gap-y-8 xl:grid-cols-[1.3fr_1fr]">
				<section
					aria-labelledby="own-title"
					className="flex min-w-0 flex-col gap-4"
				>
					<h2 id="own-title" className="display text-[40px] leading-none">
						Divisas propias
					</h2>
					{currencies.isLoading ? (
						<Skeleton className="h-24 w-full" />
					) : currencies.error ? (
						<ErrorNotice
							error={currencies.error}
							onRetry={() => currencies.refetch()}
						/>
					) : own.length === 0 ? (
						<p className="max-w-[60ch] text-paper-3">
							Ninguna. Crea divisas para lo que no es dinero ISO: horas (HRS, de
							tipo tiempo, para presupuestos), puntos o una cripto.
						</p>
					) : (
						<CurrencyTable items={own} />
					)}
					<GlobalCatalog items={all.filter((c) => !c.custom)} />
				</section>
				{writable ? (
					<section
						aria-labelledby="new-currency-title"
						className="h-fit border border-rule p-[18px]"
					>
						<h2
							id="new-currency-title"
							className="display mb-4 text-[30px] leading-none"
						>
							Nueva divisa propia
						</h2>
						<CurrencyForm ws={ws} />
					</section>
				) : null}
			</div>
		</div>
	);
}

function CurrencyTable({ items }: { items: Currency[] }) {
	return (
		<div className="overflow-x-auto">
			<table className="w-full border-collapse text-sm">
				<thead>
					<tr className="border-b border-rule">
						<th scope="col" className="label-caps py-2 text-left">
							Código
						</th>
						<th scope="col" className="label-caps py-2 text-left">
							Nombre
						</th>
						<th scope="col" className="label-caps py-2 text-left">
							Clase
						</th>
						<th scope="col" className="label-caps py-2 text-right">
							Decimales
						</th>
					</tr>
				</thead>
				<tbody>
					{items.map((c) => (
						<tr key={c.code} className="border-b border-rule-soft">
							<td className="py-2 font-semibold">{c.code}</td>
							<td className="py-2 text-paper-2">{c.name}</td>
							<td className="py-2 text-paper-3">
								{CURRENCY_KIND_LABELS[c.kind]}
							</td>
							<td className="tabular py-2 text-right">{c.scale}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function GlobalCatalog({ items }: { items: Currency[] }) {
	const id = useId();
	const [query, setQuery] = useState("");
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return items;
		return items.filter(
			(c) =>
				c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
		);
	}, [items, query]);
	return (
		<details className="border-t border-rule pt-4">
			<summary className="w-fit cursor-pointer font-semibold text-paper-2 hover:text-paper">
				Catálogo global ({items.length} divisas)
			</summary>
			<div className="mt-4 flex flex-col gap-3">
				<div className="flex max-w-sm flex-col gap-2">
					<label htmlFor={`${id}-q`} className="text-[13px] text-paper-3">
						Buscar por código o nombre
					</label>
					<Input
						id={`${id}-q`}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="BOB, euro…"
					/>
				</div>
				<div className="max-h-80 overflow-y-auto">
					<CurrencyTable items={filtered} />
				</div>
			</div>
		</details>
	);
}

function RateForm({
	ws,
	currencies,
	timeZone,
}: {
	ws: string;
	currencies: Currency[];
	timeZone: string;
}) {
	const id = useId();
	const mounted = useMounted();
	const [params] = useSearchState();
	const create = useCreateRate(ws);
	const known = (code: string | undefined) =>
		code && currencies.some((c) => c.code === code) ? code : "";
	const [base, setBase] = useState(params.base ?? "");
	const [quote, setQuote] = useState(params.quote ?? "");
	const [rate, setRate] = useState("");
	const today = mounted ? todayIn(timeZone) : "";
	const [day, setDay] = useState("");
	const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
	const apiError = create.error
		? describeError(create.error, "finance.rate.create")
		: null;
	const fieldError = (field: string) =>
		localErrors[field] ?? apiError?.fields[field];
	const usable = currencies.filter((c) => c.kind !== "time");
	const baseValue = known(base) || base;
	const quoteValue = known(quote) || quote;

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const errors: Record<string, string> = {};
		if (!baseValue) errors.base = "Elige la divisa base.";
		if (!quoteValue) errors.quote = "Elige la divisa cotizada.";
		else if (quoteValue === baseValue)
			errors.quote = "Debe ser distinta de la base.";
		const check = checkAmount(rate, 18);
		if (!check.ok)
			errors.rate =
				check.reason === "empty" ? "Escribe el tipo." : check.message;
		const chosenDay = day || today;
		if (chosenDay && today && chosenDay > today)
			errors.valid_at = "La vigencia no puede empezar en el futuro.";
		setLocalErrors(errors);
		if (Object.keys(errors).length > 0 || !check.ok) return;
		create.mutate(
			{
				base: baseValue,
				quote: quoteValue,
				rate: check.value,
				// Hoy: vigente desde ahora. Otro día: desde su medianoche local.
				...(chosenDay && chosenDay !== today
					? { valid_at: startOfLocalDay(chosenDay, timeZone).toISOString() }
					: {}),
			},
			{
				onSuccess: () => {
					setRate("");
					toast.success(`Tipo ${baseValue} a ${quoteValue} registrado.`);
				},
			},
		);
	};

	return (
		<form onSubmit={submit} noValidate className="flex flex-col gap-4">
			<div className="grid grid-cols-2 gap-4">
				<Field
					id={`${id}-base`}
					label="Base (1 unidad)"
					error={fieldError("base")}
				>
					<CurrencySelect
						id={`${id}-base`}
						value={baseValue}
						onChange={setBase}
						currencies={usable}
						error={fieldError("base")}
					/>
				</Field>
				<Field id={`${id}-quote`} label="Cotizada" error={fieldError("quote")}>
					<CurrencySelect
						id={`${id}-quote`}
						value={quoteValue}
						onChange={setQuote}
						currencies={usable}
						error={fieldError("quote")}
					/>
				</Field>
			</div>
			<Field
				id={`${id}-rate`}
				label={
					baseValue && quoteValue ? `1 ${baseValue} = ? ${quoteValue}` : "Tipo"
				}
				error={fieldError("rate")}
				hint="Hasta 18 decimales."
			>
				<Input
					{...describedBy(`${id}-rate`, fieldError("rate"))}
					value={rate}
					onChange={(e) => setRate(e.target.value)}
					inputMode="decimal"
					placeholder="p. ej. 6,96"
					className="tabular"
					autoComplete="off"
				/>
			</Field>
			<Field
				id={`${id}-day`}
				label="Vigente desde"
				error={fieldError("valid_at")}
				hint={`Hoy, desde ahora; otro día, desde su medianoche en ${timeZone.replaceAll("_", " ")}.`}
			>
				<Input
					{...describedBy(`${id}-day`, fieldError("valid_at"))}
					type="date"
					value={day || today}
					max={today}
					onChange={(e) => setDay(e.target.value)}
				/>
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
				{create.isPending ? "Registrando…" : "Registrar tipo"}
			</Button>
		</form>
	);
}

const CODE = /^[A-Z][A-Z0-9_]{2,15}$/;

function CurrencyForm({ ws }: { ws: string }) {
	const id = useId();
	const create = useCreateCurrency(ws);
	const [code, setCode] = useState("");
	const [name, setName] = useState("");
	const [kind, setKind] = useState<CurrencyKind>("time");
	const [scale, setScale] = useState("2");
	const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
	const apiError = create.error
		? describeError(create.error, "finance.currency.create")
		: null;
	const fieldError = (field: string) =>
		localErrors[field] ??
		apiError?.fields[field] ??
		(field === "code" && apiError?.status === 409 ? apiError.title : undefined);

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const errors: Record<string, string> = {};
		const cleanCode = code.trim().toUpperCase();
		if (!CODE.test(cleanCode))
			errors.code =
				"De 3 a 16 caracteres: mayúsculas, cifras o _, empezando por letra.";
		if (!name.trim()) errors.name = "Escribe un nombre.";
		const decimals = Number(scale);
		if (!/^\d{1,2}$/.test(scale) || decimals > 18)
			errors.scale = "De 0 a 18 decimales.";
		setLocalErrors(errors);
		if (Object.keys(errors).length > 0) return;
		create.mutate(
			{ code: cleanCode, name: name.trim(), kind, scale: decimals },
			{
				onSuccess: () => {
					setCode("");
					setName("");
					toast.success(`Divisa ${cleanCode} creada.`);
				},
			},
		);
	};

	return (
		<form onSubmit={submit} noValidate className="flex flex-col gap-4">
			<div className="grid grid-cols-2 gap-4">
				<Field id={`${id}-code`} label="Código" error={fieldError("code")}>
					<Input
						{...describedBy(`${id}-code`, fieldError("code"))}
						value={code}
						onChange={(e) => setCode(e.target.value.toUpperCase())}
						placeholder="p. ej. HRS"
						maxLength={16}
						autoComplete="off"
						className="font-semibold uppercase"
					/>
				</Field>
				<Field id={`${id}-scale`} label="Decimales" error={fieldError("scale")}>
					<Input
						{...describedBy(`${id}-scale`, fieldError("scale"))}
						value={scale}
						onChange={(e) => setScale(e.target.value)}
						inputMode="numeric"
						className="tabular"
					/>
				</Field>
			</div>
			<Field id={`${id}-name`} label="Nombre" error={fieldError("name")}>
				<Input
					{...describedBy(`${id}-name`, fieldError("name"))}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="p. ej. Horas de trabajo"
					maxLength={80}
					autoComplete="off"
				/>
			</Field>
			<Field
				id={`${id}-kind`}
				label="Clase"
				error={fieldError("kind")}
				hint={
					kind === "time"
						? "Tiempo: sirve para presupuestos, no tiene cuentas."
						: kind === "crypto"
							? "Cripto: con cuentas y tipos de cambio como cualquier divisa."
							: "Propia: puntos, vales… con cuentas y tipos de cambio."
				}
			>
				<Select value={kind} onValueChange={(v) => setKind(v as CurrencyKind)}>
					<SelectTrigger
						className="w-full"
						{...describedBy(`${id}-kind`, fieldError("kind"))}
					>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="time">Tiempo</SelectItem>
						<SelectItem value="custom">Propia</SelectItem>
						<SelectItem value="crypto">Cripto</SelectItem>
					</SelectContent>
				</Select>
			</Field>
			<FormError
				error={
					apiError &&
					apiError.status !== 409 &&
					Object.keys(apiError.fields).length === 0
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
				{create.isPending ? "Creando…" : "Crear divisa"}
			</Button>
		</form>
	);
}

export default island(CurrenciesScreen);

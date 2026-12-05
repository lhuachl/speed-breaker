import { type SubmitEvent, useId, useState } from "react";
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
import { describeError } from "@/lib/errors";
import {
	type Account,
	moneyCalls,
	type NewAccount,
	useInvalidateFinance,
} from "../hooks";
import { useIdempotentMutation } from "../idempotency";
import { ACCOUNT_KINDS } from "../labels";
import { validateAccount } from "../validation";
import { CurrencySelect, describedBy, Field } from "./fields";
import { useMoney } from "./money";

const SCOPE = "finance.account.create";

/**
 * Alta de una cuenta: nombre, tipo, divisa y saldo inicial opcional. Crearla
 * con saldo registra una transacción de apertura, así que lleva
 * `Idempotency-Key` como cualquier movimiento.
 */
export function AccountForm({
	ws,
	submitLabel = "Crear cuenta",
	onCreated,
}: {
	ws: string;
	submitLabel?: string;
	onCreated?: (account: Account) => void;
}) {
	const id = useId();
	const { currencies, scaleOf } = useMoney(ws);
	const invalidate = useInvalidateFinance(ws);
	const [name, setName] = useState("");
	const [kind, setKind] = useState("bank");
	const [currency, setCurrency] = useState("");
	const [openingBalance, setOpeningBalance] = useState("");
	const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

	const create = useIdempotentMutation<NewAccount, Account>({
		mutationFn: (body, key) => moneyCalls.createAccount(ws, body, key),
		onSuccess: async (account) => {
			setName("");
			setOpeningBalance("");
			setLocalErrors({});
			await invalidate();
			onCreated?.(account);
		},
	});

	const apiError = create.error ? describeError(create.error, SCOPE) : null;
	const fieldError = (field: string) =>
		localErrors[field] ?? apiError?.fields[field];
	const liability = ACCOUNT_KINDS.find((k) => k.value === kind)?.liability;

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const result = validateAccount(
			{ name, kind, currency, openingBalance },
			(code) => currencies.byCode.get(code)?.scale,
		);
		if (!result.ok) {
			setLocalErrors(result.errors);
			return;
		}
		setLocalErrors({});
		void create.submit(result.value);
	};

	const general =
		apiError && Object.keys(apiError.fields).length === 0 ? apiError : null;

	return (
		<form onSubmit={submit} noValidate className="flex flex-col gap-4">
			<Field
				id={`${id}-name`}
				label="Nombre de la cuenta"
				error={fieldError("name")}
			>
				<Input
					{...describedBy(`${id}-name`, fieldError("name"))}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="p. ej. Banco Unión · caja de ahorro"
					maxLength={120}
					autoComplete="off"
				/>
			</Field>
			<div className="grid gap-4 sm:grid-cols-2">
				<Field
					id={`${id}-kind`}
					label="Tipo"
					error={fieldError("kind")}
					hint={
						liability ? "Es un pasivo: su saldo es lo que debes." : undefined
					}
				>
					<Select value={kind} onValueChange={setKind}>
						<SelectTrigger
							className="w-full"
							{...describedBy(`${id}-kind`, fieldError("kind"))}
						>
							<SelectValue placeholder="Elegir tipo" />
						</SelectTrigger>
						<SelectContent>
							{ACCOUNT_KINDS.map((k) => (
								<SelectItem key={k.value} value={k.value}>
									{k.label}
									{k.liability ? (
										<span className="text-paper-3">pasivo</span>
									) : null}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</Field>
				<Field
					id={`${id}-currency`}
					label="Divisa"
					error={fieldError("currency")}
					hint="No cambia después: cada cuenta vive en una divisa."
				>
					<CurrencySelect
						id={`${id}-currency`}
						value={currency}
						onChange={setCurrency}
						currencies={currencies.data ?? []}
						error={fieldError("currency")}
						placeholder={currencies.isLoading ? "Cargando…" : "Elegir divisa"}
						exclude={(c) => c.kind === "time"}
					/>
				</Field>
			</div>
			<Field
				id={`${id}-opening`}
				label={
					liability ? "Deuda inicial (opcional)" : "Saldo inicial (opcional)"
				}
				error={fieldError("opening_balance")}
				hint={
					currency
						? `En ${currency}, con hasta ${scaleOf(currency)} decimales. Vacío si empieza en cero.`
						: "Vacío si empieza en cero."
				}
			>
				<div className="flex items-center gap-2">
					<Input
						{...describedBy(`${id}-opening`, fieldError("opening_balance"))}
						value={openingBalance}
						onChange={(e) => setOpeningBalance(e.target.value)}
						inputMode="decimal"
						placeholder="p. ej. 1.500,00"
						autoComplete="off"
						className="tabular"
					/>
					<span className="w-12 shrink-0 text-sm font-semibold text-paper-3">
						{currency}
					</span>
				</div>
			</Field>
			<FormError error={general} />
			<Button
				type="submit"
				size="lg"
				disabled={create.isPending}
				className="self-start"
			>
				{create.isPending ? "Creando…" : submitLabel}
			</Button>
		</form>
	);
}

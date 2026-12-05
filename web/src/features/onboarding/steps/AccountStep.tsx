import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type SubmitEvent, useEffect, useId, useRef, useState } from "react";
import { FieldMessage, FormError } from "@/components/states/FormError";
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
import { useCurrencies } from "@/hooks/use-currencies";
import { api, idempotencyKey, type Schema, unwrap } from "@/lib/api/client";
import { type DescribedError, describeError } from "@/lib/errors";
import { qk } from "@/lib/query";
import { type StepProps, workingCurrencies } from "./types";

type AccountKind = Schema<"AccountKind">;

const KINDS: { value: AccountKind; label: string }[] = [
	{ value: "bank", label: "Cuenta bancaria" },
	{ value: "cash", label: "Efectivo" },
	{ value: "savings", label: "Ahorro" },
	{ value: "wallet", label: "Monedero digital" },
	{ value: "card", label: "Tarjeta de crédito" },
	{ value: "loan", label: "Préstamo" },
	{ value: "other", label: "Otra" },
];

const AMOUNT = /^-?\d{1,15}([.,]\d{1,18})?$/;

/**
 * Opcional: la primera cuenta, para que los cobros de tus proyectos tengan
 * adónde llegar. Se puede saltar sin perder nada.
 */
export function AccountStep(props: StepProps) {
	const { ws, update, onDone } = props;
	const id = useId();
	const client = useQueryClient();
	const working = workingCurrencies(props);
	const currencies = useCurrencies(ws);
	const [name, setName] = useState("");
	const [kind, setKind] = useState<AccountKind>("bank");
	const [currency, setCurrency] = useState(working[0] ?? "");
	const [balance, setBalance] = useState("");
	const [local, setLocal] = useState<Record<string, string>>({});
	const [error, setError] = useState<DescribedError | null>(null);
	// Una clave por intento del usuario, no por reintento (ADR 0009).
	const attempt = useRef<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: cambiar un dato es otro intento
	useEffect(() => {
		attempt.current = null;
	}, [name, kind, currency, balance]);

	const create = useMutation({
		mutationFn: ({ body, key }: { body: Schema<"NewAccount">; key: string }) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/finance/accounts", {
					params: {
						path: { workspace_id: ws },
						header: { "Idempotency-Key": key },
					},
					body,
				}),
			),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: qk.area(ws, "finance") }),
	});

	const options = (currencies.data ?? []).filter((c) => c.kind !== "time");
	const ordered = [
		...options.filter((c) => working.includes(c.code)),
		...options.filter((c) => !working.includes(c.code)),
	];

	const skip = () => {
		update((s) => ({
			...s,
			accountSkipped: { ...s.accountSkipped, [ws]: true },
		}));
		onDone();
	};

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		const errors: Record<string, string> = {};
		const trimmed = name.trim();
		if (!trimmed) errors.name = "Ponle un nombre, como «Banco principal».";
		if (!currency) errors.currency = "Elige la divisa de la cuenta.";
		const opening = balance.trim().replace(",", ".");
		if (opening && !AMOUNT.test(balance.trim()))
			errors.opening_balance =
				"Escribe el saldo como un número, por ejemplo 1200 o 1200,50.";
		setLocal(errors);
		if (Object.keys(errors).length > 0) return;
		attempt.current ??= idempotencyKey();
		create.mutate(
			{
				key: attempt.current,
				body: {
					name: trimmed,
					kind,
					currency,
					...(opening ? { opening_balance: opening } : {}),
				},
			},
			{
				onSuccess: () => {
					attempt.current = null;
					onDone();
				},
				onError: (err) => setError(describeError(err, "onboarding.account")),
			},
		);
	};

	const field = (key: string) => local[key] ?? error?.fields[key];
	const general =
		error && Object.keys(error.fields).length === 0 ? error : null;

	return (
		<form onSubmit={submit} noValidate className="flex max-w-md flex-col gap-5">
			<p className="max-w-[62ch] text-paper-2">
				Si quieres llevar también tu dinero, abre la cuenta donde cobras. Los
				ingresos que vincules a un proyecto calcularán cuánto te rinde por hora.
			</p>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${id}-name`}>Nombre de la cuenta</Label>
				<Input
					id={`${id}-name`}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="p. ej. Banco principal"
					maxLength={120}
					autoComplete="off"
					aria-invalid={Boolean(field("name"))}
					aria-describedby={`${id}-name-msg`}
				/>
				<FieldMessage id={`${id}-name-msg`} error={field("name")} />
			</div>
			<div className="grid gap-3 sm:grid-cols-2">
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-kind`}>Tipo</Label>
					<Select value={kind} onValueChange={(v) => setKind(v as AccountKind)}>
						<SelectTrigger id={`${id}-kind`} className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{KINDS.map((k) => (
								<SelectItem key={k.value} value={k.value}>
									{k.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-currency`}>Divisa</Label>
					<Select value={currency} onValueChange={setCurrency}>
						<SelectTrigger
							id={`${id}-currency`}
							className="w-full"
							aria-invalid={Boolean(field("currency"))}
							aria-describedby={`${id}-currency-msg`}
						>
							<SelectValue placeholder="Elegir" />
						</SelectTrigger>
						<SelectContent className="max-h-72">
							{ordered.map((c) => (
								<SelectItem key={c.code} value={c.code}>
									<span className="font-semibold">{c.code}</span>
									<span className="text-paper-3">{c.name}</span>
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<FieldMessage id={`${id}-currency-msg`} error={field("currency")} />
				</div>
			</div>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${id}-balance`}>Saldo actual</Label>
				<Input
					id={`${id}-balance`}
					value={balance}
					onChange={(e) => setBalance(e.target.value)}
					inputMode="decimal"
					placeholder="p. ej. 1.500,00"
					autoComplete="off"
					className="tabular"
					aria-invalid={Boolean(field("opening_balance"))}
					aria-describedby={`${id}-balance-msg`}
				/>
				<FieldMessage
					id={`${id}-balance-msg`}
					error={field("opening_balance")}
					hint="Opcional. Queda como saldo inicial; en una tarjeta o préstamo, lo que debes."
				/>
			</div>
			<FormError error={general} />
			<div className="flex flex-wrap gap-3">
				<Button type="submit" disabled={create.isPending}>
					{create.isPending ? "Abriendo…" : "Abrir cuenta"}
				</Button>
				<Button type="button" variant="ghost" onClick={skip}>
					Ahora no
				</Button>
			</div>
		</form>
	);
}

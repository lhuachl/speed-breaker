import { type SubmitEvent, useId, useState } from "react";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useCurrencies } from "@/hooks/use-currencies";
import { useCreateProject } from "@/hooks/use-projects";
import { type DescribedError, describeError } from "@/lib/errors";
import { INKS, type InkName, inkByName } from "@/lib/inks";
import { formatAmount } from "@/lib/money";
import { type StepProps, workingCurrencies } from "./types";

const AMOUNT = /^\d{1,12}([.,]\d{1,8})?$/;

/**
 * El primer proyecto, con tarifa: sin ella no hay «valor de las horas». La
 * divisa propuesta es la primera de trabajo; nunca se asume una sin elegir.
 */
export function ProjectStep(props: StepProps) {
	const { ws, projects, onDone } = props;
	const id = useId();
	const working = workingCurrencies(props);
	const currencies = useCurrencies(ws);
	const create = useCreateProject(ws);
	const [name, setName] = useState("");
	const [amount, setAmount] = useState("");
	const [currency, setCurrency] = useState(working[0] ?? "");
	const [ink, setInk] = useState<InkName>("fucsia");
	const [local, setLocal] = useState<Record<string, string>>({});
	const [error, setError] = useState<DescribedError | null>(null);
	const existing = projects[0];

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		const errors: Record<string, string> = {};
		const trimmed = name.trim();
		if (!trimmed) errors.name = "Ponle un nombre: el cliente o el encargo.";
		const rate = amount.trim().replace(",", ".");
		if (!rate) errors["hourly_rate.amount"] = "Escribe tu tarifa por hora.";
		else if (!AMOUNT.test(amount.trim()))
			errors["hourly_rate.amount"] =
				"Escribe la tarifa como un número, por ejemplo 45 o 45,50.";
		if (!currency)
			errors["hourly_rate.currency"] = "Elige la divisa de la tarifa.";
		setLocal(errors);
		if (Object.keys(errors).length > 0) return;
		create.mutate(
			{
				name: trimmed,
				color: inkByName(ink).hex,
				hourly_rate: { amount: rate, currency },
			},
			{
				onSuccess: () => onDone(),
				onError: (err) => setError(describeError(err, "projects.create")),
			},
		);
	};

	if (existing) {
		return (
			<div className="flex flex-col gap-3">
				<p className="flex items-center gap-3 text-paper">
					<ProjectInk project={existing} variant="tag" />
					{existing.hourly_rate ? (
						<span className="tabular text-paper-2">
							{formatAmount(existing.hourly_rate.amount, {
								scale: currencies.byCode.get(existing.hourly_rate.currency)
									?.scale,
							})}{" "}
							{existing.hourly_rate.currency} por hora
						</span>
					) : (
						<span className="text-paper-3">sin tarifa</span>
					)}
				</p>
				<p className="text-sm text-paper-3">
					Ya tienes proyecto. Crea más desde Proyectos cuando los necesites.
				</p>
			</div>
		);
	}

	const field = (key: string) => local[key] ?? error?.fields[key];
	const rest = (currencies.data ?? []).filter((c) => !working.includes(c.code));
	const general =
		error && Object.keys(error.fields).length === 0 ? error : null;

	return (
		<form onSubmit={submit} noValidate className="flex max-w-md flex-col gap-5">
			<p className="max-w-[62ch] text-paper-2">
				Un proyecto por cliente o encargo, con su tarifa: así cada hora que
				registres tiene valor y sabrás cuánto te rinde de verdad.
			</p>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${id}-name`}>Nombre del proyecto</Label>
				<Input
					id={`${id}-name`}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="p. ej. Cliente · encargo"
					maxLength={200}
					autoComplete="off"
					aria-invalid={Boolean(field("name"))}
					aria-describedby={`${id}-name-msg`}
				/>
				<FieldMessage id={`${id}-name-msg`} error={field("name")} />
			</div>
			<div className="grid grid-cols-[1fr_minmax(0,9rem)] gap-3">
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-amount`}>Tarifa por hora</Label>
					<Input
						id={`${id}-amount`}
						value={amount}
						onChange={(e) => setAmount(e.target.value)}
						inputMode="decimal"
						placeholder="p. ej. 45,50"
						autoComplete="off"
						className="tabular"
						aria-invalid={Boolean(field("hourly_rate.amount"))}
						aria-describedby={`${id}-rate-msg`}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-currency`}>Divisa</Label>
					<Select value={currency} onValueChange={setCurrency}>
						<SelectTrigger
							id={`${id}-currency`}
							className="w-full"
							aria-invalid={Boolean(field("hourly_rate.currency"))}
							aria-describedby={`${id}-rate-msg`}
						>
							<SelectValue
								placeholder={currencies.isLoading ? "Cargando…" : "Elegir"}
							/>
						</SelectTrigger>
						<SelectContent className="max-h-72">
							{working.length > 0 ? (
								<SelectGroup>
									<SelectLabel>Tus divisas</SelectLabel>
									{working.map((code) => (
										<SelectItem key={code} value={code}>
											<span className="font-semibold">{code}</span>
										</SelectItem>
									))}
								</SelectGroup>
							) : null}
							{working.length > 0 && rest.length > 0 ? (
								<SelectSeparator />
							) : null}
							{rest.map((c) => (
								<SelectItem key={c.code} value={c.code}>
									<span className="font-semibold">{c.code}</span>
									<span className="text-paper-3">{c.name}</span>
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="col-span-2">
					<FieldMessage
						id={`${id}-rate-msg`}
						error={field("hourly_rate.amount") ?? field("hourly_rate.currency")}
						hint="Lo que cobras por hora en este proyecto. Podrás cambiarla."
					/>
				</div>
			</div>
			<fieldset className="flex flex-col gap-2">
				<legend className="mb-2 text-sm font-medium">Tinta del proyecto</legend>
				<div className="flex flex-wrap gap-2">
					{INKS.map((option) => (
						<label key={option.name} className="relative cursor-pointer">
							<input
								type="radio"
								name={`${id}-ink`}
								value={option.name}
								checked={ink === option.name}
								onChange={() => setInk(option.name)}
								className="peer sr-only"
							/>
							<span
								aria-hidden="true"
								className="block size-8 border-2 border-transparent peer-checked:border-paper peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink-amarillo"
								style={{ background: option.cssVar }}
							/>
							<span className="sr-only">{option.label}</span>
						</label>
					))}
				</div>
				<p className="text-xs text-paper-4">
					El proyecto lleva esta tinta en todas las vistas.
				</p>
			</fieldset>
			<FormError error={general} />
			<Button type="submit" disabled={create.isPending} className="self-start">
				{create.isPending ? "Creando…" : "Crear proyecto"}
			</Button>
		</form>
	);
}

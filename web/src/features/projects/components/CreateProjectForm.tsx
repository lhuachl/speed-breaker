import { type SubmitEvent, useId, useState } from "react";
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
import { type Project, useCreateProject } from "@/hooks/use-projects";
import { type DescribedError, describeError } from "@/lib/errors";
import { INKS, type InkName, inkByName } from "@/lib/inks";

interface CreateProjectFormProps {
	ws: string;
	/** Tinta propuesta: la siguiente libre según los proyectos existentes. */
	defaultInk?: InkName;
	submitLabel?: string;
	onCreated?: (project: Project) => void;
}

const AMOUNT = /^\d{1,12}([.,]\d{1,8})?$/;

/**
 * Crear un proyecto: nombre, tarifa por hora con su divisa y tinta. La divisa
 * no tiene valor por defecto (producto: sin divisa asumida); la tarifa es
 * opcional, pero sin ella no hay «valor de las horas».
 */
export function CreateProjectForm({
	ws,
	defaultInk = "fucsia",
	submitLabel = "Crear proyecto",
	onCreated,
}: CreateProjectFormProps) {
	const id = useId();
	const currencies = useCurrencies(ws);
	const create = useCreateProject(ws);
	const [name, setName] = useState("");
	const [amount, setAmount] = useState("");
	const [currency, setCurrency] = useState("");
	const [ink, setInk] = useState<InkName>(defaultInk);
	const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
	const [apiError, setApiError] = useState<DescribedError | null>(null);

	const fieldError = (field: string) =>
		localErrors[field] ?? apiError?.fields[field];

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setApiError(null);
		const errors: Record<string, string> = {};
		const trimmed = name.trim();
		if (!trimmed) errors.name = "Ponle un nombre al proyecto.";
		const rate = amount.trim().replace(",", ".");
		if (rate && !AMOUNT.test(amount.trim())) {
			errors["hourly_rate.amount"] =
				"Escribe la tarifa como un número, por ejemplo 45 o 45,50.";
		}
		if (rate && !currency)
			errors["hourly_rate.currency"] = "Elige la divisa de la tarifa.";
		if (!rate && currency)
			errors["hourly_rate.amount"] = "Escribe la tarifa o quita la divisa.";
		setLocalErrors(errors);
		if (Object.keys(errors).length > 0) return;

		create.mutate(
			{
				name: trimmed,
				color: inkByName(ink).hex,
				hourly_rate: rate ? { amount: rate, currency } : null,
			},
			{
				onSuccess: (project) => {
					setName("");
					setAmount("");
					onCreated?.(project);
				},
				onError: (error) =>
					setApiError(describeError(error, "projects.create")),
			},
		);
	};

	const generalError =
		apiError && Object.keys(apiError.fields).length === 0 ? apiError : null;

	return (
		<form
			onSubmit={submit}
			noValidate
			className="flex flex-col gap-5"
			aria-describedby={`${id}-general`}
		>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${id}-name`}>Nombre del proyecto</Label>
				<Input
					id={`${id}-name`}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder="p. ej. Cliente · encargo"
					maxLength={200}
					autoComplete="off"
					aria-invalid={Boolean(fieldError("name"))}
					aria-describedby={`${id}-name-msg`}
				/>
				<FieldMessage id={`${id}-name-msg`} error={fieldError("name")} />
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
						aria-invalid={Boolean(fieldError("hourly_rate.amount"))}
						aria-describedby={`${id}-amount-msg`}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-currency`}>Divisa</Label>
					<Select value={currency} onValueChange={setCurrency}>
						<SelectTrigger
							id={`${id}-currency`}
							className="w-full"
							aria-invalid={Boolean(fieldError("hourly_rate.currency"))}
							aria-describedby={`${id}-amount-msg`}
						>
							<SelectValue
								placeholder={currencies.isLoading ? "Cargando…" : "Elegir"}
							/>
						</SelectTrigger>
						<SelectContent className="max-h-72">
							{(currencies.data ?? []).map((c) => (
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
						id={`${id}-amount-msg`}
						error={
							fieldError("hourly_rate.amount") ??
							fieldError("hourly_rate.currency")
						}
						hint="Opcional. Con tarifa, cada hora registrada tiene su valor."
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

			<div id={`${id}-general`}>
				<FormError error={generalError} />
			</div>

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

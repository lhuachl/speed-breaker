import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, PlusIcon } from "lucide-react";
import { type SubmitEvent, useId, useState } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useUpdateWorkspace } from "@/features/settings/hooks";
import { canAdminister, type Role } from "@/features/settings/roles";
import { useCurrencies } from "@/hooks/use-currencies";
import { api, type Schema, unwrap } from "@/lib/api/client";
import { type DescribedError, describeError } from "@/lib/errors";
import { qk } from "@/lib/query";
import { cn } from "@/lib/utils";
import { currencyName, type StepProps, workingCurrencies } from "./types";

type CustomKind = Exclude<Schema<"CurrencyKind">, "fiat">;

const KIND_LABELS: Record<CustomKind, string> = {
	custom: "Propia (vales, puntos…)",
	time: "Tiempo (horas de un bono)",
	crypto: "Cripto",
};

const CODE = /^[A-Z][A-Z0-9_]{2,15}$/;

/**
 * Divisas de trabajo: las del catálogo global (ISO) que usas, más las propias
 * del workspace si hacen falta. Se ofrecen primero al poner tarifas y abrir
 * cuentas. Nunca se mezclan ni se convierten sin un tipo de cambio registrado.
 */
export function CurrenciesStep(props: StepProps) {
	const { ws, workspace, completeStep, onDone } = props;
	const currencies = useCurrencies(ws);
	const save = useUpdateWorkspace(ws);
	const [selected, setSelected] = useState<string[]>(() =>
		workingCurrencies(props),
	);
	const [adding, setAdding] = useState(false);

	if (!canAdminister(workspace.role as Role | null)) {
		const chosen = workingCurrencies(props);
		return (
			<div className="flex flex-col gap-4">
				<p className="max-w-[62ch] text-paper-2">
					{chosen.length > 0
						? `En este workspace se trabaja en ${chosen.join(", ")}. `
						: "Este workspace aún no tiene divisas de trabajo. "}
					Las elige un admin en Ajustes; puedes usar cualquier divisa al
					registrar algo.
				</p>
				<Button
					className="self-start"
					onClick={() => {
						completeStep("currencies");
						onDone();
					}}
				>
					Entendido
				</Button>
			</div>
		);
	}

	const list = currencies.data ?? [];

	return (
		<div className="flex flex-col gap-5">
			<p className="max-w-[62ch] text-paper-2">
				¿En qué divisas cobras y gastas? Aparecerán primero al poner la tarifa
				de un proyecto o abrir una cuenta. Speed-Breaker nunca suma divisas
				distintas ni inventa tipos de cambio.
			</p>

			{currencies.error ? (
				<ErrorNotice
					error={currencies.error}
					onRetry={() => currencies.refetch()}
				/>
			) : currencies.isLoading ? (
				<div className="flex gap-2" role="status" aria-label="Cargando divisas">
					<Skeleton className="h-11 w-44" />
					<Skeleton className="h-11 w-44" />
					<Skeleton className="h-11 w-44" />
				</div>
			) : (
				<CurrencyPicker
					currencies={list}
					selected={selected}
					onChange={setSelected}
				/>
			)}

			{adding ? (
				<CustomCurrencyForm
					ws={ws}
					onCreated={(code) => {
						setSelected((current) => [...current, code]);
						setAdding(false);
					}}
					onCancel={() => setAdding(false)}
				/>
			) : (
				<Button
					variant="link"
					className="self-start has-[>svg]:px-0"
					onClick={() => setAdding(true)}
				>
					<PlusIcon aria-hidden="true" />
					Crear una divisa propia
				</Button>
			)}

			<div className="flex flex-col gap-2">
				<FormError
					error={
						save.error ? describeError(save.error, "settings.workspace") : null
					}
				/>
				<Button
					onClick={() =>
						save.mutate({ working_currencies: selected }, { onSuccess: onDone })
					}
					disabled={selected.length === 0 || save.isPending}
					className="self-start"
				>
					{save.isPending
						? "Guardando…"
						: selected.length > 1
							? `Usar estas ${selected.length} divisas`
							: "Usar esta divisa"}
				</Button>
				{selected.length === 0 ? (
					<p className="text-xs text-paper-3">Elige al menos una.</p>
				) : (
					<p className="text-xs text-paper-3">
						Quedan en el workspace; puedes usar cualquier otra cuando quieras.
					</p>
				)}
			</div>
		</div>
	);
}

/** Casillas de divisas: el catálogo global y, aparte, las propias del workspace. */
export function CurrencyPicker({
	currencies,
	selected,
	onChange,
}: {
	currencies: Schema<"CurrencyView">[];
	selected: string[];
	onChange: (codes: string[]) => void;
}) {
	const toggle = (code: string) =>
		onChange(
			selected.includes(code)
				? selected.filter((c) => c !== code)
				: [...selected, code],
		);
	// Orden fijo por código: las casillas no saltan al guardar.
	const sorted = [...currencies].sort((a, b) => a.code.localeCompare(b.code));
	const global = sorted.filter((c) => !c.custom);
	const own = sorted.filter((c) => c.custom);
	return (
		<fieldset className="flex flex-col gap-3">
			<legend className="mb-2 text-sm font-medium">Catálogo global</legend>
			<CurrencyChoices items={global} selected={selected} onToggle={toggle} />
			{own.length > 0 ? (
				<>
					<p className="mt-2 text-sm font-medium">De este workspace</p>
					<CurrencyChoices items={own} selected={selected} onToggle={toggle} />
				</>
			) : null}
		</fieldset>
	);
}

function CurrencyChoices({
	items,
	selected,
	onToggle,
}: {
	items: Schema<"CurrencyView">[];
	selected: string[];
	onToggle: (code: string) => void;
}) {
	return (
		<div className="flex flex-wrap gap-2">
			{items.map((currency) => {
				const checked = selected.includes(currency.code);
				return (
					<label
						key={currency.code}
						className={cn(
							"relative flex min-h-11 cursor-pointer items-center gap-3 border px-3 py-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink-amarillo",
							checked
								? "border-ink-amarillo bg-ink-amarillo/10"
								: "border-field hover:border-paper",
						)}
					>
						<input
							type="checkbox"
							className="absolute inset-0 size-full cursor-pointer opacity-0"
							checked={checked}
							onChange={() => onToggle(currency.code)}
						/>
						<span
							aria-hidden="true"
							className={cn(
								"flex size-4 items-center justify-center border-2",
								checked
									? "border-ink-amarillo bg-ink-amarillo text-ground"
									: "border-paper",
							)}
						>
							{checked ? (
								<CheckIcon className="size-3" strokeWidth={3} />
							) : null}
						</span>
						<span className="font-bold tracking-wide text-paper">
							{currency.code}
						</span>
						<span className="text-sm text-paper-3">
							{currencyName(currency.code, currency.name)}
						</span>
					</label>
				);
			})}
		</div>
	);
}

function CustomCurrencyForm({
	ws,
	onCreated,
	onCancel,
}: {
	ws: string;
	onCreated: (code: string) => void;
	onCancel: () => void;
}) {
	const id = useId();
	const client = useQueryClient();
	const [code, setCode] = useState("");
	const [name, setName] = useState("");
	const [kind, setKind] = useState<CustomKind>("custom");
	const [scale, setScale] = useState("2");
	const [local, setLocal] = useState<Record<string, string>>({});
	const [error, setError] = useState<DescribedError | null>(null);
	const create = useMutation({
		mutationFn: (body: Schema<"NewCurrency">) =>
			unwrap(
				api.POST("/workspaces/{workspace_id}/finance/currencies", {
					params: { path: { workspace_id: ws } },
					body,
				}),
			),
		onSuccess: () => client.invalidateQueries({ queryKey: qk.currencies(ws) }),
	});

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		const errors: Record<string, string> = {};
		const upper = code.trim().toUpperCase();
		if (!CODE.test(upper))
			errors.code =
				"De 3 a 16 caracteres: letras mayúsculas, números o _, empezando por letra.";
		if (!name.trim()) errors.name = "Ponle un nombre.";
		const decimals = Number(scale);
		if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18)
			errors.scale = "Entre 0 y 18 decimales.";
		setLocal(errors);
		if (Object.keys(errors).length > 0) return;
		create.mutate(
			{ code: upper, name: name.trim(), kind, scale: decimals },
			{
				onSuccess: (currency) => onCreated(currency.code),
				onError: (err) => setError(describeError(err, "onboarding.currency")),
			},
		);
	};

	const field = (name: string) => local[name] ?? error?.fields[name];
	const general =
		error && Object.keys(error.fields).length === 0 ? error : null;

	return (
		<form
			onSubmit={submit}
			noValidate
			aria-labelledby={`${id}-title`}
			className="flex max-w-xl flex-col gap-4 border border-rule p-[18px]"
		>
			<h4 id={`${id}-title`} className="font-semibold text-paper">
				Divisa propia de este workspace
			</h4>
			<div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-code`}>Código</Label>
					<Input
						id={`${id}-code`}
						value={code}
						onChange={(e) => setCode(e.target.value.toUpperCase())}
						placeholder="p. ej. HRS"
						maxLength={16}
						autoComplete="off"
						className="uppercase"
						aria-invalid={Boolean(field("code"))}
						aria-describedby={`${id}-code-msg`}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-name`}>Nombre</Label>
					<Input
						id={`${id}-name`}
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder="p. ej. Horas del bono"
						maxLength={80}
						autoComplete="off"
						aria-invalid={Boolean(field("name"))}
						aria-describedby={`${id}-name-msg`}
					/>
				</div>
				<div className="sm:col-span-2">
					<FieldMessage id={`${id}-code-msg`} error={field("code")} />
					<FieldMessage id={`${id}-name-msg`} error={field("name")} />
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-scale`}>Decimales</Label>
					<Input
						id={`${id}-scale`}
						value={scale}
						onChange={(e) => setScale(e.target.value)}
						inputMode="numeric"
						className="tabular"
						aria-invalid={Boolean(field("scale"))}
						aria-describedby={`${id}-scale-msg`}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-kind`}>Clase</Label>
					<Select value={kind} onValueChange={(v) => setKind(v as CustomKind)}>
						<SelectTrigger id={`${id}-kind`} className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{(Object.keys(KIND_LABELS) as CustomKind[]).map((k) => (
								<SelectItem key={k} value={k}>
									{KIND_LABELS[k]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="sm:col-span-2">
					<FieldMessage id={`${id}-scale-msg`} error={field("scale")} />
				</div>
			</div>
			<FormError error={general} />
			<div className="flex gap-2">
				<Button type="submit" variant="outline" disabled={create.isPending}>
					{create.isPending ? "Creando…" : "Crear divisa"}
				</Button>
				<Button type="button" variant="ghost" onClick={onCancel}>
					Cancelar
				</Button>
			</div>
		</form>
	);
}

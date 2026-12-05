import { type SubmitEvent, useEffect, useId, useState } from "react";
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
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useCurrencies } from "@/hooks/use-currencies";
import { type Project, useCreateProject } from "@/hooks/use-projects";
import { type DescribedError, describeError } from "@/lib/errors";
import { INKS, type InkName, inkByName, inkFor } from "@/lib/inks";
import { useUpdateProject } from "../hooks";
import {
	normalizeAmount,
	PROJECT_STATUS_LABEL,
	PROJECT_STATUSES,
	type ProjectStatus,
} from "../labels";

interface ProjectSheetProps {
	ws: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Sin proyecto: crear. Con proyecto: editar. */
	project?: Project | null;
	/** Tinta propuesta al crear. */
	defaultInk?: InkName;
	onSaved?: (project: Project) => void;
}

interface FormState {
	name: string;
	description: string;
	status: ProjectStatus;
	ink: InkName;
	amount: string;
	currency: string;
	start: string;
	due: string;
}

function initialState(
	project: Project | null | undefined,
	defaultInk: InkName,
): FormState {
	return {
		name: project?.name ?? "",
		description: project?.description ?? "",
		status: project?.status ?? "active",
		ink: project ? inkFor(project).name : defaultInk,
		amount: project?.hourly_rate?.amount.replace(".", ",") ?? "",
		currency: project?.hourly_rate?.currency ?? "",
		start: project?.start_date ?? "",
		due: project?.due_date ?? "",
	};
}

/**
 * Crear o editar un proyecto en una hoja lateral: nombre, descripción en
 * markdown, estado, tinta, tarifa por hora con divisa y fechas. La divisa no
 * tiene valor por defecto (sin divisa asumida).
 */
export function ProjectSheet({
	ws,
	open,
	onOpenChange,
	project,
	defaultInk = "fucsia",
	onSaved,
}: ProjectSheetProps) {
	const id = useId();
	const currencies = useCurrencies(ws);
	const create = useCreateProject(ws);
	const update = useUpdateProject(ws);
	const [form, setForm] = useState(() => initialState(project, defaultInk));
	const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
	const [apiError, setApiError] = useState<DescribedError | null>(null);
	const editing = Boolean(project);
	const scope = editing ? "projects.update" : "projects.create";
	const pending = create.isPending || update.isPending;

	// biome-ignore lint/correctness/useExhaustiveDependencies: se reinicia al abrir, no en cada cambio del proyecto
	useEffect(() => {
		if (open) {
			setForm(initialState(project, defaultInk));
			setLocalErrors({});
			setApiError(null);
		}
	}, [open]);

	const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
		setForm((current) => ({ ...current, [key]: value }));

	const fieldError = (field: string) =>
		localErrors[field] ?? apiError?.fields[field];

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setApiError(null);
		const errors: Record<string, string> = {};
		const name = form.name.trim();
		if (!name) errors.name = "Ponle un nombre al proyecto.";
		const rate = form.amount.trim() ? normalizeAmount(form.amount) : "";
		if (rate === null)
			errors["hourly_rate.amount"] =
				"Escribe la tarifa como un número, por ejemplo 45 o 45,50.";
		if (rate && !form.currency)
			errors["hourly_rate.currency"] = "Elige la divisa de la tarifa.";
		if (!form.amount.trim() && form.currency)
			errors["hourly_rate.amount"] = "Escribe la tarifa o quita la divisa.";
		if (form.start && form.due && form.due < form.start)
			errors.due_date = "La fecha límite no puede ser anterior a la de inicio.";
		setLocalErrors(errors);
		if (Object.keys(errors).length > 0) return;

		const body = {
			name,
			description: form.description.trim() ? form.description : null,
			status: form.status,
			color: inkByName(form.ink).hex,
			hourly_rate: rate ? { amount: rate, currency: form.currency } : null,
			start_date: form.start || null,
			due_date: form.due || null,
		};
		const done = (saved: Project) => {
			onOpenChange(false);
			onSaved?.(saved);
		};
		const fail = (error: unknown) => setApiError(describeError(error, scope));
		if (project) {
			update.mutate(
				{ id: project.id, changes: body },
				{ onSuccess: done, onError: fail },
			);
		} else {
			create.mutate(body, { onSuccess: done, onError: fail });
		}
	};

	const generalError =
		apiError && Object.keys(apiError.fields).length === 0 ? apiError : null;

	return (
		<Sheet open={open} onOpenChange={onOpenChange}>
			<SheetContent className="w-full overflow-y-auto border-rule sm:max-w-md">
				<SheetHeader className="border-b border-rule p-5">
					<SheetTitle className="display text-[40px] leading-[0.9]">
						{editing ? "Editar proyecto" : "Nuevo proyecto"}
					</SheetTitle>
					<SheetDescription className="text-paper-3">
						{editing
							? "Los cambios se ven al momento en todas las vistas."
							: "Un proyecto por cliente o encargo. Con tarifa, cada hora tiene valor."}
					</SheetDescription>
				</SheetHeader>
				<form
					onSubmit={submit}
					noValidate
					className="flex flex-col gap-5 px-5 pb-8"
					aria-label={editing ? "Editar proyecto" : "Nuevo proyecto"}
				>
					<div className="flex flex-col gap-2">
						<Label htmlFor={`${id}-name`}>Nombre del proyecto</Label>
						<Input
							id={`${id}-name`}
							value={form.name}
							onChange={(e) => set("name", e.target.value)}
							placeholder="p. ej. Cliente · encargo"
							maxLength={200}
							autoComplete="off"
							aria-invalid={Boolean(fieldError("name"))}
							aria-describedby={`${id}-name-msg`}
						/>
						<FieldMessage id={`${id}-name-msg`} error={fieldError("name")} />
					</div>

					<div className="flex flex-col gap-2">
						<Label htmlFor={`${id}-status`}>Estado</Label>
						<Select
							value={form.status}
							onValueChange={(v) => set("status", v as ProjectStatus)}
						>
							<SelectTrigger id={`${id}-status`} className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{PROJECT_STATUSES.map((s) => (
									<SelectItem key={s} value={s}>
										{PROJECT_STATUS_LABEL[s]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] gap-3">
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-amount`}>Tarifa por hora</Label>
							<Input
								id={`${id}-amount`}
								value={form.amount}
								onChange={(e) => set("amount", e.target.value)}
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
							<Select
								value={form.currency}
								onValueChange={(v) => set("currency", v)}
							>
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
						<div className="col-span-2 flex items-start justify-between gap-3">
							<FieldMessage
								id={`${id}-amount-msg`}
								error={
									fieldError("hourly_rate.amount") ??
									fieldError("hourly_rate.currency")
								}
								hint="Opcional. Sin tarifa no hay valor de las horas."
							/>
							{form.amount || form.currency ? (
								<Button
									type="button"
									variant="link"
									className="text-xs"
									onClick={() => {
										set("amount", "");
										set("currency", "");
									}}
								>
									Quitar tarifa
								</Button>
							) : null}
						</div>
					</div>

					<div className="grid grid-cols-2 gap-3">
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-start`}>Inicio</Label>
							<Input
								id={`${id}-start`}
								type="date"
								value={form.start}
								onChange={(e) => set("start", e.target.value)}
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-due`}>Fecha límite</Label>
							<Input
								id={`${id}-due`}
								type="date"
								value={form.due}
								min={form.start || undefined}
								onChange={(e) => set("due", e.target.value)}
								aria-invalid={Boolean(fieldError("due_date"))}
								aria-describedby={`${id}-due-msg`}
							/>
						</div>
						<div className="col-span-2">
							<FieldMessage
								id={`${id}-due-msg`}
								error={fieldError("due_date") ?? fieldError("start_date")}
							/>
						</div>
					</div>

					<fieldset className="flex flex-col gap-2">
						<legend className="mb-2 text-sm font-medium">
							Tinta del proyecto
						</legend>
						<div className="flex flex-wrap gap-2">
							{INKS.map((option) => (
								<label key={option.name} className="relative cursor-pointer">
									<input
										type="radio"
										name={`${id}-ink`}
										value={option.name}
										checked={form.ink === option.name}
										onChange={() => set("ink", option.name)}
										className="peer sr-only"
									/>
									<span
										aria-hidden="true"
										className="block size-9 border-2 border-transparent peer-checked:border-paper peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink-amarillo"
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

					<div className="flex flex-col gap-2">
						<Label htmlFor={`${id}-description`}>Descripción</Label>
						<Textarea
							id={`${id}-description`}
							value={form.description}
							onChange={(e) => set("description", e.target.value)}
							rows={5}
							maxLength={100_000}
							placeholder="p. ej. alcance, contactos, acuerdos…"
							aria-invalid={Boolean(fieldError("description"))}
							aria-describedby={`${id}-description-msg`}
						/>
						<FieldMessage
							id={`${id}-description-msg`}
							error={fieldError("description")}
							hint="Admite markdown."
						/>
					</div>

					<FormError error={generalError} />

					<div className="flex flex-wrap gap-3">
						<Button type="submit" size="lg" disabled={pending}>
							{pending
								? "Guardando…"
								: editing
									? "Guardar cambios"
									: "Crear proyecto"}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="lg"
							onClick={() => onOpenChange(false)}
						>
							Cancelar
						</Button>
					</div>
				</form>
			</SheetContent>
		</Sheet>
	);
}

import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { TimeZoneField } from "@/components/forms/TimeZoneField";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { CurrencyPicker } from "@/features/onboarding/steps/CurrenciesStep";
import { currencyName } from "@/features/onboarding/steps/types";
import { useCurrencies } from "@/hooks/use-currencies";
import type { Workspace } from "@/hooks/use-workspaces";
import { type DescribedError, describeError } from "@/lib/errors";
import { formatDay, ReadOnlyNotice, SectionHeader } from "../components";
import { useUpdateWorkspace } from "../hooks";
import { settingsRoutes } from "../nav";
import { canAdminister } from "../roles";
import { useHashAction } from "../use-hash-action";
import type { SectionProps } from "./types";
import { ZoneClock } from "./ZoneClock";

/** Lo que corta los días en la zona del workspace (ADR 0012). */
const ZONE_EFFECTS = [
	"Hoy y la semana: qué horas cuentan como de hoy.",
	"El resumen de horas por día en Tiempo.",
	"Presupuestos y flujo de caja por día y por mes.",
	"La rentabilidad de cada proyecto por periodo.",
];

/**
 * Nombre, zona horaria y divisas de trabajo del workspace. Solo admins y
 * propietarios los cambian.
 */
export function WorkspaceSection({ ws, workspace, role }: SectionProps) {
	const id = useId();
	const editable = canAdminister(role);
	const [name, setName] = useState(workspace.name);
	const [zone, setZone] = useState(workspace.timezone);
	const [error, setError] = useState<DescribedError | null>(null);
	const [localError, setLocalError] = useState<string | null>(null);
	const update = useUpdateWorkspace(ws);
	const personal = workspace.kind === "personal";

	useHashAction("zona", () => {
		const trigger = document.getElementById(`${id}-zone`);
		trigger?.scrollIntoView({ block: "center" });
		trigger?.focus();
		trigger?.click();
	});

	const trimmed = name.trim();
	const dirty = trimmed !== workspace.name || zone !== workspace.timezone;

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		if (!trimmed) {
			setLocalError("Escribe un nombre para el workspace.");
			return;
		}
		setLocalError(null);
		const body: { name?: string; timezone?: string } = {};
		if (trimmed !== workspace.name) body.name = trimmed;
		if (zone !== workspace.timezone) body.timezone = zone;
		update.mutate(body, {
			onSuccess: () => toast.success("Workspace guardado."),
			onError: (err) => setError(describeError(err, "settings.workspace")),
		});
	};

	const nameError = localError ?? error?.fields.name;
	const general =
		error && Object.keys(error.fields).length === 0 ? error : null;

	return (
		<section aria-labelledby="workspace-title" className="flex flex-col gap-7">
			<SectionHeader id="workspace-title" title="Workspace">
				{personal
					? "Tu espacio personal: nadie más lo ve salvo que invites a alguien."
					: "Un espacio compartido, con sus propios proyectos, páginas y finanzas."}{" "}
				Creado el {formatDay(workspace.created_at)}.
			</SectionHeader>

			{!editable ? (
				<ReadOnlyNotice role={role}>
					Puedes ver el nombre, la zona horaria y las divisas de trabajo. Solo
					los admins y el propietario los cambian.
				</ReadOnlyNotice>
			) : null}

			<div className="grid gap-8 xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
				{editable ? (
					<form onSubmit={submit} noValidate className="flex flex-col gap-5">
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-name`}>Nombre</Label>
							<Input
								id={`${id}-name`}
								value={name}
								onChange={(e) => setName(e.target.value)}
								maxLength={120}
								autoComplete="off"
								aria-invalid={Boolean(nameError)}
								aria-describedby={`${id}-name-msg`}
							/>
							<FieldMessage id={`${id}-name-msg`} error={nameError} />
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-zone`}>Zona horaria</Label>
							<TimeZoneField
								id={`${id}-zone`}
								value={zone}
								onChange={setZone}
								invalid={Boolean(error?.fields.timezone)}
								describedBy={`${id}-zone-msg`}
							/>
							<div
								id={`${id}-zone-msg`}
								className="flex flex-col gap-1 text-xs"
							>
								{error?.fields.timezone ? (
									<p className="font-semibold text-ink-fucsia">
										{error.fields.timezone}
									</p>
								) : null}
								<p className="text-paper-3">
									<ZoneClock zone={zone} />.
									{personal
										? " Si cambias la zona de tu perfil, este workspace la adopta."
										: null}
								</p>
							</div>
						</div>
						<FormError error={general} />
						<div className="flex flex-wrap gap-3">
							<Button type="submit" disabled={!dirty || update.isPending}>
								{update.isPending ? "Guardando…" : "Guardar workspace"}
							</Button>
							{dirty && !update.isPending ? (
								<Button
									type="button"
									variant="ghost"
									onClick={() => {
										setName(workspace.name);
										setZone(workspace.timezone);
										setError(null);
										setLocalError(null);
									}}
								>
									Descartar cambios
								</Button>
							) : null}
						</div>
					</form>
				) : (
					<dl className="grid max-w-md grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm">
						<dt className="label-caps self-center">Nombre</dt>
						<dd className="font-semibold text-paper">{workspace.name}</dd>
						<dt className="label-caps self-center">Zona horaria</dt>
						<dd className="text-paper">
							{workspace.timezone.replaceAll("_", " ")}
						</dd>
						<dt className="label-caps self-center">Hora local</dt>
						<dd className="text-paper-3">
							<ZoneClock zone={workspace.timezone} />
						</dd>
					</dl>
				)}

				<aside
					aria-labelledby="zone-effects-title"
					className="flex flex-col gap-3 border border-rule p-[18px] xl:self-start"
				>
					<h3
						id="zone-effects-title"
						className="display text-[26px] leading-none"
					>
						Dónde manda la zona
					</h3>
					<p className="text-sm text-paper-2">
						Los informes cortan los días a medianoche en esta zona, para todos
						los miembros:
					</p>
					<ul className="flex flex-col text-sm">
						{ZONE_EFFECTS.map((effect) => (
							<li
								key={effect}
								className="flex items-start gap-3 border-b border-rule-soft py-2 last:border-b-0"
							>
								<span
									aria-hidden="true"
									className="mt-[5px] inline-block size-2 shrink-0 bg-ink-cian"
								/>
								<span className="text-paper-2">{effect}</span>
							</li>
						))}
					</ul>
					{personal ? null : (
						<p className="text-xs text-paper-3">
							Tu zona personal está en{" "}
							<a
								href={settingsRoutes.section(ws, "perfil")}
								className="font-semibold text-paper underline underline-offset-4"
							>
								Perfil
							</a>
							.
						</p>
					)}
				</aside>
			</div>

			<WorkingCurrencies ws={ws} workspace={workspace} editable={editable} />
		</section>
	);
}

/** Las divisas que todo el equipo ve primero al poner tarifas y abrir cuentas. */
function WorkingCurrencies({
	ws,
	workspace,
	editable,
}: {
	ws: string;
	workspace: Workspace;
	editable: boolean;
}) {
	const currencies = useCurrencies(ws);
	const update = useUpdateWorkspace(ws);
	const saved = workspace.working_currencies;
	const [draft, setDraft] = useState<string[] | null>(null);
	const selected = draft ?? saved;
	const dirty = draft !== null && draft.join() !== saved.join();

	const save = () =>
		update.mutate(
			{ working_currencies: selected },
			{
				onSuccess: () => {
					setDraft(null);
					toast.success("Divisas de trabajo guardadas.");
				},
			},
		);

	return (
		<section
			aria-labelledby="currencies-title"
			className="flex flex-col gap-4 border-t border-rule pt-7"
		>
			<div className="flex flex-col gap-2">
				<h3 id="currencies-title" className="display text-[30px] leading-none">
					Divisas de trabajo
				</h3>
				<p className="max-w-[64ch] text-sm text-paper-2">
					Las que el equipo ve primero al poner tarifas y abrir cuentas. No
					limitan qué divisa se puede usar, y nunca se suman entre sí.
				</p>
			</div>

			{!editable ? (
				saved.length > 0 ? (
					<ul className="flex flex-col text-sm">
						{saved.map((code) => (
							<li
								key={code}
								className="flex max-w-md gap-3 border-b border-rule-soft py-2 last:border-b-0"
							>
								<span className="font-bold tracking-wide text-paper">
									{code}
								</span>
								<span className="text-paper-3">
									{currencyName(code, currencies.byCode.get(code)?.name ?? "")}
								</span>
							</li>
						))}
					</ul>
				) : (
					<p className="text-sm text-paper-3">Aún no se han elegido.</p>
				)
			) : currencies.error ? (
				<ErrorNotice
					error={currencies.error}
					onRetry={() => currencies.refetch()}
				/>
			) : currencies.isLoading ? (
				<div className="flex gap-2" role="status" aria-label="Cargando divisas">
					<Skeleton className="h-11 w-44" />
					<Skeleton className="h-11 w-44" />
				</div>
			) : (
				<>
					<CurrencyPicker
						currencies={currencies.data ?? []}
						selected={selected}
						onChange={setDraft}
					/>
					<p className="text-xs text-paper-3" aria-live="polite">
						{selected.length > 0
							? `Se ofrecen en este orden: ${selected.join(", ")}.`
							: "Sin divisas de trabajo, las listas salen por código."}
					</p>
					<FormError
						error={
							update.error
								? describeError(update.error, "settings.workspace")
								: null
						}
					/>
					<div className="flex flex-wrap gap-3">
						<Button onClick={save} disabled={!dirty || update.isPending}>
							{update.isPending ? "Guardando…" : "Guardar divisas"}
						</Button>
						{dirty && !update.isPending ? (
							<Button variant="ghost" onClick={() => setDraft(null)}>
								Descartar cambios
							</Button>
						) : null}
					</div>
				</>
			)}
		</section>
	);
}

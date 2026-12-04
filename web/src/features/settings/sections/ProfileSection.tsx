import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { TimeZoneField } from "@/components/forms/TimeZoneField";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type DescribedError, describeError } from "@/lib/errors";
import { SectionHeader } from "../components";
import { useUpdateMe } from "../hooks";
import { settingsRoutes } from "../nav";
import { canAdminister } from "../roles";
import { useHashAction } from "../use-hash-action";
import type { SectionProps } from "./types";
import { ZoneClock } from "./ZoneClock";

/** Perfil: nombre visible y zona horaria. El email no se cambia desde la web. */
export function ProfileSection({ ws, workspace, me, role }: SectionProps) {
	const id = useId();
	const [name, setName] = useState(me.display_name);
	const [zone, setZone] = useState(me.timezone);
	const [error, setError] = useState<DescribedError | null>(null);
	const [localError, setLocalError] = useState<string | null>(null);
	const update = useUpdateMe();

	useHashAction("zona", () => {
		const trigger = document.getElementById(`${id}-zone`);
		trigger?.scrollIntoView({ block: "center" });
		trigger?.focus();
		trigger?.click();
	});

	const trimmed = name.trim();
	const dirty = trimmed !== me.display_name || zone !== me.timezone;

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		if (!trimmed) {
			setLocalError("Escribe tu nombre.");
			return;
		}
		setLocalError(null);
		const body: { display_name?: string; timezone?: string } = {};
		if (trimmed !== me.display_name) body.display_name = trimmed;
		if (zone !== me.timezone) body.timezone = zone;
		update.mutate(body, {
			onSuccess: () => toast.success("Perfil guardado."),
			onError: (err) => setError(describeError(err, "settings.profile")),
		});
	};

	const nameError = localError ?? error?.fields.display_name;
	const zoneError = error?.fields.timezone;
	const general =
		error && Object.keys(error.fields).length === 0 ? error : null;
	const sharedHere = workspace.kind !== "personal";

	return (
		<section aria-labelledby="profile-title" className="flex flex-col gap-7">
			<SectionHeader id="profile-title" title="Perfil">
				Cómo te ven los demás miembros y en qué zona horaria vives.
			</SectionHeader>

			<form
				onSubmit={submit}
				noValidate
				className="flex max-w-md flex-col gap-5"
			>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-name`}>Nombre</Label>
					<Input
						id={`${id}-name`}
						value={name}
						onChange={(e) => setName(e.target.value)}
						maxLength={80}
						autoComplete="name"
						aria-invalid={Boolean(nameError)}
						aria-describedby={`${id}-name-msg`}
					/>
					<FieldMessage
						id={`${id}-name-msg`}
						error={nameError}
						hint="Aparece en Miembros y en las invitaciones que envías."
					/>
				</div>

				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-email`}>Email</Label>
					<Input
						id={`${id}-email`}
						value={me.email}
						readOnly
						aria-describedby={`${id}-email-msg`}
						className="border-rule text-paper-3"
					/>
					<FieldMessage
						id={`${id}-email-msg`}
						hint="Con él entras y te llegan las invitaciones. No se puede cambiar."
					/>
				</div>

				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-zone`}>Zona horaria</Label>
					<TimeZoneField
						id={`${id}-zone`}
						value={zone}
						onChange={setZone}
						invalid={Boolean(zoneError)}
						describedBy={`${id}-zone-msg`}
					/>
					<div id={`${id}-zone-msg`} className="flex flex-col gap-1 text-xs">
						{zoneError ? (
							<p className="font-semibold text-ink-fucsia">{zoneError}</p>
						) : null}
						<p className="text-paper-3">
							<ZoneClock zone={zone} />. Tu workspace personal corta los días en
							esta zona; los compartidos conservan la suya.
						</p>
					</div>
				</div>

				<FormError error={general} />

				<div className="flex flex-wrap items-center gap-3">
					<Button type="submit" disabled={!dirty || update.isPending}>
						{update.isPending ? "Guardando…" : "Guardar perfil"}
					</Button>
					{dirty && !update.isPending ? (
						<Button
							type="button"
							variant="ghost"
							onClick={() => {
								setName(me.display_name);
								setZone(me.timezone);
								setError(null);
								setLocalError(null);
							}}
						>
							Descartar cambios
						</Button>
					) : null}
				</div>
			</form>

			{sharedHere ? (
				<p className="max-w-[64ch] text-sm text-paper-3">
					«{workspace.name}» es compartido y usa{" "}
					<span className="text-paper">
						{workspace.timezone.replaceAll("_", " ")}
					</span>
					.{" "}
					{canAdminister(role) ? (
						<a
							href={settingsRoutes.section(ws, "workspace")}
							className="font-semibold text-ink-amarillo underline underline-offset-4"
						>
							Cambiar la zona del workspace
						</a>
					) : (
						"Solo un admin puede cambiarla."
					)}
				</p>
			) : null}
		</section>
	);
}

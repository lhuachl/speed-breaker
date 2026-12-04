import { useId, useState } from "react";
import { TimeZoneField } from "@/components/forms/TimeZoneField";
import { FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useUpdateMe, useUpdateWorkspace } from "@/features/settings/hooks";
import { canAdminister, type Role } from "@/features/settings/roles";
import { ZoneClock } from "@/features/settings/sections/ZoneClock";
import { type DescribedError, describeError } from "@/lib/errors";
import type { StepProps } from "./types";

/**
 * Confirmar la zona del workspace: con ella se corta «hoy». En el personal se
 * cambia desde el perfil (la API mueve las dos, ADR 0012); en uno compartido,
 * solo si eres admin.
 */
export function ZoneStep({ ws, workspace, update, onDone }: StepProps) {
	const id = useId();
	const [zone, setZone] = useState(workspace.timezone);
	const [error, setError] = useState<DescribedError | null>(null);
	const personal = workspace.kind === "personal";
	const editable = personal || canAdminister(workspace.role as Role | null);
	const updateMe = useUpdateMe();
	const updateWorkspace = useUpdateWorkspace(ws);
	const pending = updateMe.isPending || updateWorkspace.isPending;

	const confirm = () => {
		setError(null);
		const done = () => {
			update((s) => ({ ...s, zones: { ...s.zones, [ws]: true } }));
			onDone();
		};
		if (zone === workspace.timezone) {
			done();
			return;
		}
		const onError = (err: unknown) =>
			setError(
				describeError(
					err,
					personal ? "settings.profile" : "settings.workspace",
				),
			);
		if (personal)
			updateMe.mutate({ timezone: zone }, { onSuccess: done, onError });
		else
			updateWorkspace.mutate({ timezone: zone }, { onSuccess: done, onError });
	};

	return (
		<div className="flex flex-col gap-4">
			<p className="max-w-[62ch] text-paper-2">
				Speed-Breaker corta tus días a medianoche en esta zona: qué cuenta como
				«hoy», la semana y los informes de horas y dinero. La tomamos de tu
				navegador al registrarte; confírmala o cámbiala.
			</p>
			<div className="flex max-w-md flex-col gap-2">
				<Label htmlFor={`${id}-zone`}>Zona horaria</Label>
				{editable ? (
					<TimeZoneField
						id={`${id}-zone`}
						value={zone}
						onChange={setZone}
						describedBy={`${id}-zone-msg`}
					/>
				) : (
					<p id={`${id}-zone`} className="font-semibold text-paper">
						{workspace.timezone.replaceAll("_", " ")}
					</p>
				)}
				<p id={`${id}-zone-msg`} className="text-xs text-paper-3">
					<ZoneClock zone={zone} />.
					{editable
						? personal
							? " También queda como la zona de tu perfil."
							: ""
						: " Solo un admin puede cambiar la zona de este workspace."}
				</p>
			</div>
			<FormError error={error} />
			<Button onClick={confirm} disabled={pending} className="self-start">
				{pending
					? "Guardando…"
					: zone === workspace.timezone
						? "Es la correcta"
						: "Guardar zona"}
			</Button>
		</div>
	);
}

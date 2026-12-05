import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	useCreateWorkspace,
	useWorkspaces,
	type Workspace,
} from "@/hooks/use-workspaces";
import { type DescribedError, describeError } from "@/lib/errors";
import { go } from "@/lib/navigation";
import { routes } from "@/lib/routes";
import {
	ConfirmDialog,
	RoleBadge,
	SectionHeader,
	TableSkeleton,
	useConfirm,
} from "../components";
import { useLeaveWorkspace } from "../hooks";
import { settingsRoutes } from "../nav";
import { canLeave, type Role } from "../roles";
import { useHashAction } from "../use-hash-action";
import type { SectionProps } from "./types";

/** Los workspaces del usuario: cambiar a otro, crear uno compartido o salir. */
export function WorkspacesSection({ ws, me }: SectionProps) {
	const workspaces = useWorkspaces();
	const leave = useLeaveWorkspace();
	const confirm = useConfirm<Workspace>();
	const [leaveError, setLeaveError] = useState<DescribedError | null>(null);

	const confirmLeave = () => {
		const target = confirm.target;
		if (!target) return;
		setLeaveError(null);
		leave.mutate(
			{ ws: target.id, userId: me.id },
			{
				onSuccess: () => {
					confirm.close();
					toast.success(`Saliste de «${target.name}».`);
					if (target.id === ws) {
						const personal = workspaces.data?.find(
							(w) => w.kind === "personal",
						);
						void go(personal ? routes.hoy(personal.id) : "/");
					}
				},
				onError: (error) =>
					setLeaveError(describeError(error, "settings.leave")),
			},
		);
	};

	return (
		<section aria-labelledby="workspaces-title" className="flex flex-col gap-7">
			<SectionHeader id="workspaces-title" title="Tus workspaces">
				Uno personal, siempre tuyo, y los compartidos a los que te invitaron o
				que creaste. Cada uno tiene sus proyectos, páginas y finanzas.
			</SectionHeader>

			{workspaces.error ? (
				<ErrorNotice
					error={workspaces.error}
					onRetry={() => workspaces.refetch()}
				/>
			) : workspaces.isLoading ? (
				<TableSkeleton label="Cargando workspaces" />
			) : (
				<table className="w-full border-collapse text-left text-sm">
					<caption className="sr-only">
						Workspaces de los que eres miembro
					</caption>
					<thead>
						<tr className="border-b border-rule">
							<th
								scope="col"
								className="label-caps w-[50%] py-2 pr-3 md:w-[40%]"
							>
								Workspace
							</th>
							<th scope="col" className="label-caps px-3 py-2">
								Tu rol
							</th>
							<th
								scope="col"
								className="label-caps hidden px-3 py-2 md:table-cell"
							>
								Zona horaria
							</th>
							<th scope="col" className="py-2 pl-3">
								<span className="sr-only">Acciones</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{(workspaces.data ?? []).map((w) => {
							const current = w.id === ws;
							const role = (w.role ?? null) as Role | null;
							return (
								<tr
									key={w.id}
									className="border-b border-rule-soft align-middle"
								>
									<td className="max-w-0 py-3 pr-3">
										<div className="flex min-w-0 flex-col">
											<span className="truncate font-semibold text-paper">
												{w.name}
											</span>
											<span className="text-xs text-paper-3">
												{w.kind === "personal" ? "Personal" : "Compartido"}
												{current ? (
													<span className="ml-2 font-semibold text-ink-amarillo">
														· estás aquí
													</span>
												) : null}
											</span>
										</div>
									</td>
									<td className="px-3 py-3 whitespace-nowrap">
										{role ? <RoleBadge role={role} /> : null}
									</td>
									<td className="hidden px-3 py-3 whitespace-nowrap text-paper-3 md:table-cell">
										{w.timezone.replaceAll("_", " ")}
									</td>
									<td className="py-3 pl-3 text-right whitespace-nowrap">
										<div className="flex justify-end gap-1">
											{current ? null : (
												<Button asChild variant="ghost" size="sm">
													<a
														href={routes.hoy(w.id)}
														aria-label={`Abrir ${w.name}`}
													>
														Abrir
													</a>
												</Button>
											)}
											{canLeave(role) ? (
												<Button
													variant="ghost"
													size="sm"
													onClick={() => {
														setLeaveError(null);
														confirm.ask(w);
													}}
													aria-label={`Salir de ${w.name}`}
												>
													Salir
												</Button>
											) : null}
										</div>
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			)}
			<p className="max-w-[64ch] text-xs text-paper-3">
				El propietario no puede salir de su workspace: se quedaría sin dueño. Tu
				workspace personal es siempre tuyo.
			</p>

			<CreateWorkspaceForm />

			<ConfirmDialog
				open={confirm.open}
				onOpenChange={(open) => !open && confirm.close()}
				title="Salir del workspace"
				description={
					confirm.target ? (
						<p>
							Dejas de ver{" "}
							<strong className="text-paper">«{confirm.target.name}»</strong>:
							sus proyectos, páginas y finanzas. Lo que creaste se queda allí.
							Para volver, alguien tendrá que invitarte otra vez.
						</p>
					) : null
				}
				confirmLabel="Salir"
				pendingLabel="Saliendo…"
				pending={leave.isPending}
				onConfirm={confirmLeave}
				error={<FormError error={leaveError} />}
			/>
		</section>
	);
}

function CreateWorkspaceForm() {
	const id = useId();
	const [name, setName] = useState("");
	const [error, setError] = useState<DescribedError | null>(null);
	const [localError, setLocalError] = useState<string | null>(null);
	const create = useCreateWorkspace();

	useHashAction("crear", () => {
		const input = document.getElementById(`${id}-name`);
		input?.scrollIntoView({ block: "center" });
		input?.focus();
	});

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		const trimmed = name.trim();
		if (!trimmed) {
			setLocalError("Escribe un nombre para el workspace.");
			return;
		}
		setLocalError(null);
		create.mutate(trimmed, {
			onSuccess: (workspace) => {
				setName("");
				toast.success(
					`«${workspace.name}» creado. Invita a quien trabaje contigo.`,
				);
				void go(settingsRoutes.section(workspace.id, "invitaciones"));
			},
			onError: (err) => setError(describeError(err, "workspaces.create")),
		});
	};

	const nameError = localError ?? error?.fields.name;
	const general =
		error && Object.keys(error.fields).length === 0 ? error : null;

	return (
		<form
			onSubmit={submit}
			noValidate
			aria-labelledby={`${id}-title`}
			className="flex max-w-2xl flex-col gap-4 border border-rule p-[18px]"
		>
			<h3 id={`${id}-title`} className="display text-[30px] leading-none">
				Crear un workspace compartido
			</h3>
			<p className="text-sm text-paper-2">
				Para un cliente o un equipo: entras como propietario y toma tu zona
				horaria, que podrás cambiar después.
			</p>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${id}-name`}>Nombre</Label>
				<div className="flex flex-col gap-3 sm:flex-row">
					<Input
						id={`${id}-name`}
						value={name}
						onChange={(e) => setName(e.target.value)}
						maxLength={120}
						autoComplete="off"
						placeholder="p. ej. Estudio · cliente"
						aria-invalid={Boolean(nameError)}
						aria-describedby={`${id}-name-msg`}
					/>
					<Button type="submit" disabled={create.isPending}>
						{create.isPending ? "Creando…" : "Crear workspace"}
					</Button>
				</div>
				<FieldMessage id={`${id}-name-msg`} error={nameError} />
			</div>
			<FormError error={general} />
		</form>
	);
}

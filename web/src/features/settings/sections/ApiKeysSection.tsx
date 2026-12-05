import { KeyRoundIcon, PlusIcon } from "lucide-react";
import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FieldMessage, FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { type DescribedError, describeError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
	ConfirmDialog,
	formatDay,
	LoadMore,
	ReadOnlyNotice,
	RoleBadge,
	SectionHeader,
	TableSkeleton,
	useConfirm,
} from "../components";
import {
	type ApiKey,
	useApiKeys,
	useCreateApiKey,
	useRevokeApiKey,
} from "../hooks";
import {
	canAdminister,
	grantableRoles,
	type Role,
	roleDescription,
	roleName,
} from "../roles";
import { SecretReveal } from "../SecretReveal";
import { useHashAction } from "../use-hash-action";
import type { SectionProps } from "./types";

/** API keys del workspace: crear (secreto visible una vez), listar y revocar. Solo admins. */
export function ApiKeysSection({ ws, role }: SectionProps) {
	const admin = canAdminister(role);
	const keys = useApiKeys(ws, admin);
	const revoke = useRevokeApiKey(ws);
	const confirm = useConfirm<ApiKey>();
	const [creating, setCreating] = useState(false);
	const [revokeError, setRevokeError] = useState<DescribedError | null>(null);

	useHashAction("crear", () => {
		if (admin) setCreating(true);
	});

	const confirmRevoke = () => {
		const target = confirm.target;
		if (!target) return;
		setRevokeError(null);
		revoke.mutate(target.id, {
			onSuccess: () => {
				confirm.close();
				toast.success(`API key «${target.name}» revocada.`);
			},
			onError: (error) =>
				setRevokeError(describeError(error, "settings.apikeys.revoke")),
		});
	};

	return (
		<section aria-labelledby="apikeys-title" className="flex flex-col gap-6">
			<SectionHeader
				id="apikeys-title"
				title="API keys"
				action={
					admin ? (
						<Button onClick={() => setCreating(true)}>
							<PlusIcon aria-hidden="true" />
							Crear API key
						</Button>
					) : null
				}
			>
				Para scripts e integraciones que usan la API de este workspace sin tu
				contraseña. Cada clave actúa con su rol, nunca por encima del tuyo.
			</SectionHeader>

			{!admin ? (
				<ReadOnlyNotice role={role}>
					Solo los admins y el propietario crean, ven y revocan las API keys de
					este workspace.
				</ReadOnlyNotice>
			) : keys.error ? (
				<ErrorNotice
					error={keys.error}
					scope="settings.apikeys"
					onRetry={() => keys.refetch()}
				/>
			) : keys.isLoading ? (
				<TableSkeleton rows={2} label="Cargando API keys" />
			) : keys.items.length === 0 ? (
				<div className="flex max-w-2xl flex-col items-start gap-3 border border-rule p-5">
					<KeyRoundIcon aria-hidden="true" className="size-6 text-ink-cian" />
					<h3 className="display text-[30px] leading-none">Sin API keys</h3>
					<p className="text-sm text-paper-2">
						Crea una para conectar una hoja de cálculo, un script de facturación
						u otra herramienta. Verás la clave entera una sola vez; después solo
						su prefijo.
					</p>
					<Button onClick={() => setCreating(true)} variant="outline">
						<PlusIcon aria-hidden="true" />
						Crear la primera
					</Button>
				</div>
			) : (
				<div>
					<table className="w-full border-collapse text-left text-sm">
						<caption className="sr-only">API keys del workspace</caption>
						<thead>
							<tr className="border-b border-rule">
								<th
									scope="col"
									className="label-caps w-[50%] py-2 pr-3 md:w-[36%]"
								>
									Nombre
								</th>
								<th scope="col" className="label-caps px-3 py-2">
									Rol
								</th>
								<th
									scope="col"
									className="label-caps hidden px-3 py-2 md:table-cell"
								>
									Creada
								</th>
								<th
									scope="col"
									className="label-caps hidden px-3 py-2 sm:table-cell"
								>
									Último uso
								</th>
								<th scope="col" className="py-2 pl-3">
									<span className="sr-only">Acciones</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{keys.items.map((key) => {
								const revoked = Boolean(key.revoked_at);
								return (
									<tr
										key={key.id}
										className="border-b border-rule-soft align-middle"
									>
										<td className="max-w-0 py-3 pr-3">
											<div className="flex min-w-0 flex-col gap-0.5">
												<span
													className={cn(
														"truncate font-semibold",
														revoked
															? "text-paper-3 line-through decoration-ink-fucsia decoration-2"
															: "text-paper",
													)}
												>
													{key.name}
												</span>
												<code className="truncate font-mono text-xs text-paper-3">
													sbk_{key.prefix}_…
												</code>
											</div>
										</td>
										<td className="px-3 py-3 whitespace-nowrap">
											<RoleBadge role={key.role} />
										</td>
										<td className="tabular hidden px-3 py-3 whitespace-nowrap text-paper-3 md:table-cell">
											{formatDay(key.created_at)}
										</td>
										<td className="tabular hidden px-3 py-3 whitespace-nowrap text-paper-3 sm:table-cell">
											{key.last_used_at ? formatDay(key.last_used_at) : "Nunca"}
										</td>
										<td className="py-3 pl-3 text-right whitespace-nowrap">
											{revoked ? (
												<span className="text-xs font-semibold text-ink-fucsia">
													Revocada {formatDay(key.revoked_at)}
												</span>
											) : (
												<Button
													variant="ghost"
													size="sm"
													onClick={() => {
														setRevokeError(null);
														confirm.ask(key);
													}}
													aria-label={`Revocar la API key ${key.name}`}
												>
													Revocar
												</Button>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
					<LoadMore
						hasNextPage={keys.hasNextPage}
						isFetchingNextPage={keys.isFetchingNextPage}
						onLoadMore={() => keys.fetchNextPage()}
					/>
				</div>
			)}

			{admin ? (
				<CreateApiKeyDialog
					ws={ws}
					role={role}
					open={creating}
					onOpenChange={setCreating}
				/>
			) : null}

			<ConfirmDialog
				open={confirm.open}
				onOpenChange={(open) => !open && confirm.close()}
				title="Revocar API key"
				description={
					confirm.target ? (
						<p>
							Lo que use{" "}
							<strong className="text-paper">«{confirm.target.name}»</strong>{" "}
							dejará de funcionar en su próxima petición. No se puede deshacer.
						</p>
					) : null
				}
				confirmLabel="Revocar"
				pendingLabel="Revocando…"
				pending={revoke.isPending}
				onConfirm={confirmRevoke}
				error={<FormError error={revokeError} />}
			/>
		</section>
	);
}

/**
 * Crear una API key en dos pasos dentro del mismo diálogo: nombre y rol, y
 * después el secreto, una sola vez. Al cerrar se borra todo: el token solo
 * vive en el resultado de la mutación (`gcTime: 0`) y `reset()` lo suelta.
 */
function CreateApiKeyDialog({
	ws,
	role,
	open,
	onOpenChange,
}: {
	ws: string;
	role: Role | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const id = useId();
	const roles = grantableRoles(role);
	const create = useCreateApiKey(ws);
	const [name, setName] = useState("");
	const [keyRole, setKeyRole] = useState<Role>("viewer");
	const [error, setError] = useState<DescribedError | null>(null);
	const [localError, setLocalError] = useState<string | null>(null);
	const created = create.data;

	const close = () => {
		onOpenChange(false);
		create.reset();
		setName("");
		setKeyRole("viewer");
		setError(null);
		setLocalError(null);
	};

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		const trimmed = name.trim();
		if (!trimmed) {
			setLocalError("Ponle un nombre: te dirá para qué es al revisarlas.");
			return;
		}
		setLocalError(null);
		create.mutate(
			{ name: trimmed, role: keyRole },
			{
				onError: (err) =>
					setError(describeError(err, "settings.apikeys.create")),
			},
		);
	};

	const nameError = localError ?? error?.fields.name;
	const general =
		error && Object.keys(error.fields).length === 0 ? error : null;

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => (next ? onOpenChange(true) : close())}
		>
			<DialogContent
				// Con el secreto a la vista, un clic fuera no debe perderlo sin querer.
				onInteractOutside={(event) => created && event.preventDefault()}
			>
				{created ? (
					<>
						<DialogHeader>
							<DialogTitle className="display text-3xl font-normal">
								Tu API key
							</DialogTitle>
							<DialogDescription className="text-paper-3">
								Creada con rol {roleName(created.key.role).toLowerCase()}.
							</DialogDescription>
						</DialogHeader>
						<SecretReveal
							token={created.token}
							name={created.key.name}
							onDone={close}
						/>
					</>
				) : (
					<form onSubmit={submit} noValidate className="flex flex-col gap-5">
						<DialogHeader>
							<DialogTitle className="display text-3xl font-normal">
								Nueva API key
							</DialogTitle>
							<DialogDescription className="text-paper-3">
								Actúa en este workspace con el rol que elijas, nunca por encima
								del tuyo.
							</DialogDescription>
						</DialogHeader>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-name`}>Nombre</Label>
							<Input
								id={`${id}-name`}
								value={name}
								onChange={(e) => setName(e.target.value)}
								maxLength={80}
								autoComplete="off"
								placeholder="p. ej. Script de facturación"
								aria-invalid={Boolean(nameError)}
								aria-describedby={`${id}-name-msg`}
							/>
							<FieldMessage id={`${id}-name-msg`} error={nameError} />
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor={`${id}-role`}>Rol</Label>
							<Select
								value={keyRole}
								onValueChange={(value) => setKeyRole(value as Role)}
							>
								<SelectTrigger
									id={`${id}-role`}
									className="w-full"
									aria-describedby={`${id}-role-msg`}
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{roles.map((option) => (
										<SelectItem key={option} value={option}>
											{roleName(option)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<p id={`${id}-role-msg`} className="text-xs text-paper-3">
								{roleDescription(keyRole)} Empieza por el mínimo que necesite.
							</p>
						</div>
						<FormError error={general} />
						<DialogFooter>
							<Button type="button" variant="ghost" onClick={close}>
								Cancelar
							</Button>
							<Button type="submit" disabled={create.isPending}>
								{create.isPending ? "Creando…" : "Crear API key"}
							</Button>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}

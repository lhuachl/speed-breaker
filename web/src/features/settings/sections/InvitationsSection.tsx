import { MailIcon, MailXIcon } from "lucide-react";
import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { type MarkState, StateMark } from "@/components/ink/StateMark";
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
import { type DescribedError, describeError } from "@/lib/errors";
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
	type Invitation,
	useCreateInvitation,
	useInvitations,
	useRevokeInvitation,
} from "../hooks";
import {
	canAdminister,
	grantableRoles,
	type Role,
	roleDescription,
	roleName,
} from "../roles";
import { useHashAction } from "../use-hash-action";
import type { SectionProps } from "./types";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const STATUS: Record<string, { mark: MarkState; label: string }> = {
	pending: { mark: "pending", label: "Pendiente" },
	accepted: { mark: "done", label: "Aceptada" },
	revoked: { mark: "struck", label: "Revocada" },
	expired: { mark: "struck", label: "Caducada" },
};

/** Invitar por email con un rol, ver las pendientes y revocarlas. Solo admins. */
export function InvitationsSection({ ws, workspace, role }: SectionProps) {
	const admin = canAdminister(role);
	const invitations = useInvitations(ws, admin);
	const revoke = useRevokeInvitation(ws);
	const confirm = useConfirm<Invitation>();
	const [revokeError, setRevokeError] = useState<DescribedError | null>(null);

	const pending = invitations.items.filter((i) => i.status === "pending");
	const history = invitations.items.filter((i) => i.status !== "pending");

	const confirmRevoke = () => {
		const target = confirm.target;
		if (!target) return;
		setRevokeError(null);
		revoke.mutate(target.id, {
			onSuccess: () => {
				confirm.close();
				toast.success(`Invitación a ${target.email} revocada.`);
			},
			onError: (error) =>
				setRevokeError(describeError(error, "settings.invitations.revoke")),
		});
	};

	return (
		<section
			aria-labelledby="invitations-title"
			className="flex flex-col gap-7"
		>
			<SectionHeader id="invitations-title" title="Invitaciones">
				Invita a alguien a «{workspace.name}» por email. Entra con el rol que
				elijas cuando acepte desde el correo.
			</SectionHeader>

			{!admin ? (
				<ReadOnlyNotice role={role}>
					Solo los admins y el propietario invitan a gente y ven las
					invitaciones pendientes. Si necesitas a alguien más, pídeselo a uno de
					ellos (los ves en Miembros).
				</ReadOnlyNotice>
			) : (
				<>
					<InviteForm ws={ws} role={role} />

					<div className="flex flex-col gap-3">
						<h3 className="display text-[30px] leading-none">Pendientes</h3>
						{invitations.error ? (
							<ErrorNotice
								error={invitations.error}
								scope="settings.invitations"
								onRetry={() => invitations.refetch()}
							/>
						) : invitations.isLoading ? (
							<TableSkeleton rows={2} label="Cargando invitaciones" />
						) : pending.length === 0 ? (
							<p className="max-w-[60ch] border border-rule p-4 text-sm text-paper-2">
								No hay invitaciones esperando respuesta. Cuando invites a
								alguien, aparecerá aquí hasta que acepte, caduque o la revoques.
							</p>
						) : (
							<InvitationTable
								items={pending}
								onRevoke={(invitation) => {
									setRevokeError(null);
									confirm.ask(invitation);
								}}
								caption="Invitaciones pendientes"
							/>
						)}
					</div>

					{history.length > 0 ? (
						<details className="flex flex-col gap-3">
							<summary className="cursor-pointer text-sm font-semibold text-paper-2 hover:text-paper">
								Historial ({history.length}): aceptadas, revocadas y caducadas
							</summary>
							<div className="mt-3">
								<InvitationTable
									items={history}
									caption="Historial de invitaciones"
								/>
							</div>
						</details>
					) : null}

					<LoadMore
						hasNextPage={invitations.hasNextPage}
						isFetchingNextPage={invitations.isFetchingNextPage}
						onLoadMore={() => invitations.fetchNextPage()}
					/>
				</>
			)}

			<ConfirmDialog
				open={confirm.open}
				onOpenChange={(open) => !open && confirm.close()}
				title="Revocar invitación"
				description={
					confirm.target ? (
						<p>
							El enlace que recibió{" "}
							<strong className="text-paper">{confirm.target.email}</strong>{" "}
							deja de valer. Si cambias de idea, invítale de nuevo.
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

function InvitationTable({
	items,
	onRevoke,
	caption,
}: {
	items: Invitation[];
	onRevoke?: (invitation: Invitation) => void;
	caption: string;
}) {
	return (
		<table className="w-full border-collapse text-left text-sm">
			<caption className="sr-only">{caption}</caption>
			<thead>
				<tr className="border-b border-rule">
					<th scope="col" className="w-8 py-2 pr-1.5">
						<span className="sr-only">Estado</span>
					</th>
					<th scope="col" className="label-caps w-[55%] px-1.5 py-2 md:w-[42%]">
						Email
					</th>
					<th scope="col" className="label-caps px-3 py-2">
						Rol
					</th>
					<th scope="col" className="label-caps hidden px-3 py-2 md:table-cell">
						{onRevoke ? "Caduca" : "Enviada"}
					</th>
					{onRevoke ? (
						<th scope="col" className="py-2 pl-3">
							<span className="sr-only">Acciones</span>
						</th>
					) : null}
				</tr>
			</thead>
			<tbody>
				{items.map((invitation) => {
					const status = STATUS[invitation.status] ?? STATUS.pending;
					return (
						<tr
							key={invitation.id}
							className="border-b border-rule-soft align-middle"
						>
							<td className="py-3 pr-1.5">
								<StateMark
									state={status?.mark ?? "pending"}
									label={status?.label}
								/>
							</td>
							<td
								className={
									invitation.status === "pending"
										? "max-w-0 truncate px-1.5 py-3 font-semibold text-paper"
										: "max-w-0 truncate px-1.5 py-3 text-paper-3"
								}
							>
								{invitation.email}
								<span className="block text-xs font-normal text-paper-3 md:hidden">
									{status?.label}
								</span>
							</td>
							<td className="px-3 py-3 whitespace-nowrap">
								<RoleBadge role={invitation.role} />
							</td>
							<td className="tabular hidden px-3 py-3 whitespace-nowrap text-paper-3 md:table-cell">
								{formatDay(
									onRevoke ? invitation.expires_at : invitation.created_at,
								)}
							</td>
							{onRevoke ? (
								<td className="py-3 pl-3 text-right">
									<Button
										variant="ghost"
										size="sm"
										onClick={() => onRevoke(invitation)}
										aria-label={`Revocar la invitación a ${invitation.email}`}
									>
										Revocar
									</Button>
								</td>
							) : null}
						</tr>
					);
				})}
			</tbody>
		</table>
	);
}

function InviteForm({ ws, role }: { ws: string; role: Role | null }) {
	const id = useId();
	const roles = grantableRoles(role);
	const [email, setEmail] = useState("");
	const [inviteRole, setInviteRole] = useState<Role>("editor");
	const [localError, setLocalError] = useState<string | null>(null);
	const [error, setError] = useState<DescribedError | null>(null);
	const create = useCreateInvitation(ws);

	useHashAction("invitar", () => {
		const input = document.getElementById(`${id}-email`);
		input?.scrollIntoView({ block: "center" });
		input?.focus();
	});

	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		setError(null);
		const value = email.trim();
		if (!EMAIL.test(value)) {
			setLocalError("Escribe un email válido, como nombre@dominio.com.");
			return;
		}
		setLocalError(null);
		create.mutate(
			{ email: value, role: inviteRole },
			{
				onSuccess: (invitation) => {
					setEmail("");
					toast.success(`Invitación enviada a ${invitation.email}.`);
				},
				onError: (err) => setError(describeError(err, "settings.invite")),
			},
		);
	};

	const mailOff = error?.code === "SERVICE_UNAVAILABLE";
	const emailError = localError ?? error?.fields.email;
	const general =
		error && !mailOff && Object.keys(error.fields).length === 0 ? error : null;

	return (
		<form
			onSubmit={submit}
			noValidate
			className="flex max-w-2xl flex-col gap-4 border border-rule p-[18px]"
			aria-labelledby={`${id}-title`}
		>
			<h3 id={`${id}-title`} className="display text-[30px] leading-none">
				Invitar a alguien
			</h3>
			<div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-email`}>Email</Label>
					<Input
						id={`${id}-email`}
						type="email"
						inputMode="email"
						autoComplete="off"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						placeholder="p. ej. nombre@dominio.com"
						aria-invalid={Boolean(emailError)}
						aria-describedby={`${id}-email-msg`}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-role`}>Rol</Label>
					<Select
						value={inviteRole}
						onValueChange={(value) => setInviteRole(value as Role)}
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
				</div>
				<div className="flex flex-col gap-1 sm:col-span-2">
					<FieldMessage id={`${id}-email-msg`} error={emailError} />
					<p id={`${id}-role-msg`} className="text-xs text-paper-3">
						{roleName(inviteRole)}: {roleDescription(inviteRole)}
					</p>
				</div>
			</div>

			<p className="flex items-start gap-2 text-xs text-paper-3">
				<MailIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
				<span>
					El enlace para aceptar viaja solo por correo: no se muestra aquí ni se
					puede copiar. Solo vale para ese email y caduca a los 7 días.
				</span>
			</p>

			{mailOff ? (
				<div
					role="alert"
					className="flex items-start gap-3 border border-ink-naranja p-3 text-sm"
				>
					<MailXIcon
						aria-hidden="true"
						className="mt-0.5 size-4 shrink-0 text-ink-naranja"
					/>
					<div className="flex flex-col gap-1">
						<p className="font-semibold text-paper">Sin correo saliente</p>
						<p className="text-paper-2">{error?.title}</p>
					</div>
				</div>
			) : null}
			<FormError error={general} />

			<Button
				type="submit"
				className="self-start"
				disabled={create.isPending || !email.trim()}
			>
				{create.isPending ? "Enviando…" : "Enviar invitación"}
			</Button>
		</form>
	);
}

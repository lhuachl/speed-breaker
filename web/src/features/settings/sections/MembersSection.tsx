import { UserMinusIcon, UserPlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FormError } from "@/components/states/FormError";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { describeError } from "@/lib/errors";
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
	type Member,
	useChangeRole,
	useMembers,
	useRemoveMember,
	useTransferOwnership,
} from "../hooks";
import { settingsRoutes } from "../nav";
import {
	canAdminister,
	canManageMember,
	grantableRoles,
	type Role,
	roleDescription,
	roleName,
} from "../roles";
import type { SectionProps } from "./types";

/** Miembros con su rol. Los admins cambian roles y quitan miembros dentro de las reglas. */
export function MembersSection({ ws, workspace, me, role }: SectionProps) {
	const members = useMembers(ws);
	const changeRole = useChangeRole(ws);
	const remove = useRemoveMember(ws);
	const confirm = useConfirm<Member>();
	const [removeError, setRemoveError] = useState<ReturnType<
		typeof describeError
	> | null>(null);
	const admin = canAdminister(role);
	const grantable = grantableRoles(role);

	const onRoleChange = (member: Member, next: Role) => {
		if (next === member.role) return;
		changeRole.mutate(
			{ userId: member.user_id, role: next },
			{
				onSuccess: () =>
					toast.success(
						`${member.display_name} ahora es ${roleName(next).toLowerCase()}.`,
					),
				onError: (error) =>
					toast.error(describeError(error, "settings.members.role").title),
			},
		);
	};

	const confirmRemove = () => {
		const target = confirm.target;
		if (!target) return;
		setRemoveError(null);
		remove.mutate(target.user_id, {
			onSuccess: () => {
				confirm.close();
				toast.success(`${target.display_name} ya no es miembro.`);
			},
			onError: (error) =>
				setRemoveError(describeError(error, "settings.members.remove")),
		});
	};

	return (
		<section aria-labelledby="members-title" className="flex flex-col gap-6">
			<SectionHeader
				id="members-title"
				title="Miembros"
				action={
					admin ? (
						<Button asChild variant="outline">
							<a href={settingsRoutes.action(ws, "invitaciones", "invitar")}>
								<UserPlusIcon aria-hidden="true" />
								Invitar miembro
							</a>
						</Button>
					) : null
				}
			>
				Quién trabaja en este workspace y qué puede hacer cada uno.
			</SectionHeader>

			{!admin ? (
				<ReadOnlyNotice role={role}>
					Ves quién está y con qué rol. Solo los admins y el propietario cambian
					roles, quitan miembros o invitan a alguien.
				</ReadOnlyNotice>
			) : null}

			{members.error ? (
				<ErrorNotice
					error={members.error}
					scope="settings.members"
					onRetry={() => members.refetch()}
				/>
			) : members.isLoading ? (
				<TableSkeleton label="Cargando miembros" />
			) : (
				<div>
					<table className="w-full border-collapse text-left text-sm">
						<caption className="sr-only">
							Miembros del workspace y su rol
						</caption>
						<thead>
							<tr className="border-b border-rule">
								<th
									scope="col"
									className="label-caps w-[48%] py-2 pr-3 md:w-[40%]"
								>
									Miembro
								</th>
								<th scope="col" className="label-caps px-3 py-2">
									Rol
								</th>
								<th
									scope="col"
									className="label-caps hidden px-3 py-2 md:table-cell"
								>
									Desde
								</th>
								{admin ? (
									<th scope="col" className="py-2 pl-3">
										<span className="sr-only">Acciones</span>
									</th>
								) : null}
							</tr>
						</thead>
						<tbody>
							{members.items.map((member) => {
								const self = member.user_id === me.id;
								const manageable = canManageMember(role, member.role, self);
								return (
									<tr
										key={member.user_id}
										className="border-b border-rule-soft align-middle"
									>
										<td className="max-w-0 py-3 pr-3">
											<div className="flex min-w-0 flex-col">
												<span className="font-semibold text-paper [overflow-wrap:anywhere] md:truncate">
													{member.display_name}
													{self ? (
														<span className="ml-2 text-xs font-normal text-paper-3">
															(tú)
														</span>
													) : null}
												</span>
												<span className="text-xs text-paper-3 [overflow-wrap:anywhere] md:truncate">
													{member.email}
												</span>
											</div>
										</td>
										<td className="px-3 py-3 whitespace-nowrap">
											{manageable ? (
												<Select
													value={member.role}
													onValueChange={(next) =>
														onRoleChange(member, next as Role)
													}
													disabled={
														changeRole.isPending &&
														changeRole.variables?.userId === member.user_id
													}
												>
													<SelectTrigger
														size="sm"
														className="w-[7.5rem] sm:w-[8.5rem]"
														aria-label={`Rol de ${member.display_name}`}
													>
														<SelectValue />
													</SelectTrigger>
													<SelectContent>
														{grantable.map((option) => (
															<SelectItem key={option} value={option}>
																{roleName(option)}
															</SelectItem>
														))}
													</SelectContent>
												</Select>
											) : (
												<RoleBadge role={member.role} />
											)}
										</td>
										<td className="tabular hidden px-3 py-3 whitespace-nowrap text-paper-3 md:table-cell">
											{formatDay(member.joined_at)}
										</td>
										{admin ? (
											<td className="py-3 pl-3 text-right">
												{manageable ? (
													<Button
														variant="ghost"
														size="sm"
														onClick={() => {
															setRemoveError(null);
															confirm.ask(member);
														}}
														aria-label={`Quitar a ${member.display_name}`}
													>
														<UserMinusIcon aria-hidden="true" />
														<span className="hidden sm:inline">Quitar</span>
													</Button>
												) : null}
											</td>
										) : null}
									</tr>
								);
							})}
						</tbody>
					</table>
					<LoadMore
						hasNextPage={members.hasNextPage}
						isFetchingNextPage={members.isFetchingNextPage}
						onLoadMore={() => members.fetchNextPage()}
					/>
				</div>
			)}

			<RoleLegend />

			{role === "owner" && workspace.kind === "shared" && members.data ? (
				<TransferOwnership
					ws={ws}
					workspaceName={workspace.name}
					candidates={members.items.filter((m) => m.user_id !== me.id)}
					hasMore={Boolean(members.hasNextPage)}
				/>
			) : null}

			<ConfirmDialog
				open={confirm.open}
				onOpenChange={(open) => !open && confirm.close()}
				title="Quitar del workspace"
				description={
					confirm.target ? (
						<p>
							<strong className="text-paper">
								{confirm.target.display_name}
							</strong>{" "}
							({confirm.target.email}) deja de ver este workspace al instante.
							Lo que creó se queda. Para volver necesitará otra invitación.
						</p>
					) : null
				}
				confirmLabel="Quitar"
				pendingLabel="Quitando…"
				pending={remove.isPending}
				onConfirm={confirmRemove}
				error={<FormError error={removeError} />}
			/>
		</section>
	);
}

/**
 * El owner cede el workspace a otro miembro y queda como admin. Solo en
 * workspaces compartidos: el personal no se transfiere.
 */
function TransferOwnership({
	ws,
	workspaceName,
	candidates,
	hasMore,
}: {
	ws: string;
	workspaceName: string;
	candidates: Member[];
	hasMore: boolean;
}) {
	const id = useId();
	const transfer = useTransferOwnership(ws);
	const confirm = useConfirm<Member>();
	const [chosen, setChosen] = useState("");
	const target = candidates.find((member) => member.user_id === chosen);

	const run = () => {
		const next = confirm.target;
		if (!next) return;
		transfer.mutate(next.user_id, {
			onSuccess: () => {
				confirm.close();
				toast.success(
					`${next.display_name} es ahora propietario. Tú quedas como admin.`,
				);
			},
		});
	};

	return (
		<section
			aria-labelledby={`${id}-title`}
			className="flex max-w-2xl flex-col gap-4 border-t border-rule pt-7"
		>
			<div className="flex flex-col gap-2">
				<h3 id={`${id}-title`} className="display text-[30px] leading-none">
					Transferir propiedad
				</h3>
				<p className="text-sm text-paper-2">
					Otra persona pasa a ser propietaria de este workspace y tú quedas como
					admin. Después podrás salir si quieres.
				</p>
			</div>
			{candidates.length === 0 ? (
				<p className="text-sm text-paper-3">
					No hay a quién transferirlo: primero{" "}
					<a
						href={settingsRoutes.action(ws, "invitaciones", "invitar")}
						className="font-semibold text-paper underline underline-offset-4"
					>
						invita a alguien
					</a>
					.
				</p>
			) : (
				<div className="flex flex-wrap items-end gap-3">
					<div className="flex w-full flex-col gap-2 sm:w-72">
						<Label htmlFor={`${id}-member`}>Nuevo propietario</Label>
						<Select value={chosen} onValueChange={setChosen}>
							<SelectTrigger id={`${id}-member`} className="w-full">
								<SelectValue placeholder="Elegir miembro" />
							</SelectTrigger>
							<SelectContent>
								{candidates.map((member) => (
									<SelectItem key={member.user_id} value={member.user_id}>
										{member.display_name}
										<span className="text-paper-3">
											{roleName(member.role)}
										</span>
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<Button
						variant="outline"
						disabled={!target}
						onClick={() => {
							transfer.reset();
							if (target) confirm.ask(target);
						}}
					>
						Transferir propiedad
					</Button>
				</div>
			)}
			{hasMore ? (
				<p className="text-xs text-paper-3">
					Pulsa «Cargar más» en la tabla para ver al resto de miembros.
				</p>
			) : null}

			<ConfirmDialog
				open={confirm.open}
				onOpenChange={(open) => !open && confirm.close()}
				title="Transferir propiedad"
				description={
					confirm.target ? (
						<div className="flex flex-col gap-3">
							<p>
								<strong className="text-paper">
									{confirm.target.display_name}
								</strong>{" "}
								({confirm.target.email}) pasa a ser propietario de{" "}
								<strong className="text-paper">{workspaceName}</strong>.
							</p>
							<ul className="flex list-disc flex-col gap-1 pl-4">
								<li>Tú quedas como admin y sigues gestionando el equipo.</li>
								<li>No podrás cambiar su rol ni quitarlo.</li>
								<li>Solo esa persona podrá devolverte la propiedad.</li>
							</ul>
						</div>
					) : null
				}
				confirmLabel="Transferir propiedad"
				pendingLabel="Transfiriendo…"
				pending={transfer.isPending}
				onConfirm={run}
				error={
					<FormError
						error={
							transfer.error
								? describeError(transfer.error, "settings.transfer")
								: null
						}
					/>
				}
			/>
		</section>
	);
}

/** Qué puede hacer cada rol: la regla a la vista, no en un tooltip. */
function RoleLegend() {
	const roles: Role[] = ["owner", "admin", "editor", "viewer"];
	return (
		<details className="max-w-2xl text-sm">
			<summary className="cursor-pointer font-semibold text-paper-2 hover:text-paper">
				Qué puede hacer cada rol
			</summary>
			<dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5">
				{roles.map((r) => (
					<div key={r} className="contents">
						<dt>
							<RoleBadge role={r} />
						</dt>
						<dd className="text-paper-2">{roleDescription(r)}</dd>
					</div>
				))}
			</dl>
			<p className="mt-3 text-xs text-paper-3">
				Nadie da un rol por encima del suyo, y nadie quita ni cambia a un
				propietario. La propiedad solo se transfiere, y solo la transfiere él.
			</p>
		</details>
	);
}

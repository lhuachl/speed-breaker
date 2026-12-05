import {
	ArchiveIcon,
	ArchiveRestoreIcon,
	ChevronLeftIcon,
	PencilIcon,
	Trash2Icon,
} from "lucide-react";
import { type SubmitEvent, useId, useState } from "react";
import { toast } from "sonner";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { FormError } from "@/components/states/FormError";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiError } from "@/lib/api/client";
import { describeError } from "@/lib/errors";
import { signOf } from "@/lib/money";
import { go } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { FinanceFrame, ReadOnlyNotice } from "./components/FinanceFrame";
import { describedBy, Field } from "./components/fields";
import { LedgerView } from "./components/LedgerView";
import { useMoney } from "./components/money";
import {
	type Account,
	useAccount,
	useAccountHasMovements,
	useDeleteAccount,
	useUpdateAccount,
} from "./hooks";
import { accountKindLabel } from "./labels";
import { shortDate } from "./period";
import { financeRoutes } from "./routes";

/** Una cuenta: saldo a escala de cartel, sus movimientos y archivar o borrar. */
function AccountDetailScreen({ ws, id }: { ws: string; id: string }) {
	return (
		<FinanceFrame ws={ws} section="cuentas">
			{({ timeZone, writable }) => (
				<AccountDetail
					ws={ws}
					id={id}
					timeZone={timeZone}
					writable={writable}
				/>
			)}
		</FinanceFrame>
	);
}

function AccountDetail({
	ws,
	id,
	timeZone,
	writable,
}: {
	ws: string;
	id: string;
	timeZone: string;
	writable: boolean;
}) {
	const account = useAccount(ws, id);
	const { format } = useMoney(ws);

	if (account.isLoading) {
		return (
			<div
				className="flex flex-col gap-4 p-4 sm:p-7"
				role="status"
				aria-label="Cargando la cuenta"
			>
				<Skeleton className="h-[72px] w-[320px]" />
				<Skeleton className="h-[120px] w-[420px]" />
			</div>
		);
	}
	if (account.error || !account.data) {
		const missing = isApiError(account.error) && account.error.status === 404;
		return (
			<div className="flex flex-col gap-4 p-4 sm:p-7">
				{missing ? (
					<>
						<h1 className="display text-[56px] leading-[0.85]">
							Esta cuenta no existe
						</h1>
						<p className="text-paper-2">
							Puede que se haya borrado. Vuelve a la lista de cuentas.
						</p>
						<a
							href={financeRoutes.accounts(ws)}
							className="w-fit font-semibold text-ink-amarillo underline"
						>
							Ir a cuentas
						</a>
					</>
				) : (
					<ErrorNotice
						error={account.error}
						scope="finance.read"
						onRetry={() => account.refetch()}
					/>
				)}
			</div>
		);
	}

	const a = account.data;
	const archived = Boolean(a.archived_at);
	const liability = a.ledger_kind === "liability";
	const negative = signOf(a.balance) < 0;

	return (
		<div className="flex flex-col gap-8 p-4 sm:p-7">
			<div className="flex flex-col gap-4">
				<nav aria-label="Ruta">
					<a
						href={financeRoutes.accounts(ws)}
						className="inline-flex w-fit items-center gap-1 text-[13px] font-semibold text-paper-3 hover:text-paper"
					>
						<ChevronLeftIcon aria-hidden="true" className="size-4" />
						Todas las cuentas
					</a>
				</nav>
				<div className="flex flex-wrap items-end gap-x-5 gap-y-2">
					<h1 className="display display-head max-w-full text-[48px] leading-[1.08] break-words sm:text-[72px]">
						{a.name}
					</h1>
					<p className="flex flex-col pb-1 text-[13px] leading-snug text-paper-3">
						<span className="font-semibold text-paper">
							{accountKindLabel(a.kind)} · {a.currency}
						</span>
						<span>
							{liability ? "Pasivo" : "Activo"}
							{archived && a.archived_at
								? ` · archivada el ${shortDate(a.archived_at, timeZone)}`
								: ""}
						</span>
					</p>
				</div>
				<p
					className="flex flex-wrap items-end gap-x-3"
					data-testid="account-balance"
				>
					<span className="sr-only">{liability ? "Deuda" : "Saldo"}: </span>
					<span
						className={cn(
							"display tabular w-fit text-[80px] leading-[0.8] sm:text-[112px]",
							archived
								? "text-paper-4"
								: negative
									? "text-ink-fucsia"
									: "ink-bands",
						)}
					>
						{format(a.balance, a.currency)}
					</span>
					<span className="display pb-1 text-[32px] leading-none">
						{a.currency}
					</span>
				</p>
				<p className="text-[13px] text-paper-3">
					{liability
						? "Saldo de un pasivo: lo que debes. Un pago a la tarjeta lo reduce."
						: "Saldo actual: el inicial más todo lo que entró menos lo que salió."}
				</p>
			</div>

			{!writable ? <ReadOnlyNotice /> : <AccountActions ws={ws} account={a} />}

			<section aria-labelledby="account-moves" className="flex flex-col gap-4">
				<h2 id="account-moves" className="display text-[36px] leading-none">
					Movimientos de la cuenta
				</h2>
				<LedgerView
					ws={ws}
					timeZone={timeZone}
					writable={writable && !archived}
					accountId={a.id}
					emptyAction={
						<Button asChild size="sm">
							<a
								href={financeRoutes.newMovement(ws, "ingreso", {
									cuenta: a.id,
								})}
							>
								Registrar un ingreso
							</a>
						</Button>
					}
				/>
			</section>
		</div>
	);
}

function AccountActions({ ws, account }: { ws: string; account: Account }) {
	const id = useId();
	const archived = Boolean(account.archived_at);
	const update = useUpdateAccount(ws, account.id);
	const remove = useDeleteAccount(ws, account.id);
	const movements = useAccountHasMovements(ws, account.id);
	const [renaming, setRenaming] = useState(false);
	const [name, setName] = useState(account.name);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const updateError = update.error
		? describeError(update.error, "finance.account.update")
		: null;
	const deleteError = remove.error
		? describeError(remove.error, "finance.account.delete")
		: null;

	const rename = (event: SubmitEvent) => {
		event.preventDefault();
		update.mutate(
			{ name: name.trim() },
			{
				onSuccess: () => {
					setRenaming(false);
					toast.success("Cuenta renombrada.");
				},
			},
		);
	};

	const toggleArchive = () =>
		update.mutate(
			{ archived: !archived },
			{
				onSuccess: () =>
					toast.success(
						archived
							? "Cuenta desarchivada: admite movimientos."
							: "Cuenta archivada.",
					),
			},
		);

	return (
		<section
			aria-label="Acciones de la cuenta"
			className="flex flex-col gap-4 border-y border-rule py-4"
		>
			<div className="flex flex-wrap items-center gap-2">
				{!archived ? (
					<>
						<Button asChild size="sm">
							<a
								href={financeRoutes.newMovement(ws, "ingreso", {
									cuenta: account.id,
								})}
							>
								Ingreso
							</a>
						</Button>
						<Button asChild size="sm" variant="secondary">
							<a
								href={financeRoutes.newMovement(ws, "gasto", {
									cuenta: account.id,
								})}
							>
								Gasto
							</a>
						</Button>
						<Button asChild size="sm" variant="secondary">
							<a
								href={financeRoutes.newMovement(ws, "transferencia", {
									cuenta: account.id,
								})}
							>
								Transferir
							</a>
						</Button>
					</>
				) : null}
				<span
					className="mx-1 hidden h-6 w-px bg-rule sm:block"
					aria-hidden="true"
				/>
				<Button
					variant="ghost"
					size="sm"
					onClick={() => setRenaming((v) => !v)}
					aria-expanded={renaming}
				>
					<PencilIcon aria-hidden="true" />
					Renombrar
				</Button>
				<Button
					variant="ghost"
					size="sm"
					onClick={toggleArchive}
					disabled={update.isPending}
				>
					{archived ? (
						<ArchiveRestoreIcon aria-hidden="true" />
					) : (
						<ArchiveIcon aria-hidden="true" />
					)}
					{archived ? "Desarchivar" : "Archivar"}
				</Button>
				<Button
					variant="ghost"
					size="sm"
					onClick={() => setConfirmDelete(true)}
					disabled={movements.data !== false}
					aria-describedby={`${id}-delete-rule`}
				>
					<Trash2Icon aria-hidden="true" />
					Borrar
				</Button>
			</div>
			<p
				id={`${id}-delete-rule`}
				className="max-w-[72ch] text-[12px] text-paper-4"
			>
				{movements.data
					? "Tiene movimientos (el saldo inicial también cuenta), así que no se puede borrar: el ledger no olvida. Archívala y dejará de admitir movimientos nuevos sin perder su historia."
					: movements.data === false
						? "Sin movimientos: se puede borrar. Si solo quieres dejar de usarla, archívala."
						: "Comprobando si tiene movimientos…"}
			</p>
			{renaming ? (
				<form
					onSubmit={rename}
					noValidate
					className="flex flex-wrap items-end gap-2"
				>
					<Field
						id={`${id}-name`}
						label="Nombre nuevo"
						error={updateError?.fields.name}
						className="min-w-[240px] flex-1"
					>
						<Input
							{...describedBy(`${id}-name`, updateError?.fields.name)}
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={120}
						/>
					</Field>
					<Button
						type="submit"
						variant="outline"
						disabled={update.isPending || !name.trim()}
					>
						Guardar
					</Button>
				</form>
			) : null}
			<FormError
				error={
					updateError && Object.keys(updateError.fields).length === 0
						? updateError
						: null
				}
			/>
			<FormError error={deleteError} />

			<AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Borrar «{account.name}»</AlertDialogTitle>
						<AlertDialogDescription>
							La cuenta no tiene movimientos, así que desaparece del todo. No se
							puede deshacer.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancelar</AlertDialogCancel>
						<Button
							variant="destructive"
							disabled={remove.isPending}
							onClick={() =>
								remove.mutate(undefined, {
									onSuccess: () => {
										toast.success("Cuenta borrada.");
										void go(financeRoutes.accounts(ws));
									},
									onSettled: () => setConfirmDelete(false),
								})
							}
						>
							Borrar cuenta
						</Button>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</section>
	);
}

export default island(AccountDetailScreen);

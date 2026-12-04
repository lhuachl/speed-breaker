import { useId, useState } from "react";
import { toast } from "sonner";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { AccountForm } from "./components/AccountForm";
import { AccountList } from "./components/AccountList";
import {
	FinanceFrame,
	ReadOnlyNotice,
	ScreenTitle,
} from "./components/FinanceFrame";
import { useAccounts } from "./hooks";

/** Cuentas: activos y pasivos con su saldo, y el alta de una cuenta. */
function AccountsScreen({ ws }: { ws: string }) {
	return (
		<FinanceFrame ws={ws} section="cuentas">
			{({ writable }) => <Accounts ws={ws} writable={writable} />}
		</FinanceFrame>
	);
}

function Accounts({ ws, writable }: { ws: string; writable: boolean }) {
	const id = useId();
	const [showArchived, setShowArchived] = useState(false);
	const accounts = useAccounts(ws, showArchived);
	const list = accounts.data ?? [];

	return (
		<div className="grid gap-x-10 gap-y-8 p-4 sm:p-7 xl:grid-cols-[1.4fr_1fr]">
			<div className="flex min-w-0 flex-col gap-6">
				<ScreenTitle
					title="Cuentas"
					aside="Cada cuenta vive en su divisa. Sin totales: no se suman divisas distintas."
				/>
				{!writable ? <ReadOnlyNotice /> : null}
				<label className="flex w-fit cursor-pointer items-center gap-2 text-[13px] text-paper-2">
					<input
						type="checkbox"
						checked={showArchived}
						onChange={(e) => setShowArchived(e.target.checked)}
						className="size-4 accent-[var(--ink-amarillo)]"
					/>
					Mostrar archivadas
				</label>
				{accounts.isLoading ? (
					<div
						className="flex flex-col gap-2"
						role="status"
						aria-label="Cargando cuentas"
					>
						<Skeleton className="h-14 w-full" />
						<Skeleton className="h-14 w-full" />
						<Skeleton className="h-14 w-full" />
					</div>
				) : accounts.error ? (
					<ErrorNotice
						error={accounts.error}
						scope="finance.read"
						onRetry={() => accounts.refetch()}
					/>
				) : list.length === 0 ? (
					<p className="max-w-[60ch] text-paper-3">
						{writable
							? "Aún no hay cuentas. Crea la primera con su divisa y, si quieres, su saldo inicial."
							: "Aún no hay cuentas en este workspace."}
					</p>
				) : (
					<AccountList ws={ws} accounts={list} />
				)}
			</div>
			{writable ? (
				<section
					aria-labelledby={`${id}-new`}
					className="h-fit border border-rule p-[18px]"
				>
					<h2
						id={`${id}-new`}
						className="display mb-4 text-[30px] leading-none"
					>
						{list.length === 0 ? "Crea tu primera cuenta" : "Nueva cuenta"}
					</h2>
					<AccountForm
						ws={ws}
						onCreated={(account) =>
							toast.success(`Cuenta «${account.name}» creada.`)
						}
					/>
				</section>
			) : null}
		</div>
	);
}

export default island(AccountsScreen);

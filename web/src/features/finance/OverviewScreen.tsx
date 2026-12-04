import { useId } from "react";
import { island } from "@/components/shell/Providers";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { useMounted, useNow } from "@/hooks/use-mounted";
import { formatLongDate, todayIn } from "@/lib/time";
import { AccountForm } from "./components/AccountForm";
import { AccountList } from "./components/AccountList";
import { BudgetSummary } from "./components/BudgetSummary";
import { CashflowSection } from "./components/CashflowSection";
import {
	type FinanceContext,
	FinanceFrame,
	ReadOnlyNotice,
} from "./components/FinanceFrame";
import { ConversionPanel, NetWorthFigures } from "./components/NetWorthPanel";
import { useAccounts } from "./hooks";
import { financeRoutes } from "./routes";

/**
 * Finanzas: el afiche del dinero. El patrimonio por divisa a escala de cartel,
 * la conversión opcional (o lo que falta para hacerla), el flujo de caja de 12
 * meses por divisa, los presupuestos del periodo y las cuentas con su saldo.
 */
function OverviewScreen({ ws }: { ws: string }) {
	return (
		<FinanceFrame ws={ws} section="resumen">
			{(context) => <Overview ws={ws} {...context} />}
		</FinanceFrame>
	);
}

function Overview({ ws, timeZone, writable }: { ws: string } & FinanceContext) {
	const mounted = useMounted();
	const now = useNow(60_000);
	const today = mounted ? todayIn(timeZone, now) : null;
	const accounts = useAccounts(ws);

	const headline = (
		<div className="flex flex-wrap items-end gap-x-5 gap-y-2">
			<h1 className="display text-[72px] leading-[0.82] tracking-[-0.01em] sm:text-[104px] xl:text-[132px]">
				Finanzas
			</h1>
			{mounted ? (
				<p className="flex flex-col pb-1 text-[13px] leading-snug">
					<span className="font-semibold text-paper">
						{formatLongDate(now, timeZone)}
					</span>
					<span className="text-paper-4">{timeZone.replaceAll("_", " ")}</span>
				</p>
			) : null}
		</div>
	);

	if (accounts.isLoading) {
		return (
			<div className="flex flex-col gap-6 p-4 sm:p-7">
				{headline}
				<Skeleton className="h-[140px] w-full max-w-[560px]" />
				<Skeleton className="h-[260px] w-full" />
			</div>
		);
	}
	if (accounts.error) {
		return (
			<div className="flex flex-col gap-6 p-4 sm:p-7">
				{headline}
				<ErrorNotice
					error={accounts.error}
					scope="finance.read"
					onRetry={() => accounts.refetch()}
				/>
			</div>
		);
	}
	if ((accounts.data ?? []).length === 0) {
		return (
			<div className="flex flex-col gap-8 p-4 sm:p-7">
				{headline}
				<FirstAccount ws={ws} writable={writable} />
			</div>
		);
	}

	return (
		<div className="grid gap-x-7 gap-y-10 p-4 sm:p-7 xl:grid-cols-[1.3fr_1fr]">
			<div className="flex min-w-0 flex-col gap-10">
				<div className="flex flex-col gap-6">
					{headline}
					<section
						aria-labelledby="net-worth-title"
						className="flex flex-col gap-3"
					>
						<h2
							id="net-worth-title"
							className="display text-[30px] leading-none text-paper-2"
						>
							Patrimonio neto
						</h2>
						<NetWorthFigures ws={ws} />
					</section>
				</div>
				{today ? (
					<CashflowSection ws={ws} today={today} timeZone={timeZone} />
				) : (
					<Skeleton className="h-[300px] w-full" />
				)}
			</div>
			<div className="flex min-w-0 flex-col gap-[22px]">
				{!writable ? <ReadOnlyNotice /> : null}
				<ConversionPanel ws={ws} timeZone={timeZone} writable={writable} />
				<BudgetSummary ws={ws} timeZone={timeZone} writable={writable} />
				<section
					aria-labelledby="accounts-title"
					className="border border-rule p-[18px]"
				>
					<div className="mb-3 flex items-baseline justify-between gap-3">
						<h2
							id="accounts-title"
							className="display text-[30px] leading-none"
						>
							Cuentas
						</h2>
						<a
							href={financeRoutes.accounts(ws)}
							className="text-[13px] font-semibold text-paper-2 underline hover:text-paper"
						>
							{writable ? "Gestionar" : "Ver todas"}
						</a>
					</div>
					<AccountList ws={ws} accounts={accounts.data ?? []} dense />
				</section>
			</div>
		</div>
	);
}

/** Estado vacío: el primer paso es una cuenta con su divisa. */
function FirstAccount({ ws, writable }: { ws: string; writable: boolean }) {
	const id = useId();
	if (!writable) {
		return (
			<section className="flex max-w-[62ch] flex-col gap-3">
				<h2 className="display text-[40px] leading-none">Aún no hay cuentas</h2>
				<p className="text-paper-2">
					Cuando alguien con rol de editor cree una cuenta y registre
					movimientos, aquí verás el patrimonio, el flujo de caja y los
					presupuestos de este workspace.
				</p>
			</section>
		);
	}
	return (
		<section
			aria-labelledby={`${id}-title`}
			className="grid max-w-[1080px] gap-8 border border-rule p-5 sm:p-7 lg:grid-cols-[1fr_1.1fr]"
		>
			<div className="flex flex-col gap-4">
				<h2
					id={`${id}-title`}
					className="display text-[48px] leading-[0.9] sm:text-[64px]"
				>
					Crea tu primera cuenta
				</h2>
				<p className="max-w-[48ch] text-paper-2">
					Una cuenta es donde vive el dinero: un banco, la caja, una tarjeta.
					Cada una tiene su divisa y nunca se mezcla con otras.
				</p>
				<ul className="flex flex-col gap-2 text-[13px] text-paper-3">
					<li>Con saldo inicial, el patrimonio aparece al momento.</li>
					<li>
						Las tarjetas y los préstamos son pasivos: su saldo es lo que debes.
					</li>
					<li>Después registras ingresos, gastos, transferencias y cambios.</li>
				</ul>
			</div>
			<AccountForm ws={ws} />
		</section>
	);
}

export default island(OverviewScreen);

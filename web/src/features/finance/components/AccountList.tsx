import { ArchiveIcon, ChevronRightIcon } from "lucide-react";
import { signOf } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { Account } from "../hooks";
import { accountKindLabel } from "../labels";
import { financeRoutes } from "../routes";
import { useMoney } from "./money";

const GROUPS = [
	{
		id: "asset",
		title: "Activos",
		hint: "Lo que tienes",
	},
	{
		id: "liability",
		title: "Pasivos",
		hint: "Lo que debes: un saldo positivo es deuda",
	},
] as const;

/**
 * Cuentas agrupadas en activos y pasivos, cada una con su saldo en su divisa.
 * No hay totales por grupo: las cuentas pueden estar en divisas distintas.
 */
export function AccountList({
	ws,
	accounts,
	dense = false,
}: {
	ws: string;
	accounts: Account[];
	dense?: boolean;
}) {
	const { format } = useMoney(ws);
	return (
		<div className="flex flex-col gap-6">
			{GROUPS.map((group) => {
				const items = accounts.filter((a) => a.ledger_kind === group.id);
				if (items.length === 0) return null;
				return (
					<section key={group.id} aria-label={group.title}>
						<h3 className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-rule pb-2">
							<span className="label-caps text-paper-3">{group.title}</span>
							<span className="text-[12px] text-paper-4">{group.hint}</span>
						</h3>
						<ul>
							{items.map((account) => {
								const archived = Boolean(account.archived_at);
								const negative = signOf(account.balance) < 0;
								return (
									<li key={account.id} className="border-b border-rule-soft">
										<a
											href={financeRoutes.account(ws, account.id)}
											className={cn(
												"group flex items-center gap-3 hover:bg-[#121217]",
												dense ? "py-2.5" : "py-3.5",
											)}
										>
											<span className="flex min-w-0 flex-1 flex-col">
												<span className="flex items-center gap-2 truncate font-semibold text-paper">
													{account.name}
													{archived ? (
														<span className="inline-flex items-center gap-1 text-[11px] font-semibold text-paper-4 uppercase">
															<ArchiveIcon
																aria-hidden="true"
																className="size-3"
															/>
															Archivada
														</span>
													) : null}
												</span>
												<span className="text-[12px] text-paper-4">
													{accountKindLabel(account.kind)} · {account.currency}
												</span>
											</span>
											<span
												className={cn(
													"tabular text-right font-semibold whitespace-nowrap",
													dense ? "text-[15px]" : "text-[17px]",
													archived
														? "text-paper-4"
														: negative
															? "text-ink-fucsia"
															: "text-paper",
												)}
											>
												{format(account.balance, account.currency)}{" "}
												<span className="text-[0.8em] text-paper-3">
													{account.currency}
												</span>
											</span>
											<ChevronRightIcon
												aria-hidden="true"
												className="size-4 text-paper-4 group-hover:text-paper"
											/>
										</a>
									</li>
								);
							})}
						</ul>
					</section>
				);
			})}
		</div>
	);
}

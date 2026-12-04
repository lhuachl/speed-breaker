import { ArrowRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ProjectInk } from "@/components/ink/ProjectInk";
import { StateMark } from "@/components/ink/StateMark";
import type { Project } from "@/hooks/use-projects";
import { cn } from "@/lib/utils";
import type { Account, Category } from "../hooks";
import { transactionKindLabel } from "../labels";
import {
	accountEffect,
	movementTitle,
	summarizeMovement,
	type Transaction,
} from "../movement";
import { shortDate } from "../period";
import { MoneyText, type Tone, useMoney } from "./money";

interface LedgerTableProps {
	ws: string;
	transactions: Transaction[];
	accounts: Map<string, Account>;
	categories: Map<string, Category>;
	projectOf: Map<string, string>;
	projects: Map<string, Project>;
	timeZone: string;
	onOpen: (id: string) => void;
	/** En el detalle de una cuenta: importes como efecto en esa cuenta. */
	accountId?: string;
	caption: string;
}

function toneFor(tx: Transaction, sign: 1 | -1 | 0): Tone {
	if (tx.kind === "reversal") return "reversal";
	if (tx.kind === "transfer" || tx.kind === "exchange") return "neutral";
	if (tx.kind === "opening") return "muted";
	return sign < 0 ? "expense" : "income";
}

/**
 * Tabla del ledger. Cada fila abre su detalle; las revertidas van tachadas en
 * fucsia con enlace a su reverso, y los reversos enlazan a su original.
 */
export function LedgerTable({
	ws,
	transactions,
	accounts,
	categories,
	projectOf,
	projects,
	timeZone,
	onOpen,
	accountId,
	caption,
}: LedgerTableProps) {
	const { format } = useMoney(ws);
	const accountName = (id: string) => accounts.get(id)?.name ?? "Cuenta";

	return (
		<div className="overflow-x-auto">
			<table className="w-full min-w-0 border-collapse text-sm">
				<caption className="sr-only">{caption}</caption>
				<thead>
					<tr className="border-b border-rule">
						<th scope="col" className="w-8 py-2">
							<span className="sr-only">Estado</span>
						</th>
						<th
							scope="col"
							className="label-caps hidden py-2 pr-3 text-left whitespace-nowrap sm:table-cell"
						>
							Fecha
						</th>
						<th scope="col" className="label-caps py-2 pr-3 text-left">
							Concepto
						</th>
						<th
							scope="col"
							className="label-caps hidden py-2 pr-3 text-left md:table-cell"
						>
							Cuentas
						</th>
						<th scope="col" className="label-caps py-2 text-right">
							Importe
						</th>
					</tr>
				</thead>
				<tbody>
					{transactions.map((tx) => {
						const reversed = tx.status === "reversed";
						const summary = summarizeMovement(tx);
						const category = tx.category_id
							? categories.get(tx.category_id)
							: undefined;
						const projectId = projectOf.get(tx.id);
						const project = projectId ? projects.get(projectId) : undefined;
						const title = movementTitle(tx, transactionKindLabel);

						let amount: ReactNode;
						if (accountId) {
							amount = accountEffect(tx, accountId).map((effect) => (
								<MoneyText
									key={`${effect.currency}${effect.sign}`}
									text={format(effect.amount, effect.currency, effect.sign)}
									currency={effect.currency}
									tone={toneFor(tx, effect.sign)}
									struck={reversed}
								/>
							));
						} else if (summary.result) {
							amount = (
								<MoneyText
									text={format(
										summary.result.amount,
										summary.result.currency,
										summary.result.sign,
									)}
									currency={summary.result.currency}
									tone={toneFor(tx, summary.result.sign)}
									struck={reversed}
								/>
							);
						} else if (
							tx.kind === "exchange" ||
							summary.out.length + summary.in.length > 2
						) {
							amount = (
								<span className="inline-flex flex-col items-end gap-x-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
									{summary.out.map((f) => (
										<MoneyText
											key={`o${f.accountId}`}
											text={format(f.amount, f.currency, -1)}
											currency={f.currency}
											tone="neutral"
											struck={reversed}
										/>
									))}
									<ArrowRightIcon
										aria-label="a"
										className="size-3.5 text-paper-4"
									/>
									{summary.in.map((f) => (
										<MoneyText
											key={`i${f.accountId}`}
											text={format(f.amount, f.currency, 1)}
											currency={f.currency}
											tone="neutral"
											struck={reversed}
										/>
									))}
								</span>
							);
						} else {
							const flow = summary.out[0] ?? summary.in[0];
							amount = flow ? (
								<MoneyText
									text={format(flow.amount, flow.currency)}
									currency={flow.currency}
									tone={toneFor(tx, 1)}
									struck={reversed}
								/>
							) : null;
						}

						const from = summary.out
							.map((f) => accountName(f.accountId))
							.join(", ");
						const to = summary.in
							.map((f) => accountName(f.accountId))
							.join(", ");
						const route =
							from && to ? (
								<span className="inline-flex flex-wrap items-center gap-1">
									{from}
									<ArrowRightIcon
										aria-label="hacia"
										className="size-3 text-paper-4"
									/>
									{to}
								</span>
							) : (
								from || to
							);

						return (
							<tr
								key={tx.id}
								className="cursor-pointer border-b border-rule-soft align-top hover:bg-[#121217]"
								onClick={() => onOpen(tx.id)}
								data-testid="ledger-row"
								data-status={tx.status}
							>
								<td className="py-3 pr-2">
									<StateMark
										state={reversed ? "struck" : "done"}
										label={reversed ? "Revertida" : "Registrada"}
									/>
								</td>
								<td className="tabular hidden py-3 pr-3 whitespace-nowrap text-paper-3 sm:table-cell">
									{shortDate(tx.occurred_at, timeZone)}
								</td>
								<td className="py-3 pr-3">
									<button
										type="button"
										onClick={(event) => {
											event.stopPropagation();
											onOpen(tx.id);
										}}
										className={cn(
											"text-left font-semibold hover:underline",
											reversed &&
												"text-paper-4 line-through decoration-ink-fucsia decoration-2",
										)}
									>
										{title}
										{reversed ? (
											<span className="sr-only"> (revertida)</span>
										) : null}
									</button>
									<span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-paper-4">
										<span
											className={cn(
												tx.kind === "reversal" &&
													"font-semibold text-ink-fucsia",
											)}
										>
											{transactionKindLabel(tx.kind)}
										</span>
										{category ? <span>· {category.name}</span> : null}
										{tx.tags.length > 0 ? (
											<span>· {tx.tags.map((t) => `#${t}`).join(" ")}</span>
										) : null}
										{project ? (
											<ProjectInk project={project} variant="tag" />
										) : null}
										{reversed && tx.reversed_by_id ? (
											<button
												type="button"
												className="font-semibold text-ink-fucsia underline"
												onClick={(event) => {
													event.stopPropagation();
													if (tx.reversed_by_id) onOpen(tx.reversed_by_id);
												}}
											>
												Ver su reverso
											</button>
										) : null}
										{tx.kind === "reversal" && tx.reverses_id ? (
											<button
												type="button"
												className="font-semibold text-paper-2 underline"
												onClick={(event) => {
													event.stopPropagation();
													if (tx.reverses_id) onOpen(tx.reverses_id);
												}}
											>
												Ver la original
											</button>
										) : null}
									</span>
									<span className="mt-1 block text-[12px] text-paper-3 md:hidden">
										<span className="tabular sm:hidden">
											{shortDate(tx.occurred_at, timeZone)} ·{" "}
										</span>
										{route}
									</span>
								</td>
								<td className="hidden py-3 pr-3 text-paper-2 md:table-cell">
									{route}
								</td>
								<td className="py-3 text-right">{amount}</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

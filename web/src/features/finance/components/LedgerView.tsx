import {
	ArrowDownWideNarrowIcon,
	ArrowUpNarrowWideIcon,
	ListFilterIcon,
	XIcon,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { Project } from "@/hooks/use-projects";
import { cn } from "@/lib/utils";
import {
	type LedgerFilter,
	useAccounts,
	useCategories,
	useLedger,
	useProjectLinks,
} from "../hooks";
import { TRANSACTION_KIND_LABELS } from "../labels";
import { financeRoutes } from "../routes";
import { useSearchState } from "../url";
import { LedgerTable } from "./LedgerTable";
import { TransactionSheet } from "./TransactionSheet";

const ALL = "__all__";
const FILTER_KEYS = [
	"account",
	"category",
	"kind",
	"status",
	"from",
	"to",
] as const;

/**
 * El ledger con sus filtros en la URL, paginación por cursor («Cargar más») y
 * el detalle de cada transacción en un panel (`?tx=<id>`). En el detalle de
 * una cuenta, `accountId` fija la cuenta y los importes son su efecto en ella.
 */
export function LedgerView({
	ws,
	timeZone,
	writable,
	accountId,
	emptyAction,
}: {
	ws: string;
	timeZone: string;
	writable: boolean;
	accountId?: string;
	emptyAction?: ReactNode;
}) {
	const id = useId();
	const [params, setParams] = useSearchState();
	const filter: LedgerFilter = {
		account_id: accountId ?? params.account,
		category_id: params.category,
		kind: params.kind,
		status: params.status,
		from: params.from,
		to: params.to,
		sort: params.sort === "asc" ? "occurred_at" : "-occurred_at",
	};
	const ledger = useLedger(ws, filter, timeZone);
	const accounts = useAccounts(ws, true);
	const categories = useCategories(ws);

	const accountMap = useMemo(
		() => new Map((accounts.data ?? []).map((a) => [a.id, a])),
		[accounts.data],
	);
	const categoryMap = useMemo(
		() => new Map((categories.data ?? []).map((c) => [c.id, c])),
		[categories.data],
	);
	const transactions = (ledger.data?.pages ?? []).flatMap((page) => page.data);
	// La ficha abierta puede ser de una transacción fuera de las páginas cargadas.
	const links = useProjectLinks(ws, [
		...transactions.map((tx) => tx.id),
		...(params.tx ? [params.tx] : []),
	]);
	const projectMap = new Map<string, Project>(
		links.projects.map((p) => [p.id, p]),
	);
	const projectOf = links.data ?? new Map<string, string>();
	const activeFilters = FILTER_KEYS.filter(
		(key) => params[key] && !(accountId && key === "account"),
	);
	const ascending = filter.sort === "occurred_at";
	const [filtersOpen, setFiltersOpen] = useState(false);

	const choose = (key: string) => (value: string) =>
		setParams({ [key]: value === ALL ? null : value });

	return (
		<div className="flex flex-col gap-5">
			<Button
				type="button"
				variant="outline"
				size="sm"
				className="self-start sm:hidden"
				aria-expanded={filtersOpen}
				aria-controls={`${id}-filters`}
				onClick={() => setFiltersOpen((open) => !open)}
			>
				<ListFilterIcon aria-hidden="true" />
				{filtersOpen ? "Ocultar filtros" : "Filtros"}
				{activeFilters.length > 0 ? ` (${activeFilters.length})` : ""}
			</Button>
			<form
				id={`${id}-filters`}
				className={cn(
					"grid-cols-2 gap-3 sm:grid md:grid-cols-3 xl:flex xl:flex-wrap xl:items-end",
					filtersOpen ? "grid" : "hidden",
				)}
				aria-label="Filtros del ledger"
				onSubmit={(e) => e.preventDefault()}
			>
				{accountId ? null : (
					<FilterSelect
						id={`${id}-account`}
						label="Cuenta"
						value={params.account}
						onChange={choose("account")}
					>
						{(accounts.data ?? []).map((a) => (
							<SelectItem key={a.id} value={a.id}>
								{a.name}
								<span className="text-paper-3">{a.currency}</span>
							</SelectItem>
						))}
					</FilterSelect>
				)}
				<FilterSelect
					id={`${id}-category`}
					label="Categoría"
					value={params.category}
					onChange={choose("category")}
				>
					{(["income", "expense"] as const).map((kind) => {
						const items = (categories.data ?? []).filter(
							(c) => c.kind === kind,
						);
						if (items.length === 0) return null;
						return (
							<SelectGroup key={kind}>
								<SelectLabel>
									{kind === "income" ? "Ingresos" : "Gastos"}
								</SelectLabel>
								{items.map((c) => (
									<SelectItem key={c.id} value={c.id}>
										{c.name}
									</SelectItem>
								))}
							</SelectGroup>
						);
					})}
				</FilterSelect>
				<FilterSelect
					id={`${id}-kind`}
					label="Tipo"
					allLabel="Todos"
					value={params.kind}
					onChange={choose("kind")}
				>
					{Object.entries(TRANSACTION_KIND_LABELS).map(([value, label]) => (
						<SelectItem key={value} value={value}>
							{label}
						</SelectItem>
					))}
				</FilterSelect>
				<FilterSelect
					id={`${id}-status`}
					label="Estado"
					allLabel="Todos"
					value={params.status}
					onChange={choose("status")}
				>
					<SelectItem value="posted">Registradas</SelectItem>
					<SelectItem value="reversed">Revertidas</SelectItem>
				</FilterSelect>
				<div className="flex flex-col gap-1.5">
					<Label htmlFor={`${id}-from`} className="text-[12px] text-paper-3">
						Desde
					</Label>
					<Input
						id={`${id}-from`}
						type="date"
						value={params.from ?? ""}
						max={params.to}
						onChange={(e) => setParams({ from: e.target.value })}
						className="xl:w-40"
					/>
				</div>
				<div className="flex flex-col gap-1.5">
					<Label htmlFor={`${id}-to`} className="text-[12px] text-paper-3">
						Hasta
					</Label>
					<Input
						id={`${id}-to`}
						type="date"
						value={params.to ?? ""}
						min={params.from}
						onChange={(e) => setParams({ to: e.target.value })}
						className="xl:w-40"
					/>
				</div>
				<div className="col-span-2 flex flex-wrap items-end gap-2 md:col-span-1 xl:ml-auto">
					<Button
						type="button"
						variant="ghost"
						onClick={() => setParams({ sort: ascending ? null : "asc" })}
						aria-label={
							ascending
								? "Orden: más antiguos primero. Cambiar"
								: "Orden: más recientes primero. Cambiar"
						}
					>
						{ascending ? (
							<ArrowUpNarrowWideIcon aria-hidden="true" />
						) : (
							<ArrowDownWideNarrowIcon aria-hidden="true" />
						)}
						{ascending ? "Antiguos primero" : "Recientes primero"}
					</Button>
					{activeFilters.length > 0 ? (
						<Button
							type="button"
							variant="ghost"
							onClick={() =>
								setParams(
									Object.fromEntries(activeFilters.map((key) => [key, null])),
								)
							}
						>
							<XIcon aria-hidden="true" />
							Quitar filtros
						</Button>
					) : null}
				</div>
			</form>

			{ledger.isLoading ? (
				<div
					className="flex flex-col gap-2"
					role="status"
					aria-label="Cargando movimientos"
				>
					{Array.from({ length: 6 }, (_, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: huecos de carga sin identidad
						<Skeleton key={i} className="h-12 w-full" />
					))}
				</div>
			) : ledger.error ? (
				<ErrorNotice
					error={ledger.error}
					scope="finance.read"
					onRetry={() => ledger.refetch()}
				/>
			) : transactions.length === 0 ? (
				<div className="flex flex-col items-start gap-3 border border-rule p-5">
					<p className="font-semibold">
						{activeFilters.length > 0
							? "Ningún movimiento coincide con estos filtros."
							: "Todavía no hay movimientos."}
					</p>
					<p className="max-w-[60ch] text-[13px] text-paper-3">
						{activeFilters.length > 0
							? "Quita algún filtro o amplía las fechas."
							: writable
								? "Registra un ingreso, un gasto, una transferencia o un cambio de divisa y aparecerá aquí con sus asientos."
								: "Cuando se registren movimientos en este workspace, los verás aquí."}
					</p>
					{activeFilters.length === 0 && writable
						? (emptyAction ?? (
								<Button asChild size="sm">
									<a href={financeRoutes.newMovement(ws)}>
										Registrar un movimiento
									</a>
								</Button>
							))
						: null}
				</div>
			) : (
				<>
					<LedgerTable
						ws={ws}
						transactions={transactions}
						accounts={accountMap}
						categories={categoryMap}
						projectOf={projectOf}
						projects={projectMap}
						timeZone={timeZone}
						onOpen={(tx) => setParams({ tx })}
						caption="Movimientos"
						{...(accountId ? { accountId } : {})}
					/>
					{ledger.hasNextPage ? (
						<Button
							variant="outline"
							className="self-center"
							disabled={ledger.isFetchingNextPage}
							onClick={() => void ledger.fetchNextPage()}
						>
							{ledger.isFetchingNextPage ? "Cargando…" : "Cargar más"}
						</Button>
					) : (
						<p className="text-center text-[12px] text-paper-4">
							{transactions.length}{" "}
							{transactions.length === 1 ? "movimiento" : "movimientos"} · no
							hay más
						</p>
					)}
				</>
			)}

			<TransactionSheet
				ws={ws}
				id={params.tx ?? null}
				onOpenChange={(tx) => setParams({ tx })}
				accounts={accountMap}
				categories={categories.data ?? []}
				projectOf={projectOf}
				projects={links.projects}
				timeZone={timeZone}
				writable={writable}
			/>
		</div>
	);
}

function FilterSelect({
	id,
	label,
	value,
	onChange,
	children,
	allLabel = "Todas",
}: {
	id: string;
	label: string;
	allLabel?: string;
	value: string | undefined;
	onChange: (value: string) => void;
	children: ReactNode;
}) {
	return (
		<div className="flex min-w-0 flex-col gap-1.5">
			<Label htmlFor={id} className="text-[12px] text-paper-3">
				{label}
			</Label>
			<Select value={value ?? ALL} onValueChange={onChange}>
				<SelectTrigger id={id} className="w-full xl:w-44">
					<SelectValue />
				</SelectTrigger>
				<SelectContent className="max-h-72">
					<SelectItem value={ALL}>{allLabel}</SelectItem>
					{children}
				</SelectContent>
			</Select>
		</div>
	);
}

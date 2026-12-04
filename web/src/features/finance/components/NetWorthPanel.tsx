import { TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ErrorNotice } from "@/components/states/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatAmount, signOf } from "@/lib/money";
import { cn } from "@/lib/utils";
import { type NetWorth, useNetWorth } from "../hooks";
import { shortDate } from "../period";
import { financeRoutes } from "../routes";
import { useMoney } from "./money";

const NONE = "__none__";

function storageKey(ws: string) {
	return `speed-breaker.finance.target.${ws}`;
}

function readTarget(ws: string): string | null | undefined {
	try {
		const value = window.localStorage.getItem(storageKey(ws));
		if (value === null) return undefined;
		return value === NONE ? null : value;
	} catch {
		return undefined;
	}
}

function writeTarget(ws: string, target: string | null) {
	try {
		window.localStorage.setItem(storageKey(ws), target ?? NONE);
	} catch {
		// Sin almacenamiento: la elección dura lo que la pestaña.
	}
}

/**
 * Patrimonio neto: una cifra por divisa (nunca sumadas) a escala de cartel y,
 * aparte, la conversión opcional a una divisa con tipos registrados. Si falta
 * algún tipo, la API no da total y aquí se dice cuál falta y cómo registrarlo.
 */
export function NetWorthFigures({ ws }: { ws: string }) {
	const netWorth = useNetWorth(ws, null);
	const { format } = useMoney(ws);

	if (netWorth.isLoading) {
		return <Skeleton className="h-[140px] w-full max-w-[520px]" />;
	}
	if (netWorth.error) {
		return (
			<ErrorNotice
				error={netWorth.error}
				scope="finance.read"
				onRetry={() => netWorth.refetch()}
			/>
		);
	}
	const balances = netWorth.data?.balances ?? [];
	if (balances.length === 0) {
		return (
			<p className="text-paper-3">
				Tus cuentas están en cero. El patrimonio aparece aquí cuando registras
				saldos o movimientos.
			</p>
		);
	}
	const [first, ...rest] = balances;
	return (
		<div className="flex flex-col gap-3" data-testid="net-worth">
			{first ? (
				<p className="flex flex-wrap items-end gap-x-3">
					<span
						className={cn(
							"display tabular w-fit text-[72px] leading-[0.8] sm:text-[120px] xl:text-[136px]",
							signOf(first.amount) < 0 ? "text-ink-fucsia" : "ink-bands",
						)}
					>
						{format(first.amount, first.currency)}
					</span>
					<span className="display pb-1 text-[32px] leading-none text-paper sm:text-[44px]">
						{first.currency}
					</span>
				</p>
			) : null}
			{rest.length > 0 ? (
				<ul className="flex flex-wrap gap-x-8 gap-y-2">
					{rest.map((line) => (
						<li key={line.currency} className="flex items-end gap-2">
							<span
								className={cn(
									"display tabular text-[44px] leading-[0.9] sm:text-[56px]",
									signOf(line.amount) < 0 ? "text-ink-fucsia" : "text-paper",
								)}
							>
								{format(line.amount, line.currency)}
							</span>
							<span className="display pb-0.5 text-[22px] leading-none text-paper-3">
								{line.currency}
							</span>
						</li>
					))}
				</ul>
			) : null}
			<p className="text-[13px] text-paper-4">
				Activos menos pasivos, una cifra por divisa: nunca se suman divisas
				distintas.
			</p>
		</div>
	);
}

/** «En una sola divisa»: conversión opcional del patrimonio con tipos registrados. */
export function ConversionPanel({
	ws,
	timeZone,
	writable,
}: {
	ws: string;
	timeZone: string;
	writable: boolean;
}) {
	const id = useId();
	const base = useNetWorth(ws, null);
	const balances = base.data?.balances ?? [];
	const codes = balances.map((b) => b.currency);
	const [target, setTarget] = useState<string | null | undefined>(undefined);

	useEffect(() => {
		if (target !== undefined || !base.isSuccess) return;
		const stored = readTarget(ws);
		if (stored !== undefined) setTarget(stored);
		else setTarget(codes.length > 1 ? (codes[0] ?? null) : null);
	}, [ws, target, base.isSuccess, codes]);

	const converted = useNetWorth(ws, target ?? null);
	const { format, currencies } = useMoney(ws);
	const choose = (value: string) => {
		const next = value === NONE ? null : value;
		setTarget(next);
		writeTarget(ws, next);
	};

	if (balances.length === 0) return null;

	const conversion = target ? converted.data?.conversion : null;
	const options = (currencies.data ?? []).filter((c) => c.kind !== "time");

	return (
		<section
			aria-labelledby={`${id}-title`}
			className="border border-rule p-[18px]"
		>
			<h2 id={`${id}-title`} className="display mb-4 text-[30px] leading-none">
				En una sola divisa
			</h2>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${id}-target`}>Convertir el patrimonio a</Label>
				<Select value={target ?? NONE} onValueChange={choose}>
					<SelectTrigger id={`${id}-target`} className="w-full max-w-[280px]">
						<SelectValue placeholder="Elegir divisa" />
					</SelectTrigger>
					<SelectContent className="max-h-72">
						<SelectItem value={NONE}>Sin convertir</SelectItem>
						{options.map((c) => (
							<SelectItem key={c.code} value={c.code}>
								<span className="font-semibold">{c.code}</span>
								<span className="text-paper-3">{c.name}</span>
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>

			{!target ? (
				<p className="mt-4 text-[13px] text-paper-3">
					Elige una divisa para ver el total con los tipos de cambio que
					registraste. Nunca se adivina un tipo.
				</p>
			) : converted.isLoading ? (
				<Skeleton className="mt-5 h-[64px] w-60" />
			) : converted.error ? (
				<ErrorNotice
					className="mt-4"
					error={converted.error}
					onRetry={() => converted.refetch()}
				/>
			) : conversion ? (
				<ConversionResult
					ws={ws}
					conversion={conversion}
					at={converted.data?.at ?? ""}
					timeZone={timeZone}
					writable={writable}
					format={format}
				/>
			) : null}
		</section>
	);
}

function ConversionResult({
	ws,
	conversion,
	at,
	timeZone,
	writable,
	format,
}: {
	ws: string;
	conversion: NonNullable<NetWorth["conversion"]>;
	at: string;
	timeZone: string;
	writable: boolean;
	format: (amount: string, currency: string) => string;
}) {
	const { target, total, missing_rates: missing, rates } = conversion;
	return (
		<div className="mt-5 flex flex-col gap-4">
			{total !== null && total !== undefined ? (
				<p
					className="flex flex-wrap items-end gap-x-2"
					data-testid="converted-total"
				>
					<span
						className={cn(
							"display tabular text-[56px] leading-[0.85]",
							signOf(total) < 0 ? "text-ink-fucsia" : "text-paper",
						)}
					>
						{format(total, target)}
					</span>
					<span className="display pb-0.5 text-[24px] leading-none text-paper-3">
						{target}
					</span>
				</p>
			) : (
				<div
					role="status"
					className="flex flex-col gap-3 border border-ink-naranja p-3"
					data-testid="missing-rates"
				>
					<p className="flex items-start gap-2 font-semibold text-ink-naranja">
						<TriangleAlertIcon
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0"
						/>
						Sin total en {target}: falta{missing.length > 1 ? "n" : ""} el tipo
						de {missing.map((code) => `${code} → ${target}`).join(", ")}.
					</p>
					<p className="text-[13px] text-paper-2">
						Un total parcial engañaría, así que no se calcula. Registra el tipo
						que falta (o su inverso) y el total aparece aquí.
					</p>
					{writable ? (
						<div className="flex flex-wrap gap-2">
							{missing.map((code) => (
								<Button key={code} asChild variant="outline" size="sm">
									<a
										href={financeRoutes.currencies(ws, {
											base: code,
											quote: target,
										})}
									>
										Registrar {code} → {target}
									</a>
								</Button>
							))}
						</div>
					) : null}
				</div>
			)}
			{rates.length > 0 ? (
				<ul className="flex flex-col gap-1 text-[13px] text-paper-3">
					{rates.map((rate) => (
						<li key={rate.currency} className="tabular">
							1 {rate.currency} = {formatAmount(rate.rate)} {target}
							{rate.inverse ? " (inverso del registrado)" : ""} · desde{" "}
							{shortDate(rate.valid_at, timeZone)}
						</li>
					))}
				</ul>
			) : null}
			{at ? (
				<p className="text-[12px] text-paper-4">
					Calculado con los tipos vigentes el {shortDate(at, timeZone)}.
				</p>
			) : null}
		</div>
	);
}

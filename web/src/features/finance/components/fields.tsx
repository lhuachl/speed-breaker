import type { ReactNode } from "react";
import { FieldMessage } from "@/components/states/FormError";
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
import type { Currency } from "@/hooks/use-currencies";
import { cn } from "@/lib/utils";
import type { Account } from "../hooks";
import { accountKindLabel } from "../labels";

/** Campo con etiqueta, control y mensaje (error o ayuda) enlazados por id. */
export function Field({
	id,
	label,
	error,
	hint,
	children,
	className,
}: {
	id: string;
	label: ReactNode;
	error?: string | undefined;
	hint?: string | undefined;
	children: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("flex min-w-0 flex-col gap-2", className)}>
			<Label htmlFor={id}>{label}</Label>
			{children}
			<FieldMessage id={`${id}-msg`} error={error} hint={hint} />
		</div>
	);
}

/** Props de accesibilidad de un control con su mensaje. */
export function describedBy(id: string, error?: string) {
	return {
		id,
		"aria-invalid": Boolean(error),
		"aria-describedby": `${id}-msg`,
	} as const;
}

/** Divisas para elegir: las propias del workspace primero, luego el catálogo global. */
export function CurrencySelect({
	id,
	value,
	onChange,
	currencies,
	error,
	placeholder = "Elegir divisa",
	exclude,
}: {
	id: string;
	value: string;
	onChange: (code: string) => void;
	currencies: Currency[];
	error?: string | undefined;
	placeholder?: string;
	exclude?: (currency: Currency) => boolean;
}) {
	const visible = currencies.filter((c) => !exclude?.(c));
	const own = visible.filter((c) => c.custom);
	const global = visible.filter((c) => !c.custom);
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger className="w-full" {...describedBy(id, error)}>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent className="max-h-72">
				{own.length > 0 ? (
					<SelectGroup>
						<SelectLabel>Propias del workspace</SelectLabel>
						{own.map((c) => (
							<SelectItem key={c.code} value={c.code}>
								<span className="font-semibold">{c.code}</span>
								<span className="text-paper-3">{c.name}</span>
							</SelectItem>
						))}
					</SelectGroup>
				) : null}
				<SelectGroup>
					{own.length > 0 ? <SelectLabel>Catálogo global</SelectLabel> : null}
					{global.map((c) => (
						<SelectItem key={c.code} value={c.code}>
							<span className="font-semibold">{c.code}</span>
							<span className="text-paper-3">{c.name}</span>
						</SelectItem>
					))}
				</SelectGroup>
			</SelectContent>
		</Select>
	);
}

/** Cuentas para elegir, con su divisa a la vista. */
export function AccountSelect({
	id,
	value,
	onChange,
	accounts,
	error,
	placeholder = "Elegir cuenta",
}: {
	id: string;
	value: string;
	onChange: (id: string) => void;
	accounts: Account[];
	error?: string | undefined;
	placeholder?: string;
}) {
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger className="w-full" {...describedBy(id, error)}>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent className="max-h-72">
				{accounts.map((a) => (
					<SelectItem key={a.id} value={a.id}>
						<span className="font-semibold">{a.name}</span>
						<span className="text-paper-3">
							{a.currency} · {accountKindLabel(a.kind)}
						</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

import type { Schema } from "@/lib/api/client";
import { startOfLocalDay } from "@/lib/time";
import { checkAmount } from "./decimal";
import type { MovementTab } from "./routes";

type AccountLike = {
	id: string;
	currency: string;
	archived_at?: string | null;
};

export interface MovementValues {
	accountId: string;
	toAccountId: string;
	amount: string;
	rate: string;
	categoryId: string;
	/** Día local `YYYY-MM-DD` del workspace. */
	date: string;
	description: string;
	note: string;
	tags: string;
}

export interface MovementContext {
	accounts: Map<string, AccountLike>;
	scaleOf: (currency: string) => number | undefined;
	today: string;
	timeZone: string;
}

export type MovementBody =
	| { tab: "ingreso" | "gasto"; body: Schema<"NewTransaction"> }
	| { tab: "transferencia"; body: Schema<"NewTransfer"> }
	| { tab: "cambio"; body: Schema<"NewExchange"> };

export type Validation<T> =
	| { ok: true; value: T }
	| { ok: false; errors: Record<string, string> };

/** `"diseño, Cliente A ,diseño"` → `["diseño", "Cliente A"]`. */
export function parseTags(raw: string): string[] {
	const tags: string[] = [];
	for (const part of raw.split(",")) {
		const tag = part.trim();
		if (tag && !tags.includes(tag)) tags.push(tag);
	}
	return tags;
}

/**
 * Instante de un movimiento a partir del día elegido. Hoy se omite (la API
 * usa «ahora»); otro día va a las 12:00 locales, lejos de la medianoche, para
 * que caiga en ese día del workspace sea cual sea el horario de verano.
 */
export function occurredAt(
	day: string,
	today: string,
	timeZone: string,
): string | undefined {
	if (!day || day === today) return undefined;
	const start = startOfLocalDay(day, timeZone).getTime();
	return new Date(start + 12 * 3600_000).toISOString();
}

function optionalText(value: string): string | undefined {
	const text = value.trim();
	return text ? text : undefined;
}

/** Valida el formulario de movimiento y arma el cuerpo de la petición. */
export function validateMovement(
	tab: MovementTab,
	values: MovementValues,
	ctx: MovementContext,
): Validation<MovementBody> {
	const errors: Record<string, string> = {};
	const tags = parseTags(values.tags);
	if (tags.some((tag) => tag.length > 40) || tags.length > 20) {
		errors.tags = "Hasta 20 etiquetas, de 40 caracteres como mucho.";
	}
	if (values.description.trim().length > 200) {
		errors.description = "La descripción admite hasta 200 caracteres.";
	}
	if (values.note.trim().length > 2000) {
		errors.note = "La nota admite hasta 2000 caracteres.";
	}
	if (values.date && values.date > ctx.today) {
		errors.occurred_at = "La fecha no puede ser futura.";
	}
	const meta = {
		description: optionalText(values.description),
		note: optionalText(values.note),
		tags,
		occurred_at: occurredAt(values.date, ctx.today, ctx.timeZone),
	};
	const from = ctx.accounts.get(values.accountId);
	const to = ctx.accounts.get(values.toAccountId);
	const fromField =
		tab === "ingreso" || tab === "gasto" ? "account_id" : "from_account_id";
	if (!from) errors[fromField] = "Elige una cuenta.";
	else if (from.archived_at) errors[fromField] = "Esa cuenta está archivada.";

	const amountField = tab === "cambio" ? "from_amount" : "amount";
	const amount = checkAmount(
		values.amount,
		from ? ctx.scaleOf(from.currency) : undefined,
	);
	if (!amount.ok) errors[amountField] = amount.message;

	if (tab === "transferencia" || tab === "cambio") {
		if (!to) errors.to_account_id = "Elige la cuenta de destino.";
		else if (to.id === from?.id)
			errors.to_account_id = "El destino debe ser otra cuenta.";
		else if (to.archived_at)
			errors.to_account_id = "Esa cuenta está archivada.";
		else if (from && tab === "transferencia" && to.currency !== from.currency)
			errors.to_account_id = `El destino debe estar en ${from.currency}. Para cambiar de divisa, usa Cambio de divisa.`;
		else if (from && tab === "cambio" && to.currency === from.currency)
			errors.to_account_id =
				"Las dos cuentas usan la misma divisa: usa Transferencia.";
	}

	let rate = "";
	if (tab === "cambio") {
		const check = checkAmount(values.rate, 18);
		if (!check.ok) {
			errors.fx_rate =
				check.reason === "empty" ? "Escribe el tipo de cambio." : check.message;
		} else rate = check.value;
	}

	if (Object.keys(errors).length > 0 || !amount.ok || !from) {
		return { ok: false, errors };
	}

	const clean = <T extends object>(body: T): T =>
		Object.fromEntries(
			Object.entries(body).filter(([, value]) => value !== undefined),
		) as T;

	switch (tab) {
		case "ingreso":
		case "gasto":
			return {
				ok: true,
				value: {
					tab,
					body: clean({
						kind: tab === "ingreso" ? "income" : "expense",
						account_id: from.id,
						amount: amount.value,
						category_id: values.categoryId || undefined,
						...meta,
					}),
				},
			};
		case "transferencia":
			return {
				ok: true,
				value: {
					tab,
					body: clean({
						from_account_id: from.id,
						to_account_id: to?.id ?? "",
						amount: amount.value,
						...meta,
					}),
				},
			};
		case "cambio":
			return {
				ok: true,
				value: {
					tab,
					body: clean({
						from_account_id: from.id,
						to_account_id: to?.id ?? "",
						from_amount: amount.value,
						fx_rate: rate,
						...meta,
					}),
				},
			};
	}
}

export interface AccountValues {
	name: string;
	kind: string;
	currency: string;
	openingBalance: string;
}

/** Valida el alta de una cuenta. El saldo inicial es opcional y, si va, mayor que cero. */
export function validateAccount(
	values: AccountValues,
	scaleOf: (currency: string) => number | undefined,
): Validation<Schema<"NewAccount">> {
	const errors: Record<string, string> = {};
	const name = values.name.trim();
	if (!name) errors.name = "Ponle un nombre a la cuenta.";
	else if (name.length > 120)
		errors.name = "El nombre admite hasta 120 caracteres.";
	if (!values.kind) errors.kind = "Elige el tipo de cuenta.";
	if (!values.currency) errors.currency = "Elige la divisa de la cuenta.";
	let opening: string | undefined;
	if (values.openingBalance.trim()) {
		const check = checkAmount(
			values.openingBalance,
			values.currency ? scaleOf(values.currency) : undefined,
		);
		if (!check.ok) {
			errors.opening_balance =
				check.reason === "zero"
					? "Si la cuenta empieza en cero, deja el saldo inicial vacío."
					: check.message;
		} else opening = check.value;
	}
	if (Object.keys(errors).length > 0) return { ok: false, errors };
	return {
		ok: true,
		value: {
			name,
			kind: values.kind as Schema<"AccountKind">,
			currency: values.currency,
			...(opening ? { opening_balance: opening } : {}),
		},
	};
}

/**
 * Gasto, ingreso o transferencia. Los importes viajan como cadenas y cada
 * intento lleva su `Idempotency-Key` (ADR 0009).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import { useRef, useState } from "react";
import { View } from "react-native";
import { type Schema, unwrap } from "@/api/client";
import { describeError } from "@/api/errors";
import { AttemptKeys } from "@/lib/attempts";
import { checkAmount, formatAmount } from "@/lib/money";
import { localDate, zonedInstant } from "@/lib/time";
import { useAuth } from "@/state/auth";
import { qk } from "@/state/query";
import { useWorkspace } from "@/state/workspace";
import { Button, Field, SelectRow } from "@/ui/controls";
import { Sheet, SheetOption, useSnackbar } from "@/ui/overlays";
import { Empty, ErrorNotice, Loading } from "@/ui/states";
import { Txt } from "@/ui/Txt";
import { color, space } from "@/ui/theme";
import {
	type Account,
	useAccounts,
	useCategories,
	useCurrencies,
} from "../data";
import { DayField } from "./pickers";

export type MoneyKind = "gasto" | "ingreso" | "transferencia";

const COPY: Record<MoneyKind, { submit: string; done: string }> = {
	gasto: { submit: "Registrar gasto", done: "Gasto registrado" },
	ingreso: { submit: "Registrar ingreso", done: "Ingreso registrado" },
	transferencia: {
		submit: "Transferir",
		done: "Transferencia registrada",
	},
};

type Body =
	| { kind: "gasto" | "ingreso"; body: Schema<"NewTransaction"> }
	| { kind: "transferencia"; body: Schema<"NewTransfer"> };

type Picker = "account" | "to" | "category" | null;

export function MoneyForm({ kind }: { kind: MoneyKind }) {
	const { api } = useAuth();
	const { ws, workspace, canWrite } = useWorkspace();
	const client = useQueryClient();
	const snack = useSnackbar();
	const accounts = useAccounts();
	const categories = useCategories();
	const currencies = useCurrencies();
	const today = localDate(new Date(), workspace.timezone);

	const [amount, setAmount] = useState("");
	const [accountId, setAccountId] = useState("");
	const [toId, setToId] = useState("");
	const [categoryId, setCategoryId] = useState("");
	// `null` es «hoy», aunque la pantalla siga abierta pasada la medianoche.
	const [picked, setDay] = useState<string | null>(null);
	const day = picked ?? today;
	const [description, setDescription] = useState("");
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [picker, setPicker] = useState<Picker>(null);
	const [keys] = useState(() => new AttemptKeys(() => Crypto.randomUUID()));
	// Un segundo toque antes de que React repinte no envía dos veces.
	const inFlight = useRef(false);

	const open = accounts.data?.filter((a) => !a.archived_at) ?? [];
	const account = open.find((a) => a.id === accountId) ?? open[0];
	const targets = open.filter(
		(a) => a.id !== account?.id && a.currency === account?.currency,
	);
	const target = targets.find((a) => a.id === toId);
	const wanted = kind === "gasto" ? "expense" : "income";
	const options = categories.data?.filter((c) => c.kind === wanted) ?? [];
	const category = options.find((c) => c.id === categoryId);
	const scale = account ? currencies.scaleOf(account.currency) : undefined;

	const mutation = useMutation({
		mutationFn: ({ request, key }: { request: Body; key: string }) => {
			const params = {
				path: { workspace_id: ws },
				header: { "Idempotency-Key": key },
			};
			return request.kind === "transferencia"
				? unwrap(
						api.POST("/workspaces/{workspace_id}/finance/transfers", {
							params,
							body: request.body,
						}),
					)
				: unwrap(
						api.POST("/workspaces/{workspace_id}/finance/transactions", {
							params,
							body: request.body,
						}),
					);
		},
	});

	const submit = () => {
		if (inFlight.current || !account) return;
		const checked = checkAmount(amount, scale);
		const next: Record<string, string> = {};
		if (!checked.ok) next.amount = checked.message;
		if (kind === "transferencia" && !target) {
			next.to_account_id = "Elige la cuenta de destino.";
		}
		setErrors(next);
		mutation.reset();
		if (!checked.ok || Object.keys(next).length > 0) return;

		const meta = {
			amount: checked.value,
			description: description.trim() || undefined,
			// Hoy se omite (la API usa «ahora»); otro día, a las 12:00 locales.
			occurred_at:
				day === today
					? undefined
					: zonedInstant(day, "12:00", workspace.timezone).toISOString(),
		};
		const request: Body =
			kind === "transferencia"
				? {
						kind,
						body: {
							...meta,
							from_account_id: account.id,
							to_account_id: target?.id ?? "",
						},
					}
				: {
						kind,
						body: {
							...meta,
							kind: wanted,
							account_id: account.id,
							category_id: category?.id,
						},
					};

		inFlight.current = true;
		mutation.mutate(
			{ request, key: keys.keyFor({ ws, ...request }) },
			{
				onSuccess: () => {
					keys.settle();
					snack(
						`${COPY[kind].done}: ${formatAmount(checked.value, { scale })} ${account.currency}`,
					);
					setAmount("");
					setDescription("");
					void client.invalidateQueries({ queryKey: qk.area(ws, "finance") });
					void client.invalidateQueries({ queryKey: qk.area(ws, "analytics") });
				},
				onSettled: () => {
					inFlight.current = false;
				},
			},
		);
	};

	if (!canWrite) {
		return (
			<Empty title="Solo lectura.">
				Tu rol en este workspace no permite registrar movimientos.
			</Empty>
		);
	}
	if (accounts.error) {
		return (
			<ErrorNotice error={accounts.error} onRetry={() => accounts.refetch()} />
		);
	}
	if (!accounts.data) return <Loading label="Cargando tus cuentas" />;
	if (!account) {
		return (
			<Empty title="No hay cuentas.">
				Crea una en la web (Finanzas → Cuentas) y podrás registrar aquí tus
				movimientos.
			</Empty>
		);
	}

	const failed = mutation.error
		? describeError(mutation.error, "finance.movement")
		: null;
	const accountText = (a: Account) => `${a.name} · ${a.currency}`;
	const accountDetail = (a: Account) =>
		`Saldo ${formatAmount(a.balance, { scale: currencies.scaleOf(a.currency) })} ${a.currency}`;

	return (
		<View style={{ gap: space.lg }}>
			<Field
				label={`Importe en ${account.currency}`}
				large
				value={amount}
				onChangeText={setAmount}
				keyboardType="decimal-pad"
				placeholder="0,00"
				error={errors.amount ?? failed?.fields.amount}
			/>
			<SelectRow
				label={kind === "transferencia" ? "Desde la cuenta" : "Cuenta"}
				value={accountText(account)}
				placeholder="Elige una cuenta"
				error={failed?.fields.account_id ?? failed?.fields.from_account_id}
				onPress={() => setPicker("account")}
			/>
			{kind === "transferencia" ? (
				<SelectRow
					label="A la cuenta"
					value={target ? accountText(target) : undefined}
					placeholder={
						targets.length
							? "Elige el destino"
							: `No hay otra cuenta en ${account.currency}`
					}
					error={errors.to_account_id ?? failed?.fields.to_account_id}
					onPress={() => setPicker("to")}
				/>
			) : (
				<SelectRow
					label="Categoría (opcional)"
					value={category?.name}
					placeholder="Sin categoría"
					error={failed?.fields.category_id}
					onPress={() => setPicker("category")}
				/>
			)}
			<DayField
				today={today}
				value={day}
				onChange={(next) => setDay(next === today ? null : next)}
			/>
			<Field
				label="Descripción (opcional)"
				value={description}
				onChangeText={setDescription}
				placeholder="p. ej. Hosting de diciembre"
				maxLength={200}
				error={failed?.fields.description}
			/>
			{failed ? (
				<Txt accessibilityRole="alert" style={{ color: color.fucsia }}>
					{failed.title}
					{failed.isServerError && failed.requestId
						? ` Código: ${failed.requestId}`
						: ""}
				</Txt>
			) : null}
			<Button
				label={COPY[kind].submit}
				busy={mutation.isPending}
				onPress={submit}
			/>

			<Sheet
				open={picker === "account" || picker === "to"}
				onClose={() => setPicker(null)}
				title={picker === "to" ? "A la cuenta" : "Cuenta"}
			>
				{(picker === "to" ? targets : open).map((a) => (
					<SheetOption
						key={a.id}
						label={accountText(a)}
						detail={accountDetail(a)}
						selected={a.id === (picker === "to" ? target?.id : account.id)}
						onPress={() => {
							(picker === "to" ? setToId : setAccountId)(a.id);
							setPicker(null);
						}}
					/>
				))}
				{picker === "to" && targets.length === 0 ? (
					<Txt variant="small">
						Las transferencias son entre cuentas de la misma divisa. El cambio
						de divisa se hace en la web.
					</Txt>
				) : null}
			</Sheet>
			<Sheet
				open={picker === "category"}
				onClose={() => setPicker(null)}
				title="Categoría"
			>
				<SheetOption
					label="Sin categoría"
					selected={!category}
					onPress={() => {
						setCategoryId("");
						setPicker(null);
					}}
				/>
				{options.map((c) => (
					<SheetOption
						key={c.id}
						label={c.name}
						selected={c.id === category?.id}
						onPress={() => {
							setCategoryId(c.id);
							setPicker(null);
						}}
					/>
				))}
			</Sheet>
		</View>
	);
}

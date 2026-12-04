import {
	ArrowDownLeftIcon,
	ArrowLeftRightIcon,
	ArrowUpRightIcon,
	CoinsIcon,
	LandmarkIcon,
	ListIcon,
	PiggyBankIcon,
	RepeatIcon,
	TagsIcon,
} from "lucide-react";
import type { CommandProvider } from "@/components/shell/commands";
import { financeRoutes } from "./routes";

/** Comandos de Finanzas en la paleta ⌘K. */
export const commands: CommandProvider = ({ ws }) => [
	{
		id: "finance.new-income",
		group: "Finanzas",
		label: "Nuevo ingreso",
		keywords: ["cobro", "factura", "dinero", "registrar"],
		icon: ArrowDownLeftIcon,
		href: financeRoutes.newMovement(ws, "ingreso"),
	},
	{
		id: "finance.new-expense",
		group: "Finanzas",
		label: "Nuevo gasto",
		keywords: ["pago", "compra", "dinero", "registrar"],
		icon: ArrowUpRightIcon,
		href: financeRoutes.newMovement(ws, "gasto"),
	},
	{
		id: "finance.new-transfer",
		group: "Finanzas",
		label: "Nueva transferencia",
		keywords: ["mover", "cuentas"],
		icon: ArrowLeftRightIcon,
		href: financeRoutes.newMovement(ws, "transferencia"),
	},
	{
		id: "finance.new-exchange",
		group: "Finanzas",
		label: "Nuevo cambio de divisa",
		keywords: ["cambiar", "dolares", "moneda", "fx"],
		icon: RepeatIcon,
		href: financeRoutes.newMovement(ws, "cambio"),
	},
	{
		id: "finance.accounts",
		group: "Finanzas",
		label: "Ir a cuentas",
		keywords: ["saldos", "banco", "tarjeta"],
		icon: LandmarkIcon,
		href: financeRoutes.accounts(ws),
	},
	{
		id: "finance.ledger",
		group: "Finanzas",
		label: "Ir a movimientos",
		keywords: ["transacciones", "ledger", "revertir"],
		icon: ListIcon,
		href: financeRoutes.ledger(ws),
	},
	{
		id: "finance.budgets",
		group: "Finanzas",
		label: "Ir a presupuestos",
		keywords: ["limite", "gasto mensual"],
		icon: PiggyBankIcon,
		href: financeRoutes.budgets(ws),
	},
	{
		id: "finance.categories",
		group: "Finanzas",
		label: "Ir a categorías",
		icon: TagsIcon,
		href: financeRoutes.categories(ws),
	},
	{
		id: "finance.currencies",
		group: "Finanzas",
		label: "Divisas y tipos de cambio",
		keywords: ["tipo de cambio", "moneda", "registrar tipo"],
		icon: CoinsIcon,
		href: financeRoutes.currencies(ws),
	},
];

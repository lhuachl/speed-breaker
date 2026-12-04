import type { ErrorCatalog } from "@/lib/errors";

const READ_ONLY =
	"Tu rol en este workspace es de lectura: puedes ver las finanzas, no cambiarlas.";
const ARCHIVED =
	"Una de las cuentas está archivada. Desarchívala para registrar movimientos en ella.";
const MONEY_CHANGED =
	"Este envío ya se registró con otros datos. Revisa Movimientos antes de repetirlo.";

const amount =
	"Escribe un importe mayor que cero, con los decimales de su divisa.";

/**
 * Mensajes de Finanzas (ADR 0013). La API distingue los conflictos por la
 * acción, así que cada acción tiene su ámbito: el mismo `CONFLICT` significa
 * «cuenta archivada» al registrar y «ya revertida» al revertir.
 */
export const catalog: ErrorCatalog = {
	scoped: {
		"finance.read": {
			FORBIDDEN: "Tu rol no permite ver las finanzas de este workspace.",
		},
		"finance.account.create": {
			FORBIDDEN: READ_ONLY,
			IDEMPOTENCY_KEY_REUSED: MONEY_CHANGED,
		},
		"finance.account.update": { FORBIDDEN: READ_ONLY },
		"finance.account.delete": {
			FORBIDDEN: READ_ONLY,
			CONFLICT:
				"La cuenta tiene movimientos y no se puede borrar: el ledger no olvida. Archívala para que no admita movimientos nuevos.",
		},
		"finance.transaction.create": {
			FORBIDDEN: READ_ONLY,
			CONFLICT: ARCHIVED,
			IDEMPOTENCY_KEY_REUSED: MONEY_CHANGED,
		},
		"finance.transfer": {
			FORBIDDEN: READ_ONLY,
			CONFLICT: ARCHIVED,
			IDEMPOTENCY_KEY_REUSED: MONEY_CHANGED,
		},
		"finance.exchange": {
			FORBIDDEN: READ_ONLY,
			CONFLICT: ARCHIVED,
			IDEMPOTENCY_KEY_REUSED: MONEY_CHANGED,
		},
		"finance.reverse": {
			FORBIDDEN: READ_ONLY,
			CONFLICT:
				"Esta transacción ya se revirtió (o es un reverso): solo se revierte una vez. Si el importe estaba mal, registra el movimiento de nuevo.",
			IDEMPOTENCY_KEY_REUSED: MONEY_CHANGED,
			RESOURCE_NOT_FOUND: "Esa transacción ya no existe.",
		},
		"finance.transaction.update": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND: "Esa transacción ya no existe.",
		},
		"finance.category.save": {
			FORBIDDEN: READ_ONLY,
			CONFLICT: "Ya hay una categoría con ese nombre en ese tipo. Elige otro.",
		},
		"finance.category.delete": { FORBIDDEN: READ_ONLY },
		"finance.budget.save": {
			FORBIDDEN: READ_ONLY,
			CONFLICT:
				"Ya hay un presupuesto para esa categoría, ese periodo y esa divisa. Cambia su importe en la lista.",
		},
		"finance.budget.delete": { FORBIDDEN: READ_ONLY },
		"finance.currency.create": {
			FORBIDDEN: READ_ONLY,
			CONFLICT:
				"Ya existe una divisa con ese código (en el catálogo global o en este workspace).",
		},
		"finance.rate.create": {
			FORBIDDEN: READ_ONLY,
			CONFLICT:
				"Ya hay un tipo de cambio para ese par en ese mismo instante. Cambia la fecha de vigencia.",
		},
		"finance.link": {
			FORBIDDEN: READ_ONLY,
			CONFLICT:
				"Esta transacción ya está vinculada a un proyecto. Desvincúlala antes de vincularla a otro.",
			RESOURCE_NOT_FOUND: "Ese proyecto ya no existe.",
		},
		"finance.unlink": {
			FORBIDDEN: READ_ONLY,
			RESOURCE_NOT_FOUND:
				"La transacción ya no estaba vinculada a ese proyecto.",
		},
	},
	fields: {
		"finance.account.create": {
			name: "Ponle un nombre a la cuenta (hasta 120 caracteres).",
			currency:
				"Elige una divisa de dinero: las divisas de tiempo no tienen cuentas.",
			opening_balance:
				"El saldo inicial debe ser mayor que cero y con los decimales de su divisa. Si empieza en cero, déjalo vacío.",
			kind: "Elige el tipo de cuenta.",
		},
		"finance.account.update": {
			name: "Ponle un nombre a la cuenta (hasta 120 caracteres).",
		},
		"finance.transaction.create": {
			amount,
			account_id: "Esa cuenta ya no existe en este workspace.",
			category_id:
				"La categoría debe ser del mismo tipo que el movimiento (ingreso o gasto).",
			description: "La descripción admite hasta 200 caracteres.",
			note: "La nota admite hasta 2000 caracteres.",
			tags: "Hasta 20 etiquetas de 40 caracteres como mucho.",
		},
		"finance.transfer": {
			amount,
			from_account_id: "Esa cuenta ya no existe en este workspace.",
			to_account_id:
				"Elige otra cuenta de destino, distinta del origen y en la misma divisa (para divisas distintas, usa Cambio de divisa).",
			description: "La descripción admite hasta 200 caracteres.",
			note: "La nota admite hasta 2000 caracteres.",
		},
		"finance.exchange": {
			from_amount: amount,
			fx_rate: "Escribe un tipo de cambio mayor que cero (hasta 18 decimales).",
			from_account_id: "Esa cuenta ya no existe en este workspace.",
			to_account_id:
				"La cuenta de destino debe tener otra divisa (para la misma, usa Transferencia).",
			description: "La descripción admite hasta 200 caracteres.",
			note: "La nota admite hasta 2000 caracteres.",
		},
		"finance.reverse": {
			note: "La nota admite hasta 2000 caracteres.",
		},
		"finance.transaction.update": {
			category_id:
				"La categoría debe ser del mismo tipo que el movimiento. Las transferencias y los cambios no llevan categoría.",
			description: "La descripción admite hasta 200 caracteres.",
			note: "La nota admite hasta 2000 caracteres.",
			tags: "Hasta 20 etiquetas de 40 caracteres como mucho.",
		},
		"finance.category.save": {
			name: "Escribe un nombre de hasta 80 caracteres.",
			kind: "Elige si es de ingresos o de gastos.",
		},
		"finance.budget.save": {
			amount:
				"Escribe un importe mayor que cero, con los decimales de su divisa.",
			category_id: "Elige una categoría de gastos.",
			currency: "Elige una divisa visible en este workspace.",
			period: "Elige el periodo.",
		},
		"finance.currency.create": {
			code: "El código lleva de 3 a 16 caracteres: mayúsculas, cifras o _, empezando por letra (HRS, PUNTOS_XP).",
			name: "Escribe un nombre de hasta 80 caracteres.",
			kind: "Elige propia, tiempo o cripto: las fiat vienen del catálogo global.",
			scale: "Los decimales van de 0 a 18.",
		},
		"finance.rate.create": {
			base: "Elige una divisa visible en este workspace.",
			quote: "La divisa cotizada debe ser distinta de la base.",
			rate: "Escribe un tipo mayor que cero (hasta 18 decimales).",
			valid_at: "Revisa la fecha de vigencia.",
		},
		"finance.link": {
			transaction_id:
				"Un reverso no se vincula a un proyecto: vincula la transacción original.",
		},
	},
};

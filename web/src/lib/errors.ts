import { ApiError, isApiError } from "@/lib/api/client";

/**
 * Catálogo de errores en español (ADR 0013). La API decide con `error.code` y,
 * en `VALIDATION_FAILED`, con el nombre del campo; sus mensajes son texto en
 * inglés para desarrolladores y nunca se muestran tal cual.
 *
 * Es aditivo: cada área declara su parte en `src/features/<área>/errors.ts`
 * exportando `catalog: ErrorCatalog`, y aquí se fusionan todas al importar.
 * Así ningún agente de feature necesita editar este archivo.
 */
export interface ErrorCatalog {
	/** Mensaje por código, para toda la app. */
	codes?: Record<string, string>;
	/** Mensaje por código dentro de un ámbito (`"auth.login"`, `"time.start"`…). */
	scoped?: Record<string, Record<string, string>>;
	/** Mensaje por campo de `VALIDATION_FAILED`; ámbito `"*"` para todos. */
	fields?: Record<string, Record<string, string>>;
}

/** Mensajes comunes. Los ámbitos de cada área viven en `src/features/<área>/errors.ts`. */
export const baseCatalog: ErrorCatalog = {
	codes: {
		VALIDATION_FAILED: "Revisa los campos marcados.",
		UNAUTHENTICATED: "Tu sesión terminó. Vuelve a entrar.",
		FORBIDDEN: "Tu rol en este workspace no permite hacer esto.",
		RESOURCE_NOT_FOUND: "No existe o ya no tienes acceso.",
		METHOD_NOT_ALLOWED: "Esta acción no está disponible.",
		CONFLICT:
			"Esto cambió mientras lo editabas. Recarga y vuelve a intentarlo.",
		IDEMPOTENCY_KEY_REUSED:
			"Esta operación ya se envió con otros datos. Vuelve a intentarlo.",
		REQUEST_TIMEOUT: "El servidor tardó demasiado. Vuelve a intentarlo.",
		RATE_LIMITED:
			"Demasiados intentos seguidos. Espera un momento y vuelve a probar.",
		SERVICE_UNAVAILABLE:
			"El servicio no está disponible ahora. Prueba otra vez en un momento.",
		INTERNAL_ERROR:
			"Algo falló en el servidor. Si se repite, comparte el código de la petición con soporte.",
		NETWORK_ERROR:
			"No hay conexión con el servidor. Revisa tu red y vuelve a intentarlo.",
		UNKNOWN: "No se pudo completar la acción. Vuelve a intentarlo.",
	},
	scoped: {},
	fields: {
		"*": {
			email: "Escribe un email válido, como nombre@dominio.com.",
			password: "La contraseña debe tener entre 12 y 128 caracteres.",
			display_name: "Escribe tu nombre (hasta 80 caracteres).",
			name: "Escribe un nombre: no puede quedar vacío ni ser demasiado largo.",
			timezone: "Elige una zona horaria de la lista.",
			color: "El color debe tener el formato #rrggbb.",
			description: "La descripción es demasiado larga.",
			due_date: "La fecha límite no puede ser anterior a la de inicio.",
			start_date: "Revisa la fecha de inicio.",
			"hourly_rate.amount":
				"La tarifa debe ser un importe positivo, como 45.50.",
			"hourly_rate.currency": "Esa divisa no existe en este workspace.",
			project_id: "Ese proyecto ya no existe en este workspace.",
			task_id: "Esa tarea ya no existe en este workspace.",
			assignee_id: "El responsable debe ser miembro del workspace.",
			note: "La nota es demasiado larga (hasta 2000 caracteres).",
			to: "La fecha final debe ser igual o posterior a la inicial.",
			from: "Revisa la fecha inicial.",
			cursor: "La lista cambió. Recarga la página.",
		},
	},
};

/** Partes de catálogo de cada área, fusionadas en el orden de sus rutas. */
const featureParts = import.meta.glob<ErrorCatalog>("../features/*/errors.ts", {
	eager: true,
	import: "catalog",
});

export function mergeCatalogs(
	...parts: ErrorCatalog[]
): Required<ErrorCatalog> {
	const merged: Required<ErrorCatalog> = { codes: {}, scoped: {}, fields: {} };
	for (const part of parts) {
		Object.assign(merged.codes, part.codes);
		for (const [scope, map] of Object.entries(part.scoped ?? {})) {
			merged.scoped[scope] = { ...merged.scoped[scope], ...map };
		}
		for (const [scope, map] of Object.entries(part.fields ?? {})) {
			merged.fields[scope] = { ...merged.fields[scope], ...map };
		}
	}
	return merged;
}

export const catalog = mergeCatalogs(
	baseCatalog,
	...Object.values(featureParts),
);

export interface DescribedError {
	/** Frase principal, en español, para un aviso o el pie de un formulario. */
	title: string;
	/** Mensajes por campo (`VALIDATION_FAILED`), ya traducidos. */
	fields: Record<string, string>;
	/** Código de la petición, para copiarlo en errores 5xx. */
	requestId: string | null;
	/** `true` en errores del servidor (5xx): se muestra el código de petición. */
	isServerError: boolean;
	code: string;
	status: number;
}

/**
 * Traduce cualquier error a un mensaje en español. `scope` elige los mensajes
 * de un formulario o acción concreta (`"auth.register"`).
 */
export function describeError(
	error: unknown,
	scope?: string,
	source: Required<ErrorCatalog> = catalog,
): DescribedError {
	const apiError: ApiError = isApiError(error)
		? error
		: new ApiError(
				0,
				"UNKNOWN",
				error instanceof Error ? error.message : String(error),
			);

	const scoped = scope ? source.scoped[scope] : undefined;
	const title =
		scoped?.[apiError.code] ??
		source.codes[apiError.code] ??
		(apiError.status >= 500
			? source.codes.INTERNAL_ERROR
			: source.codes.UNKNOWN) ??
		"No se pudo completar la acción.";

	const fields: Record<string, string> = {};
	if (apiError.code === "VALIDATION_FAILED") {
		const scopedFields = scope ? source.fields[scope] : undefined;
		for (const field of Object.keys(apiError.fields)) {
			fields[field] =
				scopedFields?.[field] ??
				source.fields["*"]?.[field] ??
				"Revisa este campo.";
		}
	}

	return {
		title,
		fields,
		requestId: apiError.requestId,
		isServerError: apiError.status >= 500,
		code: apiError.code,
		status: apiError.status,
	};
}

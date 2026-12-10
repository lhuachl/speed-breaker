/**
 * Errores de la API y su catálogo en español (ADR 0013). La app decide con
 * `error.code` y, en `VALIDATION_FAILED`, con el nombre del campo; el texto en
 * inglés de la API nunca se muestra. Copiado y recortado de `web/src/lib`.
 */

export class ApiError extends Error {
	readonly status: number;
	readonly code: string;
	readonly details: Record<string, unknown>;
	readonly requestId: string | null;

	constructor(
		status: number,
		code: string,
		message: string,
		details: Record<string, unknown> = {},
		requestId: string | null = null,
	) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
		this.details = details;
		this.requestId = requestId;
	}

	/** Errores por campo de `VALIDATION_FAILED`. */
	get fields(): Record<string, string> {
		const fields = this.details.fields;
		if (fields && typeof fields === "object")
			return fields as Record<string, string>;
		return {};
	}
}

export function isApiError(error: unknown): error is ApiError {
	return error instanceof ApiError;
}

interface ErrorEnvelope {
	error: {
		code: string;
		message: string;
		details?: Record<string, unknown>;
		request_id?: string | null;
	};
}

function isEnvelope(value: unknown): value is ErrorEnvelope {
	if (!value || typeof value !== "object") return false;
	const inner = (value as { error?: unknown }).error;
	return Boolean(inner && typeof inner === "object" && "code" in inner);
}

export function toApiError(response: Response, body: unknown): ApiError {
	if (isEnvelope(body)) {
		const { code, message, details, request_id } = body.error;
		return new ApiError(
			response.status,
			code,
			message,
			details ?? {},
			request_id ?? response.headers.get("x-request-id"),
		);
	}
	return new ApiError(
		response.status,
		response.status >= 500 ? "INTERNAL_ERROR" : "UNKNOWN",
		`HTTP ${response.status}`,
		{},
		response.headers.get("x-request-id"),
	);
}

const CODES: Record<string, string> = {
	VALIDATION_FAILED: "Revisa los campos marcados.",
	UNAUTHENTICATED: "Tu sesión terminó. Vuelve a entrar.",
	EMAIL_NOT_VERIFIED:
		"Todavía no confirmaste tu correo. Abre el enlace que te enviamos o pide otro.",
	FORBIDDEN: "Tu rol en este workspace no permite hacer esto.",
	RESOURCE_NOT_FOUND: "No existe o ya no tienes acceso.",
	METHOD_NOT_ALLOWED: "Esta acción no está disponible.",
	CONFLICT: "Esto cambió mientras lo editabas. Recarga y vuelve a intentarlo.",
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
		"No hay conexión con el servidor. Revisa tu red y la dirección del servidor.",
	UNKNOWN: "No se pudo completar la acción. Vuelve a intentarlo.",
};

const READ_ONLY =
	"Tu rol en este workspace es de lectura: puedes ver, pero no cambiar.";

const SCOPED: Record<string, Record<string, string>> = {
	"auth.login": {
		UNAUTHENTICATED: "El email o la contraseña no coinciden.",
		RATE_LIMITED:
			"Demasiados intentos con este email. Espera unos minutos y vuelve a probar.",
	},
	"auth.register": {
		RATE_LIMITED:
			"Demasiados intentos de registro. Espera unos minutos y vuelve a probar.",
		SERVICE_UNAVAILABLE:
			"Ahora no podemos enviar el correo de confirmación. Prueba otra vez en un momento.",
	},
	"auth.resend": {
		RATE_LIMITED:
			"Ya pediste varios correos. Espera unos minutos antes de pedir otro.",
		SERVICE_UNAVAILABLE:
			"Ahora no podemos enviar correos. Prueba otra vez en un momento.",
	},
	"projects.list": {
		RESOURCE_NOT_FOUND: "Este workspace no existe o ya no eres miembro.",
	},
	"projects.detail": {
		RESOURCE_NOT_FOUND: "Este proyecto no existe o se borró.",
	},
	"projects.create": { FORBIDDEN: READ_ONLY },
	"projects.economics": {
		FORBIDDEN: "Tu rol no permite ver la rentabilidad de este proyecto.",
		RESOURCE_NOT_FOUND: "Este proyecto ya no existe.",
	},
	"tasks.create": {
		FORBIDDEN: READ_ONLY,
		RESOURCE_NOT_FOUND: "El proyecto ya no existe.",
	},
	"tasks.update": {
		FORBIDDEN: READ_ONLY,
		RESOURCE_NOT_FOUND: "Esa tarea ya no existe.",
	},
	"time.start": {
		CONFLICT: "Ya tienes un temporizador en marcha.",
		FORBIDDEN:
			"Tu rol en este workspace es de lectura: no puedes registrar tiempo.",
	},
	"time.stop": { RESOURCE_NOT_FOUND: "El temporizador ya estaba detenido." },
	"time.entry": {
		FORBIDDEN:
			"Tu rol en este workspace es de lectura: no puedes registrar tiempo.",
	},
	"finance.movement": {
		FORBIDDEN: READ_ONLY,
		CONFLICT: "La cuenta está archivada o cambió. Recarga y revisa.",
		RESOURCE_NOT_FOUND: "La cuenta o la categoría ya no existe.",
	},
};

const FIELDS: Record<string, string> = {
	email: "Escribe un email válido, como nombre@dominio.com.",
	password: "La contraseña debe tener entre 12 y 128 caracteres.",
	display_name: "Escribe tu nombre (hasta 80 caracteres).",
	name: "Escribe un nombre: no puede quedar vacío ni ser demasiado largo.",
	title: "Escribe un título (hasta 500 caracteres).",
	timezone: "Elige una zona horaria de la lista.",
	project_id: "Ese proyecto ya no existe en este workspace.",
	task_id: "Esa tarea ya no existe en este workspace.",
	note: "La nota es demasiado larga (hasta 2000 caracteres).",
	account_id: "Elige una cuenta activa.",
	from_account_id: "Elige una cuenta de origen activa.",
	to_account_id: "El destino debe ser otra cuenta de la misma divisa.",
	category_id: "La categoría no corresponde a este movimiento.",
	amount: "Escribe un importe positivo con los decimales de la divisa.",
	description: "La descripción es demasiado larga.",
	occurred_at: "La fecha no es válida.",
	started_at: "Revisa el día y la hora de inicio.",
	stopped_at: "El fin debe ser posterior al inicio.",
};

export interface DescribedError {
	title: string;
	fields: Record<string, string>;
	requestId: string | null;
	isServerError: boolean;
	code: string;
	status: number;
}

/** Traduce cualquier error a español. `scope` elige el mensaje de una acción. */
export function describeError(error: unknown, scope?: string): DescribedError {
	const apiError = isApiError(error)
		? error
		: new ApiError(
				0,
				"UNKNOWN",
				error instanceof Error ? error.message : String(error),
			);
	const title =
		(scope ? SCOPED[scope]?.[apiError.code] : undefined) ??
		CODES[apiError.code] ??
		(apiError.status >= 500 ? CODES.INTERNAL_ERROR : CODES.UNKNOWN) ??
		"No se pudo completar la acción.";
	const fields: Record<string, string> = {};
	if (apiError.code === "VALIDATION_FAILED") {
		for (const field of Object.keys(apiError.fields)) {
			fields[field] = FIELDS[field] ?? "Revisa este campo.";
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

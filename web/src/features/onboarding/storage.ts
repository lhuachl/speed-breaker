/**
 * Progreso de la guía de inicio que la API no guarda: si el usuario la cerró,
 * qué zonas confirmó, qué divisas eligió y si saltó la cuenta. Vive en este
 * navegador, por usuario (así un navegador compartido no mezcla cuentas) y con
 * versión, como el ajuste de capacidad (`lib/capacity.ts`).
 *
 * Lo demás (proyecto, temporizador, cuenta) se deduce de los datos reales.
 */
export interface OnboardingState {
	/** El usuario cerró o terminó la guía: Hoy deja de ofrecerla. */
	dismissed: boolean;
	/** Workspaces cuya zona horaria confirmó. */
	zones: Record<string, true>;
	/** Divisas de trabajo por workspace, en el orden en que las eligió. */
	currencies: Record<string, string[]>;
	/** Workspaces en los que decidió no crear una cuenta todavía. */
	accountSkipped: Record<string, true>;
}

export const EMPTY_STATE: OnboardingState = {
	dismissed: false,
	zones: {},
	currencies: {},
	accountSkipped: {},
};

export const storageKey = (userId: string) => `sb.onboarding.v1.${userId}`;

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Lee el estado; cualquier valor corrupto o ajeno vuelve al estado vacío. */
export function parseState(raw: string | null): OnboardingState {
	if (!raw) return EMPTY_STATE;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return EMPTY_STATE;
	}
	if (!isRecord(data)) return EMPTY_STATE;
	const flags = (value: unknown): Record<string, true> => {
		if (!isRecord(value)) return {};
		const out: Record<string, true> = {};
		for (const [key, flag] of Object.entries(value))
			if (flag === true) out[key] = true;
		return out;
	};
	const currencies: Record<string, string[]> = {};
	if (isRecord(data.currencies)) {
		for (const [ws, codes] of Object.entries(data.currencies)) {
			if (Array.isArray(codes)) {
				currencies[ws] = codes.filter(
					(code): code is string => typeof code === "string",
				);
			}
		}
	}
	return {
		dismissed: data.dismissed === true,
		zones: flags(data.zones),
		currencies,
		accountSkipped: flags(data.accountSkipped),
	};
}

export function readState(userId: string | undefined): OnboardingState {
	if (!userId) return EMPTY_STATE;
	try {
		return parseState(window.localStorage.getItem(storageKey(userId)));
	} catch {
		// Almacenamiento bloqueado (modo privado): la guía empieza de cero.
		return EMPTY_STATE;
	}
}

export function writeState(userId: string, state: OnboardingState): void {
	try {
		window.localStorage.setItem(storageKey(userId), JSON.stringify(state));
	} catch {
		// Sin almacenamiento, el progreso dura lo que dure la página.
	}
}

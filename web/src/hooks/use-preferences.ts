import {
	type QueryClient,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";
import {
	api,
	fetchAllPages,
	isApiError,
	type Schema,
	unwrap,
} from "@/lib/api/client";
import { MAX_CAPACITY_HOURS, MIN_CAPACITY_HOURS } from "@/lib/capacity";
import { describeError } from "@/lib/errors";
import { qk } from "@/lib/query";

/**
 * Preferencias del miembro en un workspace (capacidad diaria y guía de inicio).
 * Viven en la API, así acompañan al usuario en cualquier dispositivo.
 */
export type Preferences = Schema<"MemberPreferences">;
export type OnboardingStep = Schema<"OnboardingStep">;

export const preferencesKey = (ws: string) =>
	["ws", ws, "preferences"] as const;

function fetchPreferences(ws: string) {
	return unwrap(
		api.GET("/workspaces/{workspace_id}/me/preferences", {
			params: { path: { workspace_id: ws } },
		}),
	);
}

function putPreferences(ws: string, body: Preferences) {
	return unwrap(
		api.PUT("/workspaces/{workspace_id}/me/preferences", {
			params: { path: { workspace_id: ws } },
			body,
		}),
	);
}

export function usePreferences(ws: string) {
	const client = useQueryClient();
	return useQuery({
		queryKey: preferencesKey(ws),
		queryFn: async () => {
			await migrateLegacyStorage(client);
			return fetchPreferences(ws);
		},
	});
}

/**
 * Cambia las preferencias: se pintan al momento y se guardan en orden (la API
 * reemplaza el objeto entero). Sin las preferencias cargadas no hace nada.
 */
export function useUpdatePreferences(ws: string) {
	const client = useQueryClient();
	const { mutate } = useMutation({
		scope: { id: `preferences:${ws}` },
		mutationFn: (next: Preferences) => putPreferences(ws, next),
		onError: (error) => {
			toast.error(describeError(error, "preferences.save").title);
			void client.invalidateQueries({ queryKey: preferencesKey(ws) });
		},
	});
	return useCallback(
		async (change: (current: Preferences) => Preferences) => {
			const key = preferencesKey(ws);
			await client.cancelQueries({ queryKey: key });
			const current = client.getQueryData<Preferences>(key);
			if (!current) return;
			const next = change(current);
			client.setQueryData(key, next);
			mutate(next);
		},
		[client, ws, mutate],
	);
}

/** Añade un paso de la guía dado por hecho, sin repetirlo. */
export function withStep(
	current: Preferences,
	step: OnboardingStep,
): Preferences {
	if (current.onboarding.completed_steps.includes(step)) return current;
	return {
		...current,
		onboarding: {
			...current.onboarding,
			completed_steps: [...current.onboarding.completed_steps, step],
		},
	};
}

// ------------------------------------------- lo que guardaba este navegador

/**
 * Antes de existir las preferencias en la API, la capacidad y la guía de inicio
 * vivían en `localStorage`. Se suben una vez a cada workspace del usuario y se
 * borran; si algo falla, se quedan para el siguiente intento.
 */
const capacityKey = (userId: string) => `sb.capacity.${userId}`;
const onboardingKey = (userId: string) => `sb.onboarding.v1.${userId}`;

export interface LegacyValues {
	capacity: number | null;
	dismissed: boolean;
	zones: Set<string>;
	accountSkipped: Set<string>;
	/** Divisas de trabajo por workspace, en el orden en que se eligieron. */
	currencies: Record<string, string[]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Interpreta lo guardado; cualquier valor corrupto o ajeno se ignora. */
export function parseLegacy(
	capacityRaw: string | null,
	onboardingRaw: string | null,
): LegacyValues {
	const hours = capacityRaw === null ? Number.NaN : Number(capacityRaw);
	let data: unknown = null;
	try {
		data = onboardingRaw ? JSON.parse(onboardingRaw) : null;
	} catch {
		// JSON roto: no hay nada que recuperar de la guía.
	}
	const record = isRecord(data) ? data : {};
	const flags = (value: unknown) =>
		new Set(
			isRecord(value)
				? Object.keys(value).filter((key) => value[key] === true)
				: [],
		);
	const currencies: Record<string, string[]> = {};
	if (isRecord(record.currencies)) {
		for (const [ws, codes] of Object.entries(record.currencies)) {
			if (Array.isArray(codes)) {
				currencies[ws] = codes.filter(
					(code): code is string => typeof code === "string",
				);
			}
		}
	}
	return {
		capacity:
			Number.isInteger(hours) &&
			hours >= MIN_CAPACITY_HOURS &&
			hours <= MAX_CAPACITY_HOURS
				? hours
				: null,
		dismissed: record.dismissed === true,
		zones: flags(record.zones),
		accountSkipped: flags(record.accountSkipped),
		currencies,
	};
}

/** Lo de la API manda; lo antiguo solo rellena lo que falta. */
export function mergeLegacy(
	current: Preferences,
	legacy: LegacyValues,
	ws: string,
): Preferences {
	let next: Preferences = {
		daily_capacity_hours: current.daily_capacity_hours ?? legacy.capacity,
		onboarding: {
			...current.onboarding,
			dismissed: current.onboarding.dismissed || legacy.dismissed,
		},
	};
	if (legacy.zones.has(ws)) next = withStep(next, "timezone");
	if (legacy.accountSkipped.has(ws)) next = withStep(next, "account");
	return next;
}

function readStored(key: string): string | null {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function hasLegacyKeys(): boolean {
	try {
		return Object.keys(window.localStorage).some(
			(key) =>
				key.startsWith("sb.capacity.") || key.startsWith("sb.onboarding.v1."),
		);
	} catch {
		return false;
	}
}

let migration: Promise<void> | null = null;

export function migrateLegacyStorage(client: QueryClient): Promise<void> {
	if (!hasLegacyKeys()) return Promise.resolve();
	migration ??= runMigration(client)
		.catch(() => {
			// Se reintenta en la próxima carga: lo guardado sigue ahí.
		})
		.finally(() => {
			migration = null;
		});
	return migration;
}

async function runMigration(client: QueryClient): Promise<void> {
	const me = await unwrap(api.GET("/users/me"));
	const capacityRaw = readStored(capacityKey(me.id));
	const onboardingRaw = readStored(onboardingKey(me.id));
	// Lo de otra cuenta de este navegador espera a que entre su dueño.
	if (capacityRaw === null && onboardingRaw === null) return;
	const legacy = parseLegacy(capacityRaw, onboardingRaw);

	const workspaces = await fetchAllPages((cursor) =>
		unwrap(
			api.GET("/workspaces", {
				params: { query: { limit: 100, ...(cursor ? { cursor } : {}) } },
			}),
		),
	);
	for (const workspace of workspaces) {
		const current = await fetchPreferences(workspace.id);
		const next = mergeLegacy(current, legacy, workspace.id);
		if (JSON.stringify(next) !== JSON.stringify(current)) {
			await putPreferences(workspace.id, next);
		}
		const codes = legacy.currencies[workspace.id] ?? [];
		const admin = workspace.role === "owner" || workspace.role === "admin";
		if (
			admin &&
			codes.length > 0 &&
			workspace.working_currencies.length === 0
		) {
			try {
				await unwrap(
					api.PATCH("/workspaces/{workspace_id}", {
						params: { path: { workspace_id: workspace.id } },
						body: { working_currencies: codes },
					}),
				);
			} catch (error) {
				// Una divisa que ya no vale no impide subir lo demás.
				if (!isApiError(error) || error.status !== 422) throw error;
			}
		}
	}
	window.localStorage.removeItem(capacityKey(me.id));
	window.localStorage.removeItem(onboardingKey(me.id));
	await client.invalidateQueries({ queryKey: qk.workspaces() });
}

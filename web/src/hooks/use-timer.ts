import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
	ApiError,
	api,
	isApiError,
	type Schema,
	unwrap,
} from "@/lib/api/client";
import { qk } from "@/lib/query";

export type TimeEntry = Schema<"TimeEntryView">;
export type TimerState = Schema<"TimerState">;

/**
 * Estado del temporizador: la única fuente de verdad es `GET /time/timer`.
 * Todas las islas leen la misma entrada de la caché, así la franja superior,
 * Hoy y la paleta de comandos nunca discrepan.
 */
export function useTimer(ws: string) {
	return useQuery({
		queryKey: qk.timer(ws),
		queryFn: () =>
			unwrap(
				api.GET("/workspaces/{workspace_id}/time/timer", {
					params: { path: { workspace_id: ws } },
				}),
			),
		refetchInterval: 60_000,
		staleTime: 15_000,
	});
}

/**
 * Segundos transcurridos de la entrada en marcha, en vivo. Parte de
 * `duration_seconds` (calculado por la API al responder) y suma el tiempo local
 * desde esa respuesta: así el desfase del reloj del navegador no importa.
 */
export function useElapsedSeconds(
	entry: TimeEntry | null | undefined,
	fetchedAt: number,
): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!entry?.running) return;
		setNow(Date.now());
		const id = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(id);
	}, [entry?.running]);
	if (!entry) return 0;
	if (!entry.running) return entry.duration_seconds;
	return (
		entry.duration_seconds + Math.max(0, Math.floor((now - fetchedAt) / 1000))
	);
}

export interface StartTimerInput {
	project_id?: string | null;
	task_id?: string | null;
	note?: string | null;
	billable?: boolean | null;
}

/** Detalle del 409 de `start`: el temporizador en marcha y su workspace. */
export interface RunningElsewhere {
	workspaceId: string | null;
	entryId: string | null;
}

/** Si el error es «ya hay un temporizador en marcha», devuelve dónde corre. */
export function runningElsewhere(error: unknown): RunningElsewhere | null {
	if (!isApiError(error) || error.status !== 409) return null;
	const workspaceId = error.details.workspace_id;
	const entryId = error.details.running_entry_id;
	return {
		workspaceId: typeof workspaceId === "string" ? workspaceId : null,
		entryId: typeof entryId === "string" ? entryId : null,
	};
}

async function stopIn(workspaceId: string): Promise<TimeEntry> {
	return unwrap(
		api.POST("/workspaces/{workspace_id}/time/timer/stop", {
			params: { path: { workspace_id: workspaceId } },
		}),
	);
}

function invalidateTime(client: ReturnType<typeof useQueryClient>, ws: string) {
	void client.invalidateQueries({ queryKey: qk.area(ws, "time") });
	void client.invalidateQueries({ queryKey: qk.area(ws, "analytics") });
}

/**
 * Arranca el temporizador. Con `replaceRunning`, si la API responde 409 porque
 * hay otro en marcha (en este u otro workspace), lo detiene y vuelve a
 * intentarlo una vez. Sin él, el 409 llega al llamador para que ofrezca
 * detenerlo (ver `runningElsewhere`).
 */
export function useStartTimer(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async ({
			input,
			replaceRunning = false,
		}: {
			input: StartTimerInput;
			replaceRunning?: boolean;
		}) => {
			const start = () =>
				unwrap(
					api.POST("/workspaces/{workspace_id}/time/timer/start", {
						params: { path: { workspace_id: ws } },
						body: input,
					}),
				);
			try {
				return await start();
			} catch (error) {
				const elsewhere = runningElsewhere(error);
				if (!replaceRunning || !elsewhere) throw error;
				await stopIn(elsewhere.workspaceId ?? ws).catch(
					(stopError: unknown) => {
						// Si ya no había nada que parar (404), basta con reintentar.
						if (!(stopError instanceof ApiError && stopError.status === 404))
							throw stopError;
					},
				);
				if (elsewhere.workspaceId && elsewhere.workspaceId !== ws) {
					invalidateTime(client, elsewhere.workspaceId);
				}
				return await start();
			}
		},
		onSuccess: (entry) => {
			client.setQueryData<TimerState>(qk.timer(ws), { running: entry });
			invalidateTime(client, ws);
		},
	});
}

export function useStopTimer(ws: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () => stopIn(ws),
		onSuccess: () => {
			client.setQueryData<TimerState>(qk.timer(ws), { running: null });
			invalidateTime(client, ws);
		},
		onError: (error) => {
			// 404: ya no había temporizador (se paró en otra pestaña). Se sincroniza.
			if (isApiError(error) && error.status === 404) {
				client.setQueryData<TimerState>(qk.timer(ws), { running: null });
			}
		},
	});
}

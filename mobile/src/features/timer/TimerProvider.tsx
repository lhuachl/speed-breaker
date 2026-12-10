/**
 * El temporizador (uno por usuario). La fuente de verdad es `GET /time/timer`;
 * iniciar con otro en marcha (409) ofrece detenerlo, nunca lo hace sin
 * preguntar.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";
import { type Schema, unwrap } from "@/api/client";
import { describeError, isApiError } from "@/api/errors";
import { useAuth } from "@/state/auth";
import { qk } from "@/state/query";
import { useWorkspace } from "@/state/workspace";
import { Button } from "@/ui/controls";
import { Dialog, useSnackbar } from "@/ui/overlays";
import { Txt } from "@/ui/Txt";

export type TimeEntry = Schema<"TimeEntryView">;
type StartInput = Schema<"StartTimer">;

interface Timer {
	entry: TimeEntry | null;
	/** Cuándo respondió la API: base para el reloj. */
	fetchedAt: number;
	isLoading: boolean;
	error: unknown;
	isBusy: boolean;
	/** Sube cada vez que arranca uno aquí: dispara el barrido de tinta. */
	printKey: number;
	start(input: StartInput): void;
	stop(): void;
	retry(): void;
}

export const TimerContext = createContext<Timer | null>(null);

export function useTimer(): Timer {
	const value = useContext(TimerContext);
	if (!value) throw new Error("useTimer fuera de TimerProvider");
	return value;
}

/**
 * Segundos de la entrada en marcha a partir de `started_at`, corregido con el
 * reloj del servidor (`duration_seconds` al responder). Usa la hora real, así
 * que el tiempo en segundo plano cuenta.
 */
export function elapsedSeconds(
	entry: TimeEntry | null,
	fetchedAt: number,
	now: number,
): number {
	if (!entry) return 0;
	if (!entry.running) return entry.duration_seconds;
	return (
		entry.duration_seconds + Math.max(0, Math.floor((now - fetchedAt) / 1000))
	);
}

export function useElapsedSeconds(): number {
	const { entry, fetchedAt } = useTimer();
	const [now, setNow] = useState(() => Date.now());
	const running = Boolean(entry?.running);
	useEffect(() => {
		if (!running) return;
		setNow(Date.now());
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, [running]);
	return elapsedSeconds(entry, fetchedAt, now);
}

export function TimerProvider({ children }: { children: ReactNode }) {
	const { api } = useAuth();
	const { ws, workspaces } = useWorkspace();
	const client = useQueryClient();
	const snack = useSnackbar();
	const [printKey, setPrintKey] = useState(0);
	const [conflict, setConflict] = useState<{
		input: StartInput;
		workspaceId: string;
	} | null>(null);

	const query = useQuery({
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

	const invalidate = (id: string) => {
		void client.invalidateQueries({ queryKey: qk.area(id, "time") });
		void client.invalidateQueries({ queryKey: qk.area(id, "analytics") });
	};

	const stopIn = (id: string) =>
		unwrap(
			api.POST("/workspaces/{workspace_id}/time/timer/stop", {
				params: { path: { workspace_id: id } },
			}),
		);

	const startMutation = useMutation({
		mutationFn: async ({
			input,
			replaceIn,
		}: {
			input: StartInput;
			replaceIn?: string;
		}) => {
			if (replaceIn) {
				await stopIn(replaceIn).catch((error: unknown) => {
					// 404: ya no había nada que parar.
					if (!(isApiError(error) && error.status === 404)) throw error;
				});
				invalidate(replaceIn);
			}
			return unwrap(
				api.POST("/workspaces/{workspace_id}/time/timer/start", {
					params: { path: { workspace_id: ws } },
					body: input,
				}),
			);
		},
		onSuccess: (entry) => {
			setConflict(null);
			client.setQueryData(qk.timer(ws), { running: entry });
			setPrintKey((n) => n + 1);
			invalidate(ws);
		},
		onError: (error, { input }) => {
			if (isApiError(error) && error.status === 409) {
				const other = error.details.workspace_id;
				setConflict({
					input,
					workspaceId: typeof other === "string" ? other : ws,
				});
				return;
			}
			setConflict(null);
			snack(describeError(error, "time.start").title);
		},
	});

	const stopMutation = useMutation({
		mutationFn: () => stopIn(ws),
		onSuccess: () => {
			client.setQueryData(qk.timer(ws), { running: null });
			invalidate(ws);
		},
		onError: (error) => {
			if (isApiError(error) && error.status === 404) {
				client.setQueryData(qk.timer(ws), { running: null });
				invalidate(ws);
			}
			snack(describeError(error, "time.stop").title);
		},
	});

	const isBusy = startMutation.isPending || stopMutation.isPending;
	const otherName =
		conflict && conflict.workspaceId !== ws
			? workspaces.find((w) => w.id === conflict.workspaceId)?.name
			: undefined;

	return (
		<TimerContext.Provider
			value={{
				entry: query.data?.running ?? null,
				fetchedAt: query.dataUpdatedAt,
				isLoading: query.isLoading,
				error: query.error,
				isBusy,
				printKey,
				start: (input) => {
					if (!isBusy) startMutation.mutate({ input });
				},
				stop: () => {
					if (!isBusy) stopMutation.mutate();
				},
				retry: () => void query.refetch(),
			}}
		>
			{children}
			<Dialog
				open={conflict !== null}
				onClose={() => setConflict(null)}
				title="Ya hay un temporizador en marcha"
			>
				<Txt>
					{otherName
						? `Está corriendo en «${otherName}». `
						: "Solo puede haber uno a la vez. "}
					Si lo detienes, su tiempo queda guardado hasta ahora y empieza el
					nuevo.
				</Txt>
				<Button
					label="Detenerlo y empezar este"
					busy={startMutation.isPending}
					onPress={() => {
						if (conflict) {
							startMutation.mutate({
								input: conflict.input,
								replaceIn: conflict.workspaceId,
							});
						}
					}}
				/>
				<Button
					label="Dejarlo como está"
					variant="ghost"
					onPress={() => setConflict(null)}
				/>
			</Dialog>
		</TimerContext.Provider>
	);
}

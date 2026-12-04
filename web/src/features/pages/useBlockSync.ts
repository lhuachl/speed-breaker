import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError, isApiError } from "@/lib/api/client";
import { fetchBlocks, patchBlocks } from "./hooks";
import { pageKeys } from "./keys";
import {
	type BlockTree,
	type BlockType,
	type Doc,
	diff,
	fromTree,
	MAX_BATCH,
	remoteChanges,
	type ServerState,
	textOf,
	unsavedTexts,
} from "./model";

/** Estado del guardado que ve el usuario. */
export type SaveState = "saved" | "pending" | "saving" | "offline" | "conflict";

export interface ConflictInfo {
	/** Texto local que no llegó a guardarse, por bloque. */
	texts: { id: string; type: BlockType; text: string }[];
	error: unknown;
}

export interface FocusTarget {
	id: string;
	caret: number | "start" | "end";
}

interface HistoryEntry {
	doc: Doc;
	focus: FocusTarget | null;
}

export const AUTOSAVE_MS = 600;
const HISTORY_MAX = 200;
const COALESCE_MS = 1200;
const RETRY_STEPS = [2_000, 5_000, 10_000, 20_000, 30_000];

/**
 * Estado del editor y guardado automático por lotes.
 *
 * - `doc` es lo que hay en pantalla; `server` lo último confirmado por la API
 *   con la versión de cada bloque. Cada cambio programa un guardado a los
 *   ~600 ms; el lote es `diff(server, doc)` (hasta 200 operaciones; si hay más,
 *   se encadenan). Mientras un lote viaja, lo que se escriba espera al siguiente.
 * - 409 (alguien cambió la página) o 422: se recargan los bloques, se muestra
 *   la versión guardada y el texto propio sin guardar queda en un aviso para
 *   recuperarlo. Nunca se descarta en silencio.
 * - Sin red o 5xx: se reintenta con espera creciente y al volver la conexión.
 * - Deshacer/rehacer en la sesión: cada edición guarda el documento anterior
 *   (las pulsaciones seguidas en un mismo bloque se agrupan).
 */
export function useBlockSync({
	ws,
	pageId,
	initial,
	enabled,
	onConflict,
}: {
	ws: string;
	pageId: string;
	initial: BlockTree;
	enabled: boolean;
	onConflict?: () => void;
}) {
	const client = useQueryClient();
	const serverRef = useRef<ServerState>(fromTree(initial));
	const [doc, setDocState] = useState<Doc>(() => serverRef.current.doc);
	const docRef = useRef(doc);
	const [status, setStatus] = useState<SaveState>("saved");
	const [conflict, setConflict] = useState<ConflictInfo | null>(null);

	const timer = useRef<number | undefined>(undefined);
	const inFlight = useRef(false);
	const again = useRef(false);
	const attempt = useRef(0);
	const mounted = useRef(true);

	const undoStack = useRef<HistoryEntry[]>([]);
	const redoStack = useRef<HistoryEntry[]>([]);
	const lastCoalesce = useRef<{ key: string; at: number } | null>(null);
	const [, setHistoryTick] = useState(0);

	const writeCache = useCallback(
		(tree: BlockTree) => client.setQueryData(pageKeys.blocks(ws, pageId), tree),
		[client, ws, pageId],
	);

	/** Sustituye el documento local por lo guardado (se vacía el historial). */
	const adopt = useCallback((state: ServerState) => {
		serverRef.current = state;
		docRef.current = state.doc;
		undoStack.current = [];
		redoStack.current = [];
		lastCoalesce.current = null;
		if (mounted.current) setDocState(state.doc);
	}, []);

	/** Abre (o amplía) el aviso de conflicto con el texto propio sin guardar. */
	const raise = useCallback(
		(error: unknown, texts: ConflictInfo["texts"]) => {
			setConflict((previous) => ({
				error,
				// Si ya había un aviso abierto, se suma: nada se pierde.
				texts: [
					...(previous?.texts ?? []),
					...texts.filter(
						(t) => !previous?.texts.some((p) => p.text === t.text),
					),
				],
			}));
			setStatus("conflict");
			onConflict?.();
		},
		[onConflict],
	);

	const flush = useCallback(async (): Promise<void> => {
		window.clearTimeout(timer.current);
		timer.current = undefined;
		if (!enabled) return;
		if (inFlight.current) {
			again.current = true;
			return;
		}
		const ops = diff(serverRef.current, docRef.current);
		if (ops.length === 0) {
			if (mounted.current) setStatus((s) => (s === "conflict" ? s : "saved"));
			return;
		}
		inFlight.current = true;
		if (mounted.current) setStatus("saving");
		const before = serverRef.current;
		try {
			const sent = ops.slice(0, MAX_BATCH);
			const tree = await patchBlocks(ws, pageId, sent);
			const after = fromTree(tree);
			writeCache(tree);
			attempt.current = 0;
			inFlight.current = false;
			if (remoteChanges(before, after, sent)) {
				// Otra pestaña cambió bloques que este lote no tocó: adoptar la
				// versión guardada y apartar lo que aún no llegó a guardarse.
				const pending = unsavedTexts(after.doc, docRef.current).filter((t) => {
					const known = before.doc.blocks[t.id];
					return !known || textOf(known) !== t.text;
				});
				adopt(after);
				if (!mounted.current) return;
				if (pending.length > 0) {
					raise(
						new ApiError(409, "CONFLICT", "remote change", {}, null),
						pending,
					);
				} else {
					toast.info(
						"La página se actualizó con cambios hechos en otra parte.",
					);
					setStatus("saved");
				}
				return;
			}
			serverRef.current = after;
			const rest = diff(serverRef.current, docRef.current);
			if (rest.length > 0 || again.current) {
				again.current = false;
				if (rest.length > 0) {
					if (mounted.current) setStatus("pending");
					timer.current = window.setTimeout(() => void flush(), 0);
					return;
				}
			}
			if (mounted.current) setStatus("saved");
		} catch (error) {
			inFlight.current = false;
			again.current = false;
			const status = isApiError(error) ? error.status : 0;
			if (status === 0 || status >= 500 || status === 408 || status === 429) {
				if (!mounted.current) return;
				setStatus("offline");
				const delay =
					RETRY_STEPS[Math.min(attempt.current, RETRY_STEPS.length - 1)] ??
					30_000;
				attempt.current += 1;
				timer.current = window.setTimeout(() => void flush(), delay);
				return;
			}
			// 409, 422, 404 de bloque…: recargar sin perder el texto propio.
			const texts = unsavedTexts(before.doc, docRef.current);
			try {
				const fresh = await fetchBlocks(ws, pageId);
				writeCache(fresh);
				adopt(fromTree(fresh));
				if (!mounted.current) return;
				raise(error, texts);
			} catch {
				if (!mounted.current) return;
				setStatus("offline");
				timer.current = window.setTimeout(() => void flush(), 5_000);
			}
		}
	}, [enabled, ws, pageId, writeCache, adopt, raise]);

	const schedule = useCallback(() => {
		window.clearTimeout(timer.current);
		setStatus((s) => (s === "offline" || s === "saving" ? s : "pending"));
		timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
	}, [flush]);

	/**
	 * Aplica una edición. `coalesce` agrupa ediciones seguidas con la misma
	 * clave (escribir en un bloque) en un solo paso de deshacer.
	 */
	const commit = useCallback(
		(
			next: Doc | ((current: Doc) => Doc),
			options: { coalesce?: string; focus?: FocusTarget | null } = {},
		) => {
			if (!enabled) return;
			const current = docRef.current;
			const value = typeof next === "function" ? next(current) : next;
			if (value === current) return;
			const now = Date.now();
			const last = lastCoalesce.current;
			const merge =
				options.coalesce !== undefined &&
				last?.key === options.coalesce &&
				now - last.at < COALESCE_MS;
			if (!merge) {
				undoStack.current.push({ doc: current, focus: options.focus ?? null });
				if (undoStack.current.length > HISTORY_MAX) undoStack.current.shift();
			}
			lastCoalesce.current = options.coalesce
				? { key: options.coalesce, at: now }
				: null;
			redoStack.current = [];
			docRef.current = value;
			setDocState(value);
			setHistoryTick((t) => t + 1);
			schedule();
		},
		[enabled, schedule],
	);

	const travel = useCallback(
		(from: typeof undoStack, to: typeof undoStack): FocusTarget | null => {
			const entry = from.current.pop();
			if (!entry) return null;
			to.current.push({ doc: docRef.current, focus: entry.focus });
			lastCoalesce.current = null;
			docRef.current = entry.doc;
			setDocState(entry.doc);
			setHistoryTick((t) => t + 1);
			schedule();
			return entry.focus;
		},
		[schedule],
	);

	const undo = useCallback(() => travel(undoStack, redoStack), [travel]);
	const redo = useCallback(() => travel(redoStack, undoStack), [travel]);

	// Reintento inmediato al volver la conexión.
	useEffect(() => {
		const online = () => {
			if (diff(serverRef.current, docRef.current).length > 0) void flush();
		};
		window.addEventListener("online", online);
		return () => window.removeEventListener("online", online);
	}, [flush]);

	// Aviso al cerrar la pestaña con cambios sin guardar.
	useEffect(() => {
		const beforeUnload = (event: BeforeUnloadEvent) => {
			if (diff(serverRef.current, docRef.current).length === 0) return;
			event.preventDefault();
		};
		window.addEventListener("beforeunload", beforeUnload);
		return () => window.removeEventListener("beforeunload", beforeUnload);
	}, []);

	// Al salir de la página (navegación del ClientRouter), se envía lo pendiente.
	const flushRef = useRef(flush);
	flushRef.current = flush;
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			window.clearTimeout(timer.current);
			if (diff(serverRef.current, docRef.current).length > 0)
				void flushRef.current();
		};
	}, []);

	return {
		doc,
		/** Documento actual sin esperar al render (para manejadores de teclado). */
		current: () => docRef.current,
		status,
		conflict,
		dismissConflict: () => {
			setConflict(null);
			setStatus((s) => (s === "conflict" ? "saved" : s));
		},
		commit,
		undo,
		redo,
		canUndo: undoStack.current.length > 0,
		canRedo: redoStack.current.length > 0,
		flush,
	};
}

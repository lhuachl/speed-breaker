import { cn } from "@/lib/utils";
import type { SaveState } from "./useBlockSync";

const LABELS: Record<SaveState, string> = {
	saved: "Guardado",
	pending: "Guardando…",
	saving: "Guardando…",
	offline: "Sin conexión: reintentando",
	conflict: "Conflicto",
};

/** El peor de varios estados (bloques y título). */
export function worstState(...states: SaveState[]): SaveState {
	const order: SaveState[] = [
		"conflict",
		"offline",
		"saving",
		"pending",
		"saved",
	];
	return order.find((s) => states.includes(s)) ?? "saved";
}

/**
 * Estado del guardado como marca en celda fija: lleno verde guardado, media
 * tinta amarilla guardando, naranja sin conexión, fucsia conflicto.
 */
export function SaveIndicator({ state }: { state: SaveState }) {
	return (
		<output
			aria-live="polite"
			data-save-state={state}
			className="inline-flex items-center gap-2 text-[12px] font-bold tracking-[0.06em] text-paper-3 uppercase"
		>
			<span
				aria-hidden="true"
				className={cn(
					"relative inline-block size-3 shrink-0 border-2",
					state === "saved" && "border-ink-verde bg-ink-verde",
					(state === "saving" || state === "pending") && "border-ink-amarillo",
					state === "offline" && "border-ink-naranja",
					state === "conflict" && "border-ink-fucsia bg-ink-fucsia",
				)}
			>
				{state === "saving" || state === "pending" ? (
					<span className="absolute inset-y-0 left-0 w-1/2 bg-ink-amarillo" />
				) : null}
			</span>
			<span
				className={cn(
					state === "offline" && "text-ink-naranja",
					state === "conflict" && "text-ink-fucsia",
				)}
			>
				{LABELS[state]}
			</span>
		</output>
	);
}

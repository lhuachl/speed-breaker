import { cn } from "@/lib/utils";

/**
 * Estado como marca en celda fija (contrato de dirección): hueco pendiente,
 * media tinta en curso, lleno verde hecho, tachado fucsia cancelado/revertido.
 */
export type MarkState = "pending" | "in_progress" | "done" | "struck";

const LABELS: Record<MarkState, string> = {
	pending: "Pendiente",
	in_progress: "En curso",
	done: "Hecha",
	struck: "Cancelada",
};

/** Estado de una tarea de la API → marca. */
export function markForTask(status: string): MarkState {
	switch (status) {
		case "done":
			return "done";
		case "in_progress":
			return "in_progress";
		case "cancelled":
			return "struck";
		default:
			return "pending";
	}
}

function MarkShape({ state }: { state: MarkState }) {
	return (
		<span
			aria-hidden="true"
			data-mark={state}
			className={cn(
				"relative inline-block size-3.5 shrink-0 border-2 align-[-2px]",
				state === "pending" && "border-paper",
				state === "in_progress" && "border-ink-amarillo",
				state === "done" && "border-ink-verde bg-ink-verde",
				state === "struck" && "border-paper-4",
			)}
		>
			{state === "in_progress" ? (
				<span className="absolute inset-y-0 left-0 w-1/2 bg-ink-amarillo" />
			) : null}
			{state === "struck" ? (
				<span className="absolute top-1/2 -left-[3px] h-[2px] w-[calc(100%+6px)] -translate-y-1/2 -rotate-45 bg-ink-fucsia" />
			) : null}
		</span>
	);
}

interface StateMarkProps {
	state: MarkState;
	/** Texto accesible; por defecto, el nombre del estado. */
	label?: string;
	className?: string;
}

/** Marca de solo lectura. */
export function StateMark({ state, label, className }: StateMarkProps) {
	return (
		<span
			className={cn("inline-flex", className)}
			role="img"
			aria-label={label ?? LABELS[state]}
		>
			<MarkShape state={state} />
		</span>
	);
}

interface StateMarkToggleProps {
	state: MarkState;
	/** Qué se marca, para el lector de pantalla: «Marcar "Maquetar checkout" como hecha». */
	subject: string;
	onToggle: (done: boolean) => void;
	disabled?: boolean;
	className?: string;
}

/**
 * Marca interactiva: un checkbox nativo (teclado y lector de pantalla gratis)
 * pintado como la marca. La celda mide 32 px para que el objetivo táctil sea
 * cómodo aunque la marca sea de 14.
 */
export function StateMarkToggle({
	state,
	subject,
	onToggle,
	className,
	disabled,
}: StateMarkToggleProps) {
	const done = state === "done";
	return (
		<label
			className={cn(
				"-m-2 inline-flex size-8 cursor-pointer items-center justify-center hover:[&>span]:border-ink-verde has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ink-amarillo has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-50",
				className,
			)}
		>
			<input
				type="checkbox"
				className="sr-only"
				checked={done}
				disabled={disabled}
				onChange={(event) => onToggle(event.target.checked)}
				aria-label={
					done
						? `Marcar «${subject}» como pendiente`
						: `Marcar «${subject}» como hecha`
				}
			/>
			<MarkShape state={state} />
		</label>
	);
}

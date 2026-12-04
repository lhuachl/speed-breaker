import type { DescribedError } from "@/lib/errors";
import { RequestId } from "./ErrorNotice";

/**
 * Mensaje general de un formulario tras un error de la API. Los errores por
 * campo se pintan junto a cada campo (`FieldMessage`), no aquí.
 */
export function FormError({
	error,
	id,
}: {
	error: DescribedError | null;
	id?: string;
}) {
	if (!error) return null;
	return (
		<div id={id} role="alert" className="flex flex-col gap-2 text-sm">
			<p className="font-semibold text-ink-fucsia">{error.title}</p>
			{error.isServerError && error.requestId ? (
				<RequestId value={error.requestId} />
			) : null}
		</div>
	);
}

/** Mensaje bajo un campo: error (fucsia) o ayuda (papel atenuado). */
export function FieldMessage({
	id,
	error,
	hint,
}: {
	id: string;
	error?: string | undefined;
	hint?: string | undefined;
}) {
	if (error) {
		return (
			<p id={id} className="text-xs font-semibold text-ink-fucsia">
				{error}
			</p>
		);
	}
	if (hint) {
		return (
			<p id={id} className="text-xs text-paper-4">
				{hint}
			</p>
		);
	}
	return null;
}

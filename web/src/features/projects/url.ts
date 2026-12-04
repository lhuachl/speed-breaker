import { useCallback, useState } from "react";

function read(name: string): string | null {
	if (typeof window === "undefined") return null;
	return new URLSearchParams(window.location.search).get(name);
}

/**
 * Un parámetro de la URL como estado: la pestaña, el filtro o el diálogo que
 * pide la paleta ⌘K (`?nuevo=proyecto`). Cambiarlo usa `replaceState`, así
 * recargar o compartir el enlace conserva la vista sin llenar el historial.
 */
export function useSearchParam(
	name: string,
): [string | null, (value: string | null) => void] {
	const [value, setValue] = useState(() => read(name));
	const update = useCallback(
		(next: string | null) => {
			setValue(next);
			const url = new URL(window.location.href);
			if (next === null || next === "") url.searchParams.delete(name);
			else url.searchParams.set(name, next);
			window.history.replaceState(window.history.state, "", url);
		},
		[name],
	);
	return [value, update];
}

import { useCallback, useEffect, useState } from "react";

/** Parámetros de la URL actual como objeto (vacío en el servidor). */
function readParams(): Record<string, string> {
	if (typeof window === "undefined") return {};
	return Object.fromEntries(new URLSearchParams(window.location.search));
}

/**
 * Estado que vive en la URL (filtros, transacción abierta): se puede
 * compartir y sobrevive a recargar. Cambia con `replaceState`, sin navegar.
 */
export function useSearchState() {
	const [params, setParams] = useState<Record<string, string>>(readParams);

	useEffect(() => {
		const sync = () => setParams(readParams());
		document.addEventListener("astro:page-load", sync);
		window.addEventListener("popstate", sync);
		return () => {
			document.removeEventListener("astro:page-load", sync);
			window.removeEventListener("popstate", sync);
		};
	}, []);

	const update = useCallback(
		(changes: Record<string, string | null | undefined>) => {
			setParams((current) => {
				const next = { ...current };
				for (const [key, value] of Object.entries(changes)) {
					if (value) next[key] = value;
					else delete next[key];
				}
				const search = new URLSearchParams(next).toString();
				const url = `${window.location.pathname}${search ? `?${search}` : ""}`;
				window.history.replaceState(window.history.state, "", url);
				return next;
			});
		},
		[],
	);

	return [params, update] as const;
}

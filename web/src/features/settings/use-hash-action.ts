import { useEffect, useRef } from "react";

/**
 * Ejecuta `run` si la URL llega con `#<name>` (los comandos de la paleta
 * enlazan así a «Invitar miembro», «Crear API key»…). Limpia el hash después
 * para que recargar no repita la acción. Escucha también `hashchange` y las
 * navegaciones del `ClientRouter` dentro de la misma página.
 */
export function useHashAction(name: string, run: () => void): void {
	const latest = useRef(run);
	latest.current = run;

	useEffect(() => {
		const check = () => {
			if (window.location.hash !== `#${name}`) return;
			const { pathname, search } = window.location;
			window.history.replaceState(
				window.history.state,
				"",
				`${pathname}${search}`,
			);
			// Tras pintar: el campo o el diálogo ya existen.
			window.requestAnimationFrame(() => latest.current());
		};
		check();
		window.addEventListener("hashchange", check);
		document.addEventListener("astro:page-load", check);
		return () => {
			window.removeEventListener("hashchange", check);
			document.removeEventListener("astro:page-load", check);
		};
	}, [name]);
}

import { useEffect, useState } from "react";

/**
 * Navegación del lado del cliente. Con el `ClientRouter` de Astro los enlaces
 * `<a href>` ya navegan sin recargar; para navegar desde código se usa `go`.
 */
export async function go(href: string): Promise<void> {
	try {
		const { navigate } = await import("astro:transitions/client");
		await navigate(href);
	} catch {
		window.location.assign(href);
	}
}

/**
 * Ruta actual, que se actualiza tras cada navegación del `ClientRouter`. Las
 * islas persistentes (riel y barra superior) no se vuelven a montar al
 * navegar, así que leen la sección activa de aquí y no de sus props.
 */
export function usePathname(initial: string): string {
	const [pathname, setPathname] = useState(initial);
	useEffect(() => {
		const update = () => setPathname(window.location.pathname);
		update();
		document.addEventListener("astro:page-load", update);
		return () => document.removeEventListener("astro:page-load", update);
	}, []);
	return pathname;
}

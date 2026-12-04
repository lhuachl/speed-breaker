import { useEffect, useState } from "react";

/**
 * `false` durante el render del servidor y la hidratación, `true` después.
 * Lo que depende del reloj, de `localStorage` o de la zona del navegador se
 * pinta solo cuando vale `true`, para no romper la hidratación.
 */
export function useMounted(): boolean {
	const [mounted, setMounted] = useState(false);
	useEffect(() => setMounted(true), []);
	return mounted;
}

/** Instante actual que se actualiza cada `intervalMs` (por defecto, cada 30 s). */
export function useNow(intervalMs = 30_000): Date {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const id = window.setInterval(() => setNow(new Date()), intervalMs);
		return () => window.clearInterval(id);
	}, [intervalMs]);
	return now;
}

/** Dirección del servidor: valor por defecto y reglas de lo que se acepta. */

export const DEFAULT_SERVER =
	process.env.EXPO_PUBLIC_API_URL || "https://147-224-231-141.sslip.io";

/** Hosts de la propia máquina o de la red local (solo valen sin TLS en desarrollo). */
export function isLocalHost(host: string): boolean {
	if (host === "localhost" || host.endsWith(".local")) return true;
	const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (!match) return false;
	const [a, b, c, d] = match.slice(1).map(Number) as [
		number,
		number,
		number,
		number,
	];
	if ([a, b, c, d].some((part) => part > 255)) return false;
	return (
		a === 127 ||
		a === 10 ||
		(a === 192 && b === 168) ||
		(a === 172 && b >= 16 && b <= 31)
	);
}

export type ServerUrl =
	| { ok: true; url: string }
	| { ok: false; message: string };

/**
 * `"api.ejemplo.com/"` → `"https://api.ejemplo.com"`. HTTP solo en builds de
 * desarrollo y contra la propia red (localhost, 10.0.2.2 o la LAN).
 */
export function normalizeServerUrl(raw: string, dev: boolean): ServerUrl {
	const text = raw.trim();
	const invalid = {
		ok: false,
		message: "Escribe una dirección como https://api.ejemplo.com.",
	} as const;
	if (!text || /\s/.test(text)) return invalid;
	const match = /^(?:(https?):\/\/)?([^/?#@:]+)(:\d{1,5})?(\/[^?#]*)?$/i.exec(
		text,
	);
	if (!match) return invalid;
	const scheme = (match[1] ?? "https").toLowerCase();
	const host = (match[2] ?? "").toLowerCase();
	const port = match[3] ?? "";
	const path = (match[4] ?? "").replace(/\/+$/, "").replace(/\/api\/v1$/, "");
	if (scheme === "http" && !(dev && isLocalHost(host))) {
		return {
			ok: false,
			message: dev
				? "Sin HTTPS solo vale un servidor de tu red local."
				: "El servidor debe usar HTTPS.",
		};
	}
	return { ok: true, url: `${scheme}://${host}${port}${path}` };
}

/**
 * Configuración del BFF, leída en tiempo de ejecución (no en el build): la
 * misma imagen sirve para cualquier entorno.
 *
 * Solo se importa desde código de servidor (middleware y rutas `/bff`).
 */
export interface ServerConfig {
	/** Origen de la API Rust, sin barra final. */
	apiUrl: string;
	/**
	 * `true` detrás de un proxy de confianza (Caddy): el BFF reenvía a la API la
	 * IP real del cliente en `X-Forwarded-For` para que su rate limiting por IP
	 * no trate a todos los usuarios como uno solo.
	 */
	trustForwardedFor: boolean;
	/** Vida de la cookie del refresh token; igual que `REFRESH_TOKEN_TTL_SECONDS` de la API. */
	refreshCookieMaxAge: number;
}

export function serverConfig(): ServerConfig {
	const apiUrl = (process.env.API_URL ?? "http://localhost:8080").replace(
		/\/+$/,
		"",
	);
	const maxAge = Number(process.env.REFRESH_TOKEN_TTL_SECONDS ?? 1_209_600);
	return {
		apiUrl,
		trustForwardedFor: process.env.TRUST_FORWARDED_FOR === "true",
		refreshCookieMaxAge:
			Number.isFinite(maxAge) && maxAge > 0 ? maxAge : 1_209_600,
	};
}

import type { AstroCookies } from "astro";
import { serverConfig } from "./config";

/**
 * Cookies de sesión del BFF (ADR 0014). El navegador nunca ve los tokens: son
 * httpOnly, SameSite=Strict, Path=/ y Secure salvo en http://localhost.
 */
export const ACCESS_COOKIE = "sb_at";
export const REFRESH_COOKIE = "sb_rt";

export interface TokenPair {
	access_token: string;
	refresh_token: string;
	expires_in: number;
}

export interface SessionTokens {
	access: string | undefined;
	refresh: string | undefined;
}

/** `true` solo para http://localhost y 127.0.0.1: desarrollo y pruebas locales. */
export function isLocalHttp(url: URL): boolean {
	return (
		url.protocol === "http:" &&
		(url.hostname === "localhost" ||
			url.hostname === "127.0.0.1" ||
			url.hostname === "[::1]")
	);
}

export function readSession(cookies: AstroCookies): SessionTokens {
	return {
		access: cookies.get(ACCESS_COOKIE)?.value || undefined,
		refresh: cookies.get(REFRESH_COOKIE)?.value || undefined,
	};
}

export function storeSession(
	cookies: AstroCookies,
	url: URL,
	tokens: TokenPair,
): void {
	const base = {
		httpOnly: true,
		secure: !isLocalHttp(url),
		sameSite: "strict" as const,
		path: "/",
	};
	// El access token caduca un poco antes que en la API para refrescar antes
	// de recibir un 401 en mitad de una petición.
	const accessMaxAge = Math.max(30, Math.floor(tokens.expires_in) - 15);
	cookies.set(ACCESS_COOKIE, tokens.access_token, {
		...base,
		maxAge: accessMaxAge,
	});
	cookies.set(REFRESH_COOKIE, tokens.refresh_token, {
		...base,
		maxAge: serverConfig().refreshCookieMaxAge,
	});
}

export function clearSession(cookies: AstroCookies): void {
	cookies.delete(ACCESS_COOKIE, { path: "/" });
	cookies.delete(REFRESH_COOKIE, { path: "/" });
}

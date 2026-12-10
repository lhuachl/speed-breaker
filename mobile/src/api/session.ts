/**
 * La sesión del móvil: tokens `Bearer` contra la API, sin BFF (ADR 0017).
 *
 * El refresh token rota en cada uso y **reutilizar uno viejo revoca toda la
 * familia** (ADR 0006). Por eso solo hay un refresco en vuelo a la vez: las
 * peticiones que reciben 401 al mismo tiempo esperan al mismo, y una que
 * llega tarde con un access token ya sustituido reintenta sin refrescar.
 *
 * Los tokens solo viven aquí y en el almacén cifrado. Nunca se registran.
 */
import { ApiError, toApiError } from "./errors";
import { type FetchFn, fetchWithTimeout, globalFetch, readJson } from "./http";

export interface Session {
	/** Origen de la API con el que se abrió la sesión. */
	server: string;
	accessToken: string;
	refreshToken: string;
}

export interface TokenPair {
	access_token: string;
	refresh_token: string;
}

/** Almacén cifrado (en la app, `expo-secure-store`). */
export interface SecureStorage {
	getItem(key: string): Promise<string | null>;
	setItem(key: string, value: string): Promise<void>;
	deleteItem(key: string): Promise<void>;
}

export const SESSION_KEY = "sb.session";

type Listener = (session: Session | null) => void;

export class SessionManager {
	private session: Session | null = null;
	private refreshing: Promise<string | null> | null = null;
	/** Cambia al entrar o salir: un refresco de otra sesión se descarta. */
	private epoch = 0;
	private writes: Promise<void> = Promise.resolve();
	private readonly listeners = new Set<Listener>();

	constructor(
		private readonly storage: SecureStorage,
		private readonly fetchFn: FetchFn = globalFetch,
	) {}

	get current(): Session | null {
		return this.session;
	}

	subscribe(listener: Listener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async load(): Promise<Session | null> {
		try {
			const raw = await this.storage.getItem(SESSION_KEY);
			const value = raw ? (JSON.parse(raw) as Partial<Session>) : null;
			if (value?.server && value.accessToken && value.refreshToken) {
				this.session = value as Session;
			}
		} catch {
			// Almacén ilegible (p. ej. copia restaurada en otro teléfono): sin sesión.
			this.session = null;
		}
		return this.session;
	}

	/** Guarda la sesión recién abierta (entrar o registrarse). */
	async adopt(server: string, tokens: TokenPair): Promise<void> {
		this.epoch += 1;
		this.session = {
			server,
			accessToken: tokens.access_token,
			refreshToken: tokens.refresh_token,
		};
		await this.persist();
		this.emit();
	}

	/**
	 * Access token nuevo a partir de que `staleToken` recibió un 401.
	 * `null` si ya no hay sesión. Un fallo de red o del servidor lanza y la
	 * sesión se conserva.
	 */
	refresh(staleToken: string): Promise<string | null> {
		if (!this.session) return Promise.resolve(null);
		if (this.session.accessToken !== staleToken) {
			return Promise.resolve(this.session.accessToken);
		}
		this.refreshing ??= this.rotate().finally(() => {
			this.refreshing = null;
		});
		return this.refreshing;
	}

	private async rotate(): Promise<string | null> {
		const session = this.session;
		if (!session) return null;
		const epoch = this.epoch;
		let response: Response;
		try {
			response = await this.post(session.server, "refresh", {
				refresh_token: session.refreshToken,
			});
		} catch (cause) {
			throw new ApiError(0, "NETWORK_ERROR", String(cause));
		}
		const body = await readJson(response);
		// Otra sesión entretanto: la petición vieja no debe salir con su token.
		if (epoch !== this.epoch) return null;
		if (response.status === 401) {
			await this.clear();
			return null;
		}
		const pair = body as Partial<TokenPair> | null;
		if (!response.ok || !pair?.access_token || !pair.refresh_token) {
			throw toApiError(response, body);
		}
		this.session = {
			server: session.server,
			accessToken: pair.access_token,
			refreshToken: pair.refresh_token,
		};
		// Se guarda antes de usarlo: si la app muere, no queda el token ya gastado.
		await this.persist();
		return pair.access_token;
	}

	/** Revoca la sesión en el servidor y borra los tokens del teléfono. */
	async logout(): Promise<void> {
		// Con un refresco en vuelo, se espera para revocar el token más nuevo.
		while (this.refreshing) await this.refreshing.catch(() => null);
		const session = this.session;
		await this.clear();
		if (!session) return;
		try {
			await this.post(session.server, "logout", {
				refresh_token: session.refreshToken,
			});
		} catch {
			// Sin red: los tokens ya no están en el teléfono; la sesión caduca sola.
		}
	}

	/** `fetch` autenticado con un reintento tras refrescar. */
	authFetch = async (request: Request): Promise<Response> => {
		// El cuerpo se lee una vez como texto para poder reenviarlo.
		const body =
			request.method === "GET" || request.method === "HEAD"
				? undefined
				: (await request.text()) || undefined;
		const headers: Record<string, string> = {};
		request.headers.forEach((value, key) => {
			headers[key] = value;
		});
		const send = (token: string | undefined) =>
			fetchWithTimeout(this.fetchFn, request.url, {
				method: request.method,
				headers: token
					? { ...headers, authorization: `Bearer ${token}` }
					: headers,
				body,
			});

		const token = this.session?.accessToken;
		const response = await send(token);
		if (response.status !== 401 || !token) return response;
		const next = await this.refresh(token);
		return next ? send(next) : response;
	};

	private post(server: string, action: string, body: unknown) {
		return fetchWithTimeout(this.fetchFn, `${server}/api/v1/auth/${action}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
			},
			body: JSON.stringify(body),
		});
	}

	private async clear(): Promise<void> {
		this.epoch += 1;
		this.session = null;
		await this.persist();
		this.emit();
	}

	/** Las escrituras van en fila y siempre guardan el estado más reciente. */
	private persist(): Promise<void> {
		this.writes = this.writes.then(async () => {
			try {
				if (this.session) {
					await this.storage.setItem(SESSION_KEY, JSON.stringify(this.session));
				} else {
					await this.storage.deleteItem(SESSION_KEY);
				}
			} catch {
				// Sin almacén, la sesión dura lo que dure el proceso.
			}
		});
		return this.writes;
	}

	private emit(): void {
		for (const listener of this.listeners) listener(this.session);
	}
}

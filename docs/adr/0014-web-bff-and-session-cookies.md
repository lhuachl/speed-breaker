# ADR 0014: Interfaz web como BFF con cookies de sesión

Estado: aceptado

## Contexto
La fase 7 añade la primera interfaz: una app web en español (Astro con islas React y shadcn/ui, decidido por el usuario) que solo es cliente de la API REST `/api/v1`. La API emite un access token JWT de 15 minutos y un refresh token opaco que rota en cada uso y revoca la familia si se reutiliza (ADR 0006). Guardar esos tokens en `localStorage` los expone a cualquier XSS; pasarlos por el navegador obliga además a coordinar la rotación entre pestañas.

## Decisión
- **`web/` es un BFF.** Astro en modo servidor (`output: 'server'`, adaptador Node standalone) sirve las páginas y un proxy autenticado. El navegador nunca ve un token.
- **Sesión en cookies.** `/bff/auth/login`, `/bff/auth/verify-email` y `/bff/auth/logout` llaman a la API y guardan `sb_at` (access) y `sb_rt` (refresh) como cookies `HttpOnly`, `SameSite=Strict`, `Path=/` y `Secure` salvo en `http://localhost`. Responden solo `{ user }`; `/bff/auth/register` y `/bff/auth/resend-verification` reenvían la respuesta sin abrir sesión (ADR 0015). La cookie del access token caduca 15 s antes que el token; la del refresh dura `REFRESH_TOKEN_TTL_SECONDS`.
- **Proxy.** `/bff/v1/<ruta>` reenvía a `${API_URL}/api/v1/<ruta>` con `Authorization: Bearer`, la query, el cuerpo, `Content-Type` e `Idempotency-Key`, y devuelve estado, JSON, `X-Request-Id`, `Retry-After` y `Location`. Ante un 401 (o sin access token) refresca una vez, guarda el par rotado y reintenta; si el refresco falla, borra las cookies y responde 401 con el sobre común, y la UI lleva a `/entrar?next=…`. Las rutas `auth/*` no pasan por el proxy.
- **Refrescos concurrentes.** Varias peticiones con el mismo access caducado llegan con el mismo refresh token. El BFF agrupa los refrescos por hash del refresh token: solo uno llama a la API y los demás reciben el mismo par durante 20 s. Así la rotación nunca dispara la detección de reutilización. Funciona porque hay un solo proceso web (ADR 0007).
- **CSRF.** Además de `SameSite=Strict`, el middleware rechaza (403) toda petición a `/bff/*` que cambie estado si `Sec-Fetch-Site` no es `same-origin`, o, sin esa cabecera, si `Origin` no coincide con `Host`. Los formularios de sesión usan `fetch` con JSON y `method="post"`, así una contraseña nunca acaba en una URL.
- **IP del cliente.** Detrás de Caddy (`TRUST_FORWARDED_FOR=true`), el BFF reenvía a la API la IP del cliente en `X-Forwarded-For`, para que el rate limiting de registro y login siga siendo por cliente y no global.
- **Rutas en producción.** Caddy envía `/api/*`, `/docs*`, `/health` y `/ready` a la API (los clientes de la API y las API keys no cambian) y todo lo demás a la web. La imagen web se publica como `${DOCKERHUB_REPO}-web` con la misma versión.
- **Cliente tipado.** `speed-breaker openapi` imprime el contrato sin base de datos; `make openapi` lo guarda en `web/src/lib/api/openapi.json` y genera `schema.d.ts` con openapi-typescript. Una prueba de Rust y otra de Vitest fallan si se desfasan. Las llamadas usan openapi-fetch y TanStack Query.
- **Islas.** El riel y la barra superior son islas React `client:only` que persisten entre navegaciones (`ClientRouter` + `transition:persist`) y comparten un único `QueryClient` por pestaña con la isla de la pantalla. Son `client:only` porque, al compartir caché, una isla que hidrata tarde encontraría datos que el servidor no tenía (error de hidratación); el servidor pinta el marco y huecos de carga.

## Consecuencias
- Un XSS no puede leer los tokens; sí puede hacer peticiones en nombre del usuario mientras dure la página. La CSP completa queda pendiente (hoy: `frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`, `nosniff`).
- Cada petición de la UI da un salto más (navegador → web → API) dentro del mismo servidor. Es aceptable para el MVP.
- La agrupación de refrescos vive en memoria: con más de una réplica web haría falta afinidad de sesión o un almacén compartido.
- El enlace de los correos de invitación sigue siendo `${APP_BASE_URL}/invitations/accept?token=…`; la web lo redirige a `/invitacion`. `APP_BASE_URL` debe apuntar al origen de la web (en desarrollo, `http://localhost:4321`).
- Los mensajes de error se traducen en `web/src/lib/errors.ts` por código y campo (ADR 0013); cada área añade los suyos en `src/features/<área>/errors.ts`.

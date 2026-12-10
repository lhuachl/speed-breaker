# Speed-Breaker web

Interfaz web en español de Speed-Breaker: Astro 7 en modo servidor (BFF, [ADR 0014](../docs/adr/0014-web-bff-and-session-cookies.md)), islas React 19, Tailwind CSS 4, shadcn/ui, TanStack Query y un cliente tipado generado desde el contrato OpenAPI. La UI no calcula negocio: todo viene de la API `/api/v1`.

Dirección visual: «Afiche chicha» ([.impeccable/surfaces/web.md](../.impeccable/surfaces/web.md)). Superficie Operate: controles estándar; el mundo pone la tipografía, la paleta, la densidad y la interacción firma.

## Arranque

```bash
make up                      # PostgreSQL y Mailpit (raíz del repo)
cargo run                    # API en http://localhost:8080 (APP_BASE_URL=http://localhost:4321)
make web-dev                 # web en http://localhost:4321 (API_URL, por defecto http://localhost:8080)
```

| Variable                    | Por defecto             | Uso                                                        |
| --------------------------- | ----------------------- | ---------------------------------------------------------- |
| `API_URL`                   | `http://localhost:8080` | Origen de la API Rust (en Docker, `http://app:8080`)       |
| `HOST`, `PORT`              | `127.0.0.1`, `4321`     | Dónde escucha la web (`0.0.0.0` en la imagen)              |
| `TRUST_FORWARDED_FOR`       | `false`                 | `true` detrás de Caddy: reenvía la IP del cliente a la API |
| `REFRESH_TOKEN_TTL_SECONDS` | `1209600`               | Vida de la cookie del refresh token (igual que en la API)  |

`astro dev` se queda en segundo plano: `pnpm exec astro dev stop` lo para.

## Comandos

| Comando                                       | Qué hace                                                     |
| --------------------------------------------- | ------------------------------------------------------------ |
| `pnpm check`                                  | `astro check` (tipos, también en `.astro`) y Biome           |
| `pnpm format`                                 | Biome con `--write`                                          |
| `pnpm test`                                   | Vitest (unitarias y de componentes)                          |
| `pnpm build`                                  | Build de producción (`dist/server/entry.mjs`)                |
| `pnpm gen:api`                                | `schema.d.ts` desde `src/lib/api/openapi.json`               |
| `make openapi` (raíz)                         | Regenera `openapi.json` desde la API y luego `schema.d.ts`   |
| `make web-e2e` (raíz)                         | Playwright contra API + web + PostgreSQL + Mailpit en Docker |
| `E2E_BASE_URL=http://127.0.0.1:4321 pnpm e2e` | Playwright contra un stack ya en marcha                      |

Biome se ejecuta con su configuración por defecto (`biome.json` está protegido) y opciones en la línea de comandos, en `package.json`: Tailwind en CSS, sin formatear el JSON del contrato y sin las reglas de variables sin usar, que ya cubre TypeScript (`noUnusedLocals`) también en `.astro`.

## Estructura

```
src/
  pages/                      rutas (español). /w/[ws]/<sección> = workspace en la URL (ADR 0001)
    bff/auth/*.ts             login, registro, verificación, reenvío, logout: cookies httpOnly
    bff/v1/[...path].ts       proxy autenticado a /api/v1
  middleware.ts               sesión → redirecciones, CSRF, cabeceras de seguridad
  layouts/                    AppLayout (riel + barra superior), AuthLayout, BaseHead
  components/
    ui/                       shadcn/ui recoloreado (no inventar controles: reutilizarlos)
    shell/                    riel, barra superior, paleta ⌘K, Providers/island()
    timer/                    franja del temporizador y useStartTimerFlow (409)
    ink/                      ProjectInk, StateMark, StateMarkToggle
    states/                   ErrorNotice, FormError/FieldMessage, ScreenFallback, UnderConstruction, WorkspaceMissing
    forms/                    PasswordInput, TimeZoneField
  hooks/                      consultas compartidas: workspaces, proyectos, tareas, divisas, temporizador
  lib/
    api/                      openapi.json + schema.d.ts (generados), client.ts (api, unwrap, ApiError)
    server/                   solo servidor: config, cookies, llamadas a la API con refresco
    errors.ts                 catálogo de errores en español (aditivo por área)
    query.ts                  QueryClient compartido y claves (qk)
    routes.ts                 constructores de rutas y safeNext
    inks.ts, money.ts, time.ts, capacity.ts, search.ts, navigation.ts
  features/<área>/            una carpeta por área: hoy, auth, projects…
e2e/                          Playwright + compose.yml + run.sh
```

## Convenciones para las áreas

Cada área (proyectos y tiempo, páginas, finanzas, ajustes) trabaja en su carpeta y en sus rutas, sin tocar archivos compartidos:

- **Carpeta:** `src/features/<área>/` con sus componentes, `hooks.ts`, `errors.ts`, `commands.ts`, `keys.ts` y sus pruebas (`*.test.tsx`).
- **Rutas:** sustituye el marcador de su sección en `src/pages/w/[ws]/…` (todas existen ya y el riel las enlaza). Subrutas nuevas en la misma carpeta: `src/pages/w/[ws]/finanzas/cuentas.astro`.

### Añadir una ruta

```astro
---
// src/pages/w/[ws]/proyectos/index.astro
import ScreenFallback from "@/components/states/ScreenFallback.astro";
import ProjectsIsland from "@/features/projects/ProjectsScreen";
import AppLayout from "@/layouts/AppLayout.astro";

const { ws = "" } = Astro.params;
---

<AppLayout title="Proyectos" ws={ws}>
	<ProjectsIsland client:only="react" ws={ws}>
		<ScreenFallback slot="fallback" label="Cargando proyectos" />
	</ProjectsIsland>
</AppLayout>
```

```tsx
// src/features/projects/ProjectsScreen.tsx
import { island } from "@/components/shell/Providers";

function ProjectsScreen({ ws }: { ws: string }) {
	/* … */
}

export default island(ProjectsScreen); // QueryClient compartido + TooltipProvider
```

- Las islas con datos son `client:only="react"` (ver ADR 0014) y comparten la caché con el riel y la franja.
- El middleware ya exige sesión y un `ws` con forma de UUID; un workspace ajeno llega como 404 de la API: pinta `<WorkspaceMissing />`.
- Navega con `<a href={routes.x(ws)}>` (el `ClientRouter` lo hace sin recargar) o con `go(href)` desde código. Añade los constructores de rutas nuevas a `lib/routes.ts` si son compartidas; si no, en tu área.

### Datos

```ts
import { useQuery } from "@tanstack/react-query";
import { api, fetchAllPages, unwrap } from "@/lib/api/client";
import { qk } from "@/lib/query";

export const accountKeys = {
	list: (ws: string) => [...qk.area(ws, "finance"), "accounts"] as const,
};

export function useAccounts(ws: string) {
	return useQuery({
		queryKey: accountKeys.list(ws),
		queryFn: () =>
			fetchAllPages((cursor) =>
				unwrap(
					api.GET("/workspaces/{workspace_id}/finance/accounts", {
						params: {
							path: { workspace_id: ws },
							query: { limit: 100, ...(cursor ? { cursor } : {}) },
						},
					}),
				),
			),
	});
}
```

- Las rutas del cliente son las del README de la API sin `/api/v1` (`/workspaces/{workspace_id}/…`), con tipos generados. El navegador las pide a `/bff/v1/…`.
- `unwrap()` devuelve `data` o lanza `ApiError` (`status`, `code`, `details`, `fields`, `requestId`).
- Claves: todo lo de un workspace empieza por `qk.area(ws, "<área>")` (`["ws", ws, área, …]`), así se invalida por área. Las claves compartidas están en `lib/query.ts`; las propias, en `features/<área>/keys.ts`.
- Operaciones que mueven dinero: cabecera `Idempotency-Key` con `idempotencyKey()` (ADR 0009), generada una vez por intento del usuario, no por reintento.
- Un 401 tras el refresco del BFF lleva solo a `/entrar?next=…` (lo hace el `QueryClient`).
- Hooks ya disponibles en `src/hooks/`: `useWorkspaces`, `useWorkspace(ws)` (zona, rol y divisas de trabajo), `useMe`, `useProjects(ws, status?)`, `useCreateProject`, `useTask`, `useUpdateTask`, `useCurrencies` (`byCode` con la escala; las de trabajo primero), `usePreferences` y `useUpdatePreferences`, `useTimer`, `useStartTimer`, `useStopTimer`, `useElapsedSeconds`, `useMounted`, `useNow`.
- Lo que deba acompañar al usuario entre dispositivos va a la API (`/me/preferences`), no a `localStorage`; este queda para comodidades del navegador (una pestaña recordada, la divisa del patrimonio).

### Temporizador

La única fuente de verdad es `GET /time/timer` (`useTimer(ws)`). Para iniciar desde tu área usa `useStartTimerFlow(ws)`: devuelve `start({ project_id, task_id })` y el diálogo que ofrece detener el que ya corre (409); pinta `{flow.dialog}`. Tras iniciar o detener se invalida `qk.area(ws, "time")`, y la franja se imprime sola.

### Errores

```ts
// src/features/finance/errors.ts — se fusiona solo en lib/errors.ts
import type { ErrorCatalog } from "@/lib/errors";

export const catalog: ErrorCatalog = {
	scoped: { "finance.transfer": { CONFLICT: "La cuenta está archivada." } },
	fields: { "finance.transfer": { amount: "Escribe un importe positivo." } },
};
```

- `describeError(error, "finance.transfer")` → `{ title, fields, requestId, isServerError }`. Nunca muestres `error.message` de la API (inglés, ADR 0013).
- Formularios: `FieldMessage` bajo cada campo con `aria-invalid` y `aria-describedby`, y `FormError` para lo general (muestra el código de petición en 5xx). Fuera de formularios: `ErrorNotice` con reintento, o `toast.error(describeError(e, scope).title)` para acciones.

### Paleta ⌘K

```ts
// src/features/finance/commands.ts — aparece solo en la paleta
import { WalletIcon } from "lucide-react";
import type { CommandProvider } from "@/components/shell/commands";

export const commands: CommandProvider = ({ ws }) => [
	{
		id: "finance.accounts",
		group: "Finanzas",
		label: "Ver cuentas",
		icon: WalletIcon,
		href: `/w/${ws}/finanzas/cuentas`,
	},
];
```

### Mundo visual

- **Tinta de proyecto:** `inkFor(project)` y `<ProjectInk project={p} variant="swatch|tag|text" />` siempre que aparezca un proyecto. Al crear uno, guarda `inkByName(...).hex` en `color`.
- **Marcas de estado:** `<StateMark state="pending|in_progress|done|struck" />`; interactiva, `<StateMarkToggle>` (checkbox nativo). Revertido = tachado fucsia (`line-through decoration-ink-fucsia decoration-2`).
- **Dinero:** cadenas decimales, nunca `Number`. `formatAmount(amount, { scale })` con la escala de `useCurrencies().byCode`, `parseMoney("12.50 USD")`, signo con `signDisplay: "exceptZero"`. Nunca sumes divisas distintas.
- **Fechas:** días en la zona del workspace (`useWorkspace(ws).workspace.timezone`): `todayIn`, `weekOf`, `formatLongDate`, `formatDue`. Lo que dependa del reloj se pinta tras montar (`useMounted`).
- **Tipos:** `display` (Anton en mayúsculas) solo para titulares y cifras titulares; el resto, Archivo. Franjas de tinta (`ink-bands`, `ink-bands-brand`) solo en cifras titulares, marca y temporizador. `label-caps` para rótulos de tabla y grupo, nunca como antetítulo encima de un encabezado. Cifras con `tabular`.
- **Color:** tokens de `src/styles/global.css` (`bg-ground`, `text-paper-3`, `border-rule`, `text-ink-verde`…). Las cinco tintas pasan 4,5:1 sobre `ground` como texto; sobre una tinta, el texto va en `text-ground`. Reglas de 1 px, radios de 0 a 4 px, sin sombras.
- **Movimiento:** solo barridos horizontales de tinta y cambios de estado instantáneos; nada rebota. Carga: `<Skeleton>` (banda que barre), nunca spinners en mitad del contenido. Todo respeta `prefers-reduced-motion`.
- **Componentes:** usa los de `components/ui` (Button con variantes `default`, `outline`, `ghost`, `secondary`, `destructive`, `ink`, `link`). Botones con verbo: «Crear proyecto», «Detener». Estados vacíos que enseñan el siguiente paso.

### Pruebas

- **Vitest** (`src/**/*.test.ts(x)`): utilidades puras directamente; componentes con `renderWithClient(ui, client)` de `src/test/render.tsx`, sembrando la caché con `client.setQueryData(qk.x(...), datos)` o simulando `fetch` con `vi.stubGlobal("fetch", …)` (el cliente resuelve `fetch` en cada llamada). Ejemplo completo: `components/timer/TimerStrip.test.tsx`.
- **Playwright** (`e2e/*.spec.ts`): flujos de usuario reales con datos sintéticos (`uniqueEmail()` en `example.test`). Usa `registerViaUi` (registra y confirma el correo leyendo Mailpit, `e2e/mailpit.ts`), `loginViaUi` y `createFirstProject` de `e2e/helpers.ts` y localiza por rol y nombre accesible. `mobile.spec.ts` corre con un Pixel 7.

# Speed-Breaker

Life OS al estilo Notion, centrado en productividad y finanzas. Es un **monolito modular en Rust**: la API REST es el núcleo y las interfaces solo son clientes de esa API.

- Todo recurso de negocio pertenece a un **workspace** (personal o compartido).
- Finanzas con **ledger de doble entrada** y soporte multi-divisa, incluidas divisas propias.
- Contrato **OpenAPI** generado desde el código y documentación interactiva con **Scalar**.

## Estado

| Fase | Contenido | Estado |
|---|---|---|
| 0 | Andamiaje, ADRs | hecho |
| 1 | Foundation: errores, request_id, salud, OpenAPI | hecho |
| 2 | Identity & tenancy: cuentas verificadas por email, sesiones, roles, invitaciones, API keys | hecho, con pendientes abajo |
| 3 | Finance: ledger, cuentas, transferencias, cambios de divisa, presupuestos, cashflow, patrimonio | hecho |
| 4 | Productividad: proyectos, tareas, registro de tiempo, páginas tipo Notion | hecho |
| 4b | Integración Finance ↔ Productividad: transacciones vinculadas a proyectos, economía del proyecto, enlaces a proyectos, tareas, transacciones y cuentas | hecho |
| 5–6 | Inversiones, metas, más analytics, intelligence | pendiente |
| 7 | Interfaz web (`web/`): base, marco, Hoy y temporizador; el resto de secciones, en construcción | en curso |

**To-do conocidos**

- **Google OAuth:** el flujo OIDC existe en el código, pero nunca se probó contra Google y no forma parte de la primera versión. Sin `GOOGLE_CLIENT_ID` sus rutas responden 503.

## Registro y sesión

El registro no revela qué emails tienen cuenta y no devuelve sesión: hay que confirmar el correo (ADR 0015). Todas estas rutas cuelgan de `/api/v1/auth`.

| Ruta | Respuesta |
|---|---|
| `POST /register` `{email, password, display_name, timezone?, next?}` | 202 `{"status":"verification_sent"}`, exista o no la cuenta |
| `POST /verify-email` `{token}` | 200 usuario y tokens (inicia sesión) · 422 `VERIFICATION_TOKEN_INVALID` |
| `POST /resend-verification` `{email}` | 202 igual que el registro |
| `POST /login` `{email, password}` | 200 · 401 · 403 `EMAIL_NOT_VERIFIED` (contraseña correcta, correo sin confirmar) |
| `POST /refresh`, `POST /logout` `{refresh_token}` | rota o cierra la sesión |

El registro necesita correo saliente: sin `SMTP_HOST` responde 503.

## Endpoints de negocio

Todos cuelgan de `/api/v1/workspaces/{workspace_id}` (ADR 0001). Leer exige `viewer` y escribir, `editor`. El contrato completo está en `/docs`.

**Zona horaria (ADR 0012).** Cada workspace tiene una zona IANA (`timezone` en `GET /workspaces/{id}`). Al crearse toma la del usuario, y `admin` la cambia con `PATCH /workspaces/{id}` (`{"timezone": "America/La_Paz"}`). Los informes por días cortan los días a medianoche en esa zona y devuelven la zona usada en `timezone`: presupuestos, cashflow, economía de proyectos y resumen de horas. «Hoy» también es el día local del workspace.

**Traspaso de propiedad.** `POST /workspaces/{id}/transfer-ownership` con `{"user_id": …}` (solo el owner, con sesión): ese miembro pasa a `owner` y el anterior a `admin`, que ya puede salir. Un workspace personal no se traspasa (409). Detalles en el [ADR 0016](docs/adr/0016-client-facing-queries-preferences-and-ownership.md).

**Divisas de trabajo.** `GET /workspaces/{id}` devuelve `working_currencies` (en orden de preferencia) y `admin` las reemplaza con `PATCH /workspaces/{id}` (`{"working_currencies": ["BOB", "USD"]}`, hasta 20, globales o propias del workspace).

| Recurso | Rutas |
|---|---|
| Proyectos | `GET, POST /projects` · `GET, PATCH, DELETE /projects/{id}` (borrar exige `admin`) |
| Transacciones de un proyecto | `GET, POST /projects/{id}/transactions` · `DELETE /projects/{id}/transactions/{transaction_id}`. Vínculo por referencia a una transacción de Finance; una transacción pertenece a un solo proyecto (409) y una reversión no se vincula (422). |
| Tareas | `GET, POST /projects/{id}/tasks` · `GET, PATCH, DELETE /tasks/{id}` · `GET /tasks/{id}/subtasks` |
| Tareas del workspace | `GET /tasks` (todos los proyectos): `scope=today`, `status`, `project_status`, `project_id`, `assignee_id`, `due_after`, `due_before` (inclusivos, `YYYY-MM-DD` o `today`), `sort` (`-created_at`, `created_at`). `scope=today` es la agenda del día local del workspace: en curso, por hacer vencidas hasta hoy, y hechas que vencían o se cerraron hoy. |
| Proyecto de varias transacciones | `POST /project-transactions/lookup` con `{"transaction_ids": [...]}` (hasta 200; basta `viewer`): `[{transaction_id, project_id}]` solo de las vinculadas |
| Preferencias propias | `GET, PUT /me/preferences` (cualquier rol; no API keys): `{daily_capacity_hours: 1-16 o null, onboarding: {dismissed, completed_steps[]}}`. `PUT` reemplaza el objeto entero. |
| Temporizador | `GET /time/timer` · `POST /time/timer/start` · `POST /time/timer/stop`. Un solo temporizador en marcha por usuario; las API keys no tienen temporizador. |
| Entradas de tiempo | `GET, POST /time/entries` · `GET, PATCH, DELETE /time/entries/{id}`. Cada miembro ve las suyas; `admin`, las de todos. |
| Resumen de horas | `GET /time/summary?from=&to=`: horas por proyecto y por día local del workspace |
| Páginas | `GET, POST /pages` · `GET, PATCH, DELETE /pages/{id}` (archiva; `?permanent=true` borra y exige `admin`) · `POST /pages/{id}/restore` · `GET /pages/{id}/children` |
| Bloques | `GET /pages/{id}/blocks` · `PATCH /pages/{id}/blocks` (lote atómico con `version` optimista) |
| Vínculos y búsqueda | `GET /pages/{id}/backlinks` · `GET /backlinks?type=&id=` (de cualquier entidad) · `POST /links` · `DELETE /links/{id}` · `GET /search?q=`. Tipos enlazables: `page`, `project`, `task`, `finance_transaction`, `finance_account`. |
| Economía de un proyecto | `GET /analytics/projects/{project_id}/economics?from=&to=`: ingresos, gastos y neto por divisa de las transacciones vinculadas vigentes, horas, su valor a la tarifa y neto por hora (ADR 0011) |

Los listados se paginan por cursor (`limit`, `cursor`), aceptan filtros como parámetros de consulta y ordenan con `sort` (`-campo` para descendente).

## Endpoints de Finance

Bajo `/api/v1/workspaces/{workspace_id}/finance` (lectura: viewer; escritura: editor). Los `POST` que mueven dinero aceptan `Idempotency-Key`.

| Recurso | Rutas |
|---|---|
| Divisas | `GET/POST /currencies` (globales + propias del workspace) |
| Tipos de cambio | `GET/POST /exchange-rates` |
| Cuentas | `GET/POST /accounts`, `GET/PATCH/DELETE /accounts/{id}` (con movimientos: archivar, no borrar) |
| Categorías | `GET/POST /categories`, `GET/PATCH/DELETE /categories/{id}` |
| Transacciones | `GET/POST /transactions` (ingreso o gasto), `GET/PATCH /transactions/{id}` (solo metadatos), `POST /transactions/{id}/reverse` |
| Transferencias y cambios | `POST /transfers` (misma divisa), `POST /exchanges` (con `fx_rate`) |
| Presupuestos | `GET/POST /budgets`, `GET/PATCH/DELETE /budgets/{id}`, `GET /budgets/{id}/status` (periodo en días locales del workspace) |
| Informes | `GET /cashflow?from=&to=` (instantes RFC 3339 o días `YYYY-MM-DD` locales; un día en `to` se incluye entero), `GET /net-worth` (`?target=` convierte solo con tipos registrados) |
| Serie mensual | `GET /cashflow/monthly?from=YYYY-MM&to=YYYY-MM` (hasta 24 meses, meses locales del workspace): `months[]` con una línea por divisa (`income`, `expense`, `net`), todos los meses del rango, y `totals` de la serie |

## Stack

Rust 2024 · axum 0.8 · sqlx 0.9 · PostgreSQL 17 · utoipa + Scalar · argon2 · JWT HS256 · Docker.

## Arranque local

Requisitos: Rust estable, Docker.

```bash
cp .env.example .env          # ajusta JWT_SECRET (mínimo 32 caracteres)
docker compose up -d db mailpit   # PostgreSQL 17 y SMTP de desarrollo (http://localhost:8025)
cargo run                     # aplica migraciones y escucha en APP_HOST:APP_PORT
```

- Salud: `GET /health` (proceso vivo) y `GET /ready` (base de datos disponible).
- Contrato: `GET /api/v1/openapi.json`.
- Documentación interactiva: `GET /docs` (Scalar).

## App Android

La app vive en [`mobile/`](mobile/README.md): Expo (SDK 58) y React Native, en español, hablando directamente con la API con `Authorization: Bearer` y los tokens en el almacén cifrado del teléfono ([ADR 0017](docs/adr/0017-mobile-app.md)). Tiene Hoy, Proyectos, captura de gastos, ingresos, transferencias y tiempo, y el temporizador; Páginas, Finanzas, Tiempo y Ajustes aún son marcadores.

```bash
make up                                                            # PostgreSQL y Mailpit
APP_HOST=0.0.0.0 cargo run                                         # API visible en la red local
EXPO_PUBLIC_API_URL=http://192.168.1.20:8080 make mobile-start     # QR para Expo Go (usa tu IP)
```

El workflow [mobile.yml](.github/workflows/mobile.yml) comprueba tipos, lint y pruebas y deja un APK firmado con la clave de depuración como artefacto.

## Interfaz web

La app web vive en [`web/`](web/README.md): Astro en modo servidor con islas React, Tailwind CSS 4, shadcn/ui y un cliente tipado generado desde el contrato OpenAPI. Es un **BFF** ([ADR 0014](docs/adr/0014-web-bff-and-session-cookies.md)): el navegador nunca ve un token; la sesión viaja en cookies `HttpOnly` y la web reenvía las llamadas a la API. Requisitos: Node 22.23+ (26 recomendado) y pnpm 12.

```bash
make up                                   # PostgreSQL y Mailpit
APP_BASE_URL=http://localhost:4321 cargo run   # API en :8080; los correos enlazan a la web
make web-dev                              # web en http://localhost:4321
```

| Variable (web) | Por defecto | Uso |
|---|---|---|
| `API_URL` | `http://localhost:8080` | Origen de la API |
| `HOST`, `PORT` | `127.0.0.1`, `4321` | Dónde escucha la web |
| `TRUST_FORWARDED_FOR` | `false` | `true` detrás de Caddy: la IP del cliente llega a la API para su rate limiting |
| `REFRESH_TOKEN_TTL_SECONDS` | `1209600` | Vida de la cookie del refresh token (la misma que en la API) |

- Rutas: `/entrar`, `/registro`, `/verificar?token=…`, `/invitacion?token=…` y, por workspace, `/w/<id>/hoy`, `proyectos`, `tiempo`, `paginas`, `buscar`, `finanzas` y `ajustes`. `/` lleva a Hoy del workspace personal.
- `APP_BASE_URL` de la API debe ser el origen de la web: los correos de verificación enlazan a `/verificar?token=…` y los de invitación a `/invitations/accept?token=…`, que la web redirige a `/invitacion`.
- `make openapi` regenera `web/src/lib/api/openapi.json` (con `speed-breaker openapi`, sin base de datos) y `schema.d.ts`. Una prueba de Rust y otra de Vitest fallan si se desfasan.
- `make web-test` ejecuta `astro check`, Biome y Vitest; `make web-e2e`, Playwright contra la API y la web en Docker ([web/e2e/compose.yml](web/e2e/compose.yml), puerto 4398).
- En producción, Caddy envía `/api/*`, `/docs*`, `/health` y `/ready` a la API y el resto a la web (imagen `${DOCKERHUB_REPO}-web`).

## Pruebas

```bash
make up               # PostgreSQL y Mailpit
make test             # formato, clippy, rustdoc y pruebas; al terminar genera el informe
make test-categories  # reparto de las pruebas por categoría, sin ejecutarlas
make coverage         # cobertura con cargo-llvm-cov (HTML y lcov en reports/coverage/)
make security         # cargo audit, cargo deny y gitleaks
```

Las pruebas de integración usan `#[sqlx::test]`: cada test recibe su propia base de datos con las migraciones aplicadas. Todas necesitan `DATABASE_URL` (por defecto `postgres://speed:speed@localhost:5432/speed_breaker`).

### Informe de pruebas

Cada ejecución de `make test` escribe un **informe** en `reports/tests/`:

- `latest.md`: verificaciones, resumen por categoría y por suite, pruebas fallidas con su mensaje y el listado completo agrupado por categoría.
- `latest.json`: el mismo resultado en formato máquina; cada prueba lleva su `category` y sus `tags`.
- `test-report-<fecha UTC>.md`: histórico de los últimos 20 informes.

Los informes no se versionan (`reports/` está en `.gitignore`). En CI se publican como artefacto y en el resumen del job.

### Categorías

Cada prueba tiene una categoría principal (y, opcionalmente, etiquetas secundarias) según las reglas versionadas de [`tests/categories.toml`](tests/categories.toml):

| Categoría | Qué cubre |
|---|---|
| `seguridad` | aislamiento entre workspaces, permisos, autenticación, abuso, XSS, secretos |
| `integridad` | ledger, dinero, idempotencia, consistencia de los datos |
| `concurrencia` | peticiones simultáneas, carreras, control optimista |
| `funcional` | CRUD, filtros, paginación, reglas de negocio |
| `validacion` | entrada, formato del error común, límites |
| `contrato` | OpenAPI y documentación |
| `resiliencia` | jobs, reintentos, caídas, panics, telemetría, salud |
| `arquitectura` | dependencias entre módulos y propiedad de tablas |
| `propiedades` | pruebas basadas en propiedades (proptest) |
| `rendimiento` | tiempos de respuesta y carga |
| `e2e` | flujos completos |

Las reglas son expresiones regulares ordenadas sobre `<fichero>::<nombre de la prueba>`; si ninguna encaja, se aplica la categoría por defecto del fichero. Una prueba nueva en un fichero existente queda clasificada sola; **un fichero nuevo en `tests/` necesita su `[[defaults]]`**, o `make test` falla con la lista de pruebas sin categoría.

### Cobertura

`make coverage` ejecuta todas las pruebas instrumentadas con [cargo-llvm-cov](https://github.com/taiki-e/cargo-llvm-cov) y deja en `reports/coverage/` el informe HTML (`html/index.html`), `lcov.info` y un resumen en Markdown. Requisitos: `cargo install --locked cargo-llvm-cov` y `rustup component add llvm-tools-preview`. De momento solo informa: no hay umbral mínimo.

### Seguridad de dependencias y secretos

`make security` ejecuta lo mismo que el workflow de seguridad: `cargo audit`, `cargo deny check` (política en [`deny.toml`](deny.toml): avisos, licencias permitidas, duplicados y solo crates.io) y `gitleaks` sobre todo el historial ([`.gitleaks.toml`](.gitleaks.toml) solo excluye los valores ficticios de las pruebas y de los `.example`). Requisitos: `cargo install --locked cargo-audit cargo-deny` y el binario de [gitleaks](https://github.com/gitleaks/gitleaks/releases).

Las excepciones a avisos de RustSec se declaran una sola vez en `deny.toml`, cada una con su motivo y una fecha "Revisar antes de AAAA-MM-DD"; pasada la fecha, el workflow falla hasta que se vuelva a evaluar.

### E2E y contrato (`make e2e`)

Prueba la **imagen de producción** tal como se despliega: la construye, la levanta con PostgreSQL y Mailpit ([scripts/e2e/compose.yml](scripts/e2e/compose.yml), puerto 8097), espera a `/ready` y ejecuta [scripts/e2e/smoke.py](scripts/e2e/smoke.py):

- Recorre los flujos principales: registro con verificación por correo (el enlace se lee de Mailpit, así que el smoke lo exige), login, refresh y logout; workspace, API key e invitación por correo; cuentas con saldo inicial, ingreso, gasto, transferencia, cambio USD→BOB, reversión y repetición con `Idempotency-Key`; cashflow, patrimonio con conversión y estado de presupuesto; proyectos, tareas, temporizador y entradas manuales; economía del proyecto; páginas, bloques, menciones, backlinks y búsqueda; aislamiento entre usuarios y sobre de error con `request_id`.
- Comprueba las **cifras de negocio**, no solo los códigos HTTP: saldos, neto, neto por hora, horas y presupuesto restante.
- Valida **cada respuesta JSON contra el contrato** que sirve la propia instancia (`/api/v1/openapi.json`). Resuelve los `$ref`, aplica el esquema del estado devuelto, señala estados no documentados y campos que el esquema no declara, y exige el sobre de error en toda respuesta 4xx/5xx. Un desajuste muestra la ruta JSON, el valor y la regla incumplida.

Usa Python 3 con un entorno virtual (`.venv-e2e`, que se crea solo). La única dependencia es `jsonschema` ([requirements](scripts/e2e/requirements.txt)). Variables útiles: `E2E_KEEP=1` deja el entorno en marcha y `E2E_SKIP_BUILD=1` reutiliza la imagen `speed-breaker:e2e`. Contra una instancia que ya está en marcha:

```bash
python3 scripts/e2e/smoke.py --base-url http://localhost:8080 --mailpit-url http://localhost:8025
```

El informe queda en `reports/e2e/latest.md` y, si algo falla, los logs de los contenedores en `reports/e2e/containers.log`.

### Rendimiento (`make perf`)

Requiere [oha](https://github.com/hatoo/oha) (`cargo install oha` o el binario de su release). [scripts/perf/run.sh](scripts/perf/run.sh) levanta la imagen con PostgreSQL (con `pg_stat_statements` y `auto_explain`) y sigue estos pasos:

1. **Seed** ([seed.py](scripts/perf/seed.py)) por la API, con las mismas reglas del ledger que en producción. Registra su usuario y lo verifica con el enlace que lee de Mailpit (`--mailpit-url`, ya incluido en el compose de E2E). Crea un workspace con 3 años de historia: 20 cuentas en USD/BOB/EUR, 30 categorías, tipos de cambio mensuales, 20 presupuestos, ~50k transacciones (con reversos), 200 proyectos, 5k tareas, 30k entradas de tiempo, 2k vínculos proyecto↔transacción y 2k páginas con ~50k bloques. `PERF_SCALE=0.1` lo reduce para una prueba rápida.
2. **Medición** ([bench.py](scripts/perf/bench.py)) con oha (`PERF_DURATION=10s`, `PERF_CONNECTIONS=8`) de los endpoints pesados: cuentas con saldos, patrimonio, cashflow anual, estado de presupuesto, transacciones paginadas, economía del proyecto, resumen de horas, búsqueda y backlinks. Genera una tabla p50/p95/p99, rps y errores. Falla si algún p95 supera su umbral en [thresholds.json](scripts/perf/thresholds.json).
3. **Planes** ([explain.py](scripts/perf/explain.py)): `EXPLAIN (ANALYZE, BUFFERS)` de las consultas reales de cada endpoint, capturados con `auto_explain`, y el top de `pg_stat_statements`.

Resultados en `reports/perf/`: `results.md`, `results.json`, `explain.md` y `state.json`. Los umbrales salen de mediciones locales con un margen de ~3x y un mínimo de 100 ms. Si cambias el volumen o la concurrencia, recalibra (el comentario de `thresholds.json` lo explica).

### En GitHub Actions

| Workflow | Cuándo | Qué |
|---|---|---|
| [e2e.yml](.github/workflows/e2e.yml) | push y PR a `develop`/`main` | Construye la imagen (buildx, caché gha), ejecuta `scripts/e2e/run.sh`, publica el informe en el resumen del job y sube el informe y los logs como artefacto |
| [web.yml](.github/workflows/web.yml) | push y PR a `develop`/`main` | `astro check`, Biome, Vitest y build de la web; comprueba que `openapi.json` y `schema.d.ts` coinciden con la API; Playwright contra la API y la web en Docker, con el informe como artefacto |
| [perf.yml](.github/workflows/perf.yml) | manual (`scale`, `duration`) y los lunes | Construye la imagen, instala oha (versión fija y verificada por SHA-256) y ejecuta `scripts/perf/run.sh`; la tabla y los planes van al resumen y a un artefacto |

## Documentación

- **API (contrato):** OpenAPI generado desde el código, en `/api/v1/openapi.json`, y navegable con Scalar en `/docs`.
- **Código (estilo jsdoc):** rustdoc. Todo elemento público está documentado (lint `missing_docs`). `make docs` genera el sitio en `target/doc` y lo abre.
- **Decisiones:** ADRs en [docs/adr](docs/adr/README.md).
- **Despliegue:** guía paso a paso en [docs/deploy.md](docs/deploy.md) (Terraform + Ansible en OCI, Docker Hub).

## Estructura

```
src/
  api/              capa HTTP común: router, extractores, errores, OpenAPI
  modules/<modulo>/ un módulo por dominio (domain, application, repository, http)
  integration/      composición entre módulos: adaptadores de puertos sobre fachadas ajenas
  infrastructure/   base de datos y, más adelante, jobs y correo
  shared/           errores, dinero, paginación, ids
migrations/         migraciones SQL versionadas
tests/              pruebas de integración
docs/adr/           decisiones de arquitectura
web/                interfaz web (Astro SSR + BFF), ver web/README.md
mobile/             app Android (Expo), ver mobile/README.md
```

Reglas de arquitectura: un módulo no lee tablas ajenas, los handlers no contienen lógica de negocio y todo `workspace_id` sale del extractor `WorkspaceCtx`. El detalle está en [docs/adr](docs/adr/README.md).

## Contribuir

Gitflow y Conventional Commits: ver [CONTRIBUTING.md](CONTRIBUTING.md).

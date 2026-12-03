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
| 2 | Identity & tenancy: cuentas, sesiones, roles, invitaciones, API keys | hecho, con pendientes abajo |
| 3 | Finance: ledger, cuentas, transferencias, cashflow | pendiente |
| 4 | Productividad: proyectos y tareas, registro de tiempo | proyectos y tiempo hechos; páginas tipo Notion pendientes |
| 5–7 | Inversiones, metas, analytics, intelligence, UI | pendiente |

**To-do conocidos**

- **Google OAuth:** el flujo OIDC existe en el código, pero nunca se probó contra Google y no forma parte de la primera versión. Sin `GOOGLE_CLIENT_ID` sus rutas responden 503.

## Endpoints de negocio

Todos cuelgan de `/api/v1/workspaces/{workspace_id}` (ADR 0001). Leer exige `viewer` y escribir, `editor`. El contrato completo está en `/docs`.

| Recurso | Rutas |
|---|---|
| Proyectos | `GET, POST /projects` · `GET, PATCH, DELETE /projects/{id}` (borrar exige `admin`) |
| Tareas | `GET, POST /projects/{id}/tasks` · `GET, PATCH, DELETE /tasks/{id}` · `GET /tasks/{id}/subtasks` |
| Temporizador | `GET /time/timer` · `POST /time/timer/start` · `POST /time/timer/stop`. Un solo temporizador en marcha por usuario; las API keys no tienen temporizador. |
| Entradas de tiempo | `GET, POST /time/entries` · `GET, PATCH, DELETE /time/entries/{id}`. Cada miembro ve las suyas; `admin`, las de todos. |
| Resumen de horas | `GET /time/summary?from=&to=`: horas por proyecto y por día (UTC) |

Los listados se paginan por cursor (`limit`, `cursor`), aceptan filtros como parámetros de consulta y ordenan con `sort` (`-campo` para descendente).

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

## Pruebas

```bash
make up      # PostgreSQL y Mailpit
make test    # formato, clippy y pruebas; al terminar genera el informe
```

Cada ejecución de `make test` escribe un **informe de pruebas** en `reports/tests/`:

- `latest.md`: verificaciones, resumen por suite, pruebas fallidas con su mensaje y listado completo.
- `latest.json`: el mismo resultado en formato máquina (lo usa el CI).
- `test-report-<fecha UTC>.md`: histórico de los últimos 20 informes.

Los informes no se versionan (`reports/` está en `.gitignore`). En CI se publican como artefacto.

Las pruebas de integración usan `#[sqlx::test]`: cada test recibe su propia base de datos con las migraciones aplicadas.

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
  infrastructure/   base de datos y, más adelante, jobs y correo
  shared/           errores, dinero, paginación, ids
migrations/         migraciones SQL versionadas
tests/              pruebas de integración
docs/adr/           decisiones de arquitectura
```

Reglas de arquitectura: un módulo no lee tablas ajenas, los handlers no contienen lógica de negocio y todo `workspace_id` sale del extractor `WorkspaceCtx`. El detalle está en [docs/adr](docs/adr/README.md).

## Contribuir

Gitflow y Conventional Commits: ver [CONTRIBUTING.md](CONTRIBUTING.md).

# Contribuir a Speed-Breaker

## Ramas (gitflow)

| Rama | Sale de | Se fusiona en | Uso |
|---|---|---|---|
| `main` | — | — | Solo releases. Cada merge lleva un tag `vX.Y.Z`. |
| `develop` | `main` | `main` (vía release) | Integración. Siempre en verde. |
| `feature/<tema>` | `develop` | `develop` | Una funcionalidad o fase. |
| `fix/<tema>` | `develop` | `develop` | Corrección que no es urgente. |
| `release/X.Y.Z` | `develop` | `main` y `develop` | Estabilizar una versión: solo fixes y versionado. |
| `hotfix/X.Y.Z` | `main` | `main` y `develop` | Corrección urgente en producción. |

- Los merges a `develop` y `main` se hacen con `--no-ff`, para conservar la rama en el historial.
- Nunca se commitea directamente en `main`.
- Versionado semántico. El tag de release dispara la publicación de la imagen en Docker Hub.

## Integración continua (GitHub Actions)

| Workflow | Cuándo | Qué hace |
|---|---|---|
| **CI** (`ci.yml`) | push y PR a `develop` o `main` | `make test` contra PostgreSQL: informe de pruebas por categoría como artefacto y en el resumen del job. En paralelo, **cobertura** con cargo-llvm-cov (porcentaje total en el resumen; HTML y `lcov.info` como artefacto). Comprueba que la imagen Docker se construye. |
| **Seguridad** (`security.yml`) | push y PR a `develop` o `main`, cada lunes y a mano | `cargo audit`, `cargo deny check` (`deny.toml`) y gitleaks sobre todo el historial (`.gitleaks.toml`). |
| **Release** (`release.yml`) | tag `vX.Y.Z` | Repite la verificación y, si pasa, publica las imágenes `amd64` y `arm64` de la API (`DOCKERHUB_REPO`) y de la web (`DOCKERHUB_REPO-web`) en Docker Hub con las etiquetas `X.Y.Z`, `X.Y` y `latest`. |
| **E2E** (`e2e.yml`) | push y PR a `develop` o `main` | Construye la imagen de producción, la arranca con PostgreSQL y Mailpit y ejecuta el smoke con verificación del contrato OpenAPI (`make e2e` en local). Detecta una imagen que compila pero no arranca, no migra o no cumple su contrato. |
| **Web** (`web.yml`) | push y PR a `develop` o `main` | Interfaz web: `astro check`, Biome, Vitest y build; que `openapi.json` y `schema.d.ts` coinciden con la API; Playwright contra la API y la web en Docker (`make web-e2e` en local). |
| **Perf** (`perf.yml`) | cada lunes y a mano | Siembra volumen realista, mide los endpoints pesados con oha y falla si algún p95 supera `scripts/perf/thresholds.json` (`make perf` en local). |
| **Dependabot** (`dependabot.yml`) | cada lunes | PRs contra `develop` para cargo, GitHub Actions y la imagen base del `Dockerfile`: uno agrupado con las versiones menores y de parche de cada ecosistema, y uno por cada versión mayor. |

- Las acciones de terceros se fijan por **SHA de commit** con la versión en un comentario (`uses: owner/repo@<sha> # vX.Y.Z`); nunca por tag o rama. Dependabot actualiza SHA y comentario a la vez.
- La toolchain de Rust la instala `rustup` según `rust-toolchain.toml`, sin acciones de terceros.
- Configuración del repositorio en GitHub: solo la de la release (variable `DOCKERHUB_REPO`, secretos `DOCKERHUB_USERNAME` y `DOCKERHUB_TOKEN`). CI, cobertura, seguridad, E2E, perf y Dependabot no necesitan secretos ni servicios externos. Dependabot se activa solo al existir `.github/dependabot.yml`; las alertas de seguridad de Dependabot (*Settings → Code security*) son opcionales.

## Commits (Conventional Commits)

```
<tipo>(<scope>): <resumen en imperativo>

<cuerpo opcional: qué y por qué>
```

- **Tipos:** `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, `ci`, `build`.
- **Scope:** el módulo o la capa afectada: `identity`, `finance`, `api`, `shared`, `infra`, `deploy`, `adr`…
- Un cambio con incompatibilidades lleva `!` (`feat(api)!: ...`) y un pie `BREAKING CHANGE:`.

Ejemplos:

```
feat(identity): paginate workspace member lists with cursors
fix(api): return the error envelope for 405 responses
docs(adr): record single-server deployment on OCI
```

## Definición de hecho

Una rama se fusiona en `develop` solo si:

1. `make test` termina en verde: formato, clippy y pruebas con PostgreSQL, incluidas las de integración, y toda prueba tiene categoría (`tests/categories.toml`). Revisa el informe en `reports/tests/latest.md`.
2. Los workflows de CI y de seguridad están en verde. Una dependencia nueva respeta `deny.toml` (licencia permitida, solo crates.io); ignorar un aviso de RustSec exige motivo y fecha de revisión.
3. Los endpoints nuevos tienen anotación `utoipa::path` y aparecen en `/api/v1/openapi.json`.
4. Todo elemento público tiene documentación rustdoc (`///`). El lint `missing_docs` lo exige: sin ella, clippy falla. `make docs` genera y abre la documentación.
5. Las decisiones de arquitectura nuevas tienen un ADR en `docs/adr/`.
6. Se ejecutó `graphify update .` para mantener el grafo de código al día.
7. Si la rama toca `web/`: `make web-test` en verde y, si cambia un flujo, `make web-e2e`. Si cambia el contrato de la API: `make openapi` y se commitean `openapi.json` y `schema.d.ts`.

## Reglas de código

- Los handlers HTTP solo interpretan la petición, llaman a un caso de uso y devuelven la respuesta.
- Todo recurso de negocio cuelga de un workspace. El `workspace_id` sale siempre de `WorkspaceCtx`.
- Los módulos no leen tablas de otros módulos. Colaboran a través de la capa `application` del otro módulo. `tests/architecture.rs` lo comprueba: el dueño de una tabla es el módulo que da nombre a la migración que la crea (`<timestamp>_<módulo>[_detalle].sql`).
- Las operaciones que crean movimientos de dinero respetan `Idempotency-Key` (ADR 0009).
- Ningún secreto en claro en la base de datos, en los logs ni en el repositorio.
- Los errores siempre usan el esquema `{"error": {code, message, details, request_id}}`.

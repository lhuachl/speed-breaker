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

- **CI** (`.github/workflows/ci.yml`), en cada push y PR a `develop` o `main`: ejecuta `make test` contra PostgreSQL, sube el informe de pruebas como artefacto y lo muestra en el resumen del job. También comprueba que la imagen Docker se construye.
- **Release** (`.github/workflows/release.yml`), al crear un tag `vX.Y.Z`: repite la verificación y, si pasa, publica la imagen `amd64` y `arm64` en Docker Hub con las etiquetas `X.Y.Z`, `X.Y` y `latest`.
- **E2E** (`.github/workflows/e2e.yml`), en cada push y PR a `develop` o `main`: construye la imagen de producción, la arranca con PostgreSQL y Mailpit y ejecuta el smoke con verificación de contrato (`make e2e` en local). Detecta una imagen que compila pero no arranca, no migra o no cumple su OpenAPI.
- **Perf** (`.github/workflows/perf.yml`), a mano y cada lunes: siembra volumen realista, mide los endpoints pesados con oha y falla si algún p95 supera `scripts/perf/thresholds.json` (`make perf` en local).
- Las acciones de terceros de `e2e.yml` y `perf.yml` se fijan por SHA completo con un comentario `# vX.Y.Z`.
- Configuración del repositorio en GitHub: variable `DOCKERHUB_REPO`, secretos `DOCKERHUB_USERNAME` y `DOCKERHUB_TOKEN`.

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

1. `make test` termina en verde: formato, clippy y pruebas con PostgreSQL, incluidas las de integración. Revisa el informe en `reports/tests/latest.md`.
2. Los endpoints nuevos tienen anotación `utoipa::path` y aparecen en `/api/v1/openapi.json`.
3. Todo elemento público tiene documentación rustdoc (`///`). El lint `missing_docs` lo exige: sin ella, clippy falla. `make docs` genera y abre la documentación.
4. Las decisiones de arquitectura nuevas tienen un ADR en `docs/adr/`.
5. Se ejecutó `graphify update .` para mantener el grafo de código al día.

## Reglas de código

- Los handlers HTTP solo interpretan la petición, llaman a un caso de uso y devuelven la respuesta.
- Todo recurso de negocio cuelga de un workspace. El `workspace_id` sale siempre de `WorkspaceCtx`.
- Los módulos no leen tablas de otros módulos. Colaboran a través de la capa `application` del otro módulo. `tests/architecture.rs` lo comprueba: el dueño de una tabla es el módulo que da nombre a la migración que la crea (`<timestamp>_<módulo>[_detalle].sql`).
- Las operaciones que crean movimientos de dinero respetan `Idempotency-Key` (ADR 0009).
- Ningún secreto en claro en la base de datos, en los logs ni en el repositorio.
- Los errores siempre usan el esquema `{"error": {code, message, details, request_id}}`.

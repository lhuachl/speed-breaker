#!/usr/bin/env bash
# E2E de la web contra un stack real (ADR 0014):
#   1. construye las imágenes de la API y de la web (salvo E2E_SKIP_BUILD=1),
#   2. levanta API + web + PostgreSQL + Mailpit con web/e2e/compose.yml,
#   3. ejecuta Playwright contra http://localhost:$WEB_E2E_PORT,
#   4. si algo falla, guarda los logs de los contenedores en web/playwright-report/,
#   5. lo apaga todo (E2E_KEEP=1 lo deja levantado para depurar).
#
# Variables: E2E_IMAGE (speed-breaker:e2e), WEB_E2E_IMAGE (speed-breaker-web:e2e),
# WEB_E2E_PORT (4398). Los argumentos extra van a `playwright test`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

export E2E_IMAGE="${E2E_IMAGE:-speed-breaker:e2e}"
export WEB_E2E_IMAGE="${WEB_E2E_IMAGE:-speed-breaker-web:e2e}"
export WEB_E2E_PORT="${WEB_E2E_PORT:-4398}"
export WEB_E2E_PROJECT="${WEB_E2E_PROJECT:-speed-breaker-web-e2e}"
export WEB_E2E_MAILPIT_PORT="${WEB_E2E_MAILPIT_PORT:-58026}"
# Las specs que leen invitaciones consultan Mailpit en esta URL.
export E2E_MAILPIT_URL="${E2E_MAILPIT_URL:-http://localhost:$WEB_E2E_MAILPIT_PORT}"
COMPOSE=(docker compose -f "$ROOT/web/e2e/compose.yml")

if [[ "${E2E_SKIP_BUILD:-0}" != "1" ]]; then
    echo "==> Construyendo $E2E_IMAGE y $WEB_E2E_IMAGE"
    docker build -t "$E2E_IMAGE" .
    docker build -t "$WEB_E2E_IMAGE" web
fi

cleanup() {
    local status=$?
    if [[ $status -ne 0 ]]; then
        echo "==> Fallo (código $status): logs de los contenedores"
        mkdir -p web/playwright-report
        "${COMPOSE[@]}" logs --no-color --timestamps > web/playwright-report/containers.log 2>&1 || true
        "${COMPOSE[@]}" logs --no-color --tail=200 app web || true
    fi
    if [[ "${E2E_KEEP:-0}" == "1" ]]; then
        echo "==> E2E_KEEP=1: web en http://localhost:$WEB_E2E_PORT"
    else
        "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    fi
    exit $status
}
trap cleanup EXIT

echo "==> Levantando el entorno ($WEB_E2E_PROJECT)"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
# --wait espera a los HEALTHCHECK de ambas imágenes.
"${COMPOSE[@]}" up -d --wait --wait-timeout 180

echo "==> Playwright"
cd web
E2E_BASE_URL="http://localhost:$WEB_E2E_PORT" pnpm exec playwright test "$@"

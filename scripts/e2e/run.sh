#!/usr/bin/env bash
# Prueba E2E completa contra la imagen de producción:
#   1. construye la imagen (salvo E2E_SKIP_BUILD=1, como en CI, que ya la trae),
#   2. levanta app + PostgreSQL + Mailpit con scripts/e2e/compose.yml,
#   3. espera a /ready (migraciones aplicadas) y ejecuta smoke.py con el contrato,
#   4. si algo falla, vuelca los logs de los contenedores,
#   5. lo apaga todo (E2E_KEEP=1 lo deja levantado para depurar).
#
# Variables: E2E_IMAGE (speed-breaker:e2e), E2E_PORT (8097), E2E_MAILPIT_PORT
# (58025), E2E_REPORT (reports/e2e/latest.md), E2E_VENV (.venv-e2e).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

export E2E_IMAGE="${E2E_IMAGE:-speed-breaker:e2e}"
export E2E_PORT="${E2E_PORT:-8097}"
export E2E_MAILPIT_PORT="${E2E_MAILPIT_PORT:-58025}"
export E2E_PROJECT="${E2E_PROJECT:-speed-breaker-e2e}"
REPORT="${E2E_REPORT:-reports/e2e/latest.md}"
COMPOSE=(docker compose -f scripts/e2e/compose.yml)

if [[ "${E2E_SKIP_BUILD:-0}" != "1" ]]; then
    echo "==> Construyendo la imagen $E2E_IMAGE"
    docker build -t "$E2E_IMAGE" .
fi

# shellcheck source=scripts/e2e/venv.sh
source scripts/e2e/venv.sh

cleanup() {
    local status=$?
    if [[ $status -ne 0 ]]; then
        echo "==> Fallo (código $status): logs de los contenedores"
        "${COMPOSE[@]}" ps -a || true
        mkdir -p "$(dirname "$REPORT")"
        "${COMPOSE[@]}" logs --no-color --timestamps app db mailpit > "$(dirname "$REPORT")/containers.log" 2>&1 || true
        "${COMPOSE[@]}" logs --no-color --tail=400 app db || true
    fi
    if [[ "${E2E_KEEP:-0}" == "1" ]]; then
        echo "==> E2E_KEEP=1: entorno en marcha en http://localhost:$E2E_PORT"
    else
        "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    fi
    exit $status
}
trap cleanup EXIT

echo "==> Levantando el entorno ($E2E_PROJECT)"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
# --wait espera al HEALTHCHECK de la imagen: si no arranca o no migra, falla aquí.
"${COMPOSE[@]}" up -d --wait --wait-timeout 120

echo "==> Pruebas del verificador de contrato"
"$E2E_PYTHON" -m unittest discover -s scripts/e2e -p 'test_*.py'

echo "==> Smoke + contrato"
"$E2E_PYTHON" scripts/e2e/smoke.py \
    --base-url "http://localhost:$E2E_PORT" \
    --mailpit-url "http://localhost:$E2E_MAILPIT_PORT" \
    --report "$REPORT"

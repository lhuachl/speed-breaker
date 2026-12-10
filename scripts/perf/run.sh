#!/usr/bin/env bash
# Prueba de rendimiento completa contra la imagen de producción:
#   1. construye la imagen (salvo PERF_SKIP_BUILD=1),
#   2. levanta app + PostgreSQL (con pg_stat_statements y auto_explain),
#   3. siembra volumen realista por la API (seed.py),
#   4. mide los endpoints pesados con oha y compara con thresholds.json (bench.py),
#   5. captura EXPLAIN (ANALYZE, BUFFERS) de sus consultas (explain.py),
#   6. lo apaga todo (PERF_KEEP=1 lo deja levantado).
#
# Variables: PERF_SCALE (1 = volumen completo), PERF_DURATION (10s),
# PERF_CONNECTIONS (8), OHA (ruta del binario), E2E_IMAGE, E2E_PORT.
# Resultados en reports/perf/: results.md, results.json, explain.md, state.json.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

export E2E_IMAGE="${E2E_IMAGE:-speed-breaker:e2e}"
export E2E_PORT="${E2E_PORT:-8097}"
export E2E_PROJECT="${E2E_PROJECT:-speed-breaker-perf}"
export E2E_MAILPIT_PORT="${E2E_MAILPIT_PORT:-58025}"
BASE_URL="http://localhost:$E2E_PORT"
COMPOSE=(docker compose -f scripts/e2e/compose.yml -f scripts/perf/compose.perf.yml)
OUT=reports/perf

if ! command -v "${OHA:-oha}" >/dev/null 2>&1; then
    echo "oha no está instalado: cargo install oha, o descarga el binario de https://github.com/hatoo/oha/releases y usa OHA=/ruta/oha" >&2
    exit 2
fi

if [[ "${PERF_SKIP_BUILD:-0}" != "1" ]]; then
    echo "==> Construyendo la imagen $E2E_IMAGE"
    docker build -t "$E2E_IMAGE" .
fi

# shellcheck source=scripts/e2e/venv.sh
source scripts/e2e/venv.sh

cleanup() {
    local status=$?
    if [[ $status -ne 0 ]]; then
        echo "==> Fallo (código $status): últimos logs de la app"
        "${COMPOSE[@]}" logs --no-color --timestamps app > "$OUT/containers.log" 2>&1 || true
        "${COMPOSE[@]}" logs --no-color --tail=200 app || true
    fi
    if [[ "${PERF_KEEP:-0}" == "1" ]]; then
        echo "==> PERF_KEEP=1: entorno en marcha en $BASE_URL"
    else
        "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    fi
    exit $status
}
trap cleanup EXIT

mkdir -p "$OUT"
echo "==> Levantando el entorno ($E2E_PROJECT)"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
"${COMPOSE[@]}" up -d --wait --wait-timeout 120

psql_db() { "${COMPOSE[@]}" exec -T db psql -U speed -d speed_breaker -v ON_ERROR_STOP=1 -Atc "$1"; }

echo "==> Seed (escala ${PERF_SCALE:-1})"
"$E2E_PYTHON" scripts/perf/seed.py --base-url "$BASE_URL" --state "$OUT/state.json" \
    --mailpit-url "http://localhost:$E2E_MAILPIT_PORT"

# Estadísticas frescas: el planificador y pg_stat_statements solo ven la medición.
psql_db "VACUUM ANALYZE" >/dev/null
psql_db "CREATE EXTENSION IF NOT EXISTS pg_stat_statements" >/dev/null
psql_db "SELECT pg_stat_statements_reset()" >/dev/null
psql_db "SELECT 'tamaño de la base: ' || pg_size_pretty(pg_database_size('speed_breaker'))"

echo "==> Medición con oha"
bench_status=0
"$E2E_PYTHON" scripts/perf/bench.py --base-url "$BASE_URL" --state "$OUT/state.json" \
    --out-md "$OUT/results.md" --out-json "$OUT/results.json" || bench_status=$?

echo "==> EXPLAIN (ANALYZE, BUFFERS)"
"$E2E_PYTHON" scripts/perf/explain.py --base-url "$BASE_URL" --state "$OUT/state.json" \
    --compose "${COMPOSE[*]}" --out "$OUT/explain.md" || echo "explain.py falló (no bloquea)"

exit "$bench_status"

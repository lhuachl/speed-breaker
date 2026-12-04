#!/usr/bin/env bash
# Cobertura de las pruebas (unitarias y de integración, contra PostgreSQL) con
# cargo-llvm-cov. Escribe en reports/coverage/:
#   - lcov.info       para editores y herramientas externas
#   - html/           informe navegable (html/index.html)
#   - coverage.json   resumen por fichero (formato llvm-cov export)
#   - summary.md      cobertura total y por área, en Markdown (resumen del job en CI)
#
# Requisitos: `cargo install --locked cargo-llvm-cov` y el componente
# `llvm-tools-preview` (rustup component add llvm-tools-preview).
# Solo informa: no hay umbral mínimo que haga fallar.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

export DATABASE_URL="${DATABASE_URL:-postgres://speed:speed@localhost:5432/speed_breaker}"
OUT_DIR="${COVERAGE_DIR:-reports/coverage}"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

echo "==> cargo llvm-cov (pruebas instrumentadas)"
cargo llvm-cov clean --workspace
cargo llvm-cov --no-report --no-fail-fast
test_status=$?

echo "==> generando informes en $OUT_DIR"
cargo llvm-cov report --lcov --output-path "$OUT_DIR/lcov.info" &&
    cargo llvm-cov report --html --output-dir "$OUT_DIR" &&
    cargo llvm-cov report --json --summary-only --output-path "$OUT_DIR/coverage.json"
report_status=$?

if (( report_status == 0 )); then
    python3 - "$OUT_DIR/coverage.json" "$test_status" >"$OUT_DIR/summary.md" <<'PY'
import json
import sys
from collections import defaultdict

data = json.load(open(sys.argv[1]))["data"][0]
test_status = int(sys.argv[2])


def pct(covered: int, count: int) -> str:
    return f"{100 * covered / count:.1f} %" if count else "—"


def area(filename: str) -> str:
    """src/modules/finance/domain.rs -> modules/finance; src/config.rs -> config."""
    parts = filename.split("/src/", 1)[-1].split("/")
    if parts[0] == "modules" and len(parts) > 2:
        return "/".join(parts[:2])
    return parts[0].removesuffix(".rs")


areas = defaultdict(lambda: [0, 0])
for f in data["files"]:
    lines = f["summary"]["lines"]
    areas[area(f["filename"])][0] += lines["covered"]
    areas[area(f["filename"])][1] += lines["count"]

t = data["totals"]
print("## Cobertura de pruebas\n")
if test_status != 0:
    print("> ⚠️ Alguna prueba falló durante la medición: la cobertura puede quedar por debajo de la real.\n")
print("| Métrica | Cubiertas | Total | % |\n|---|---:|---:|---:|")
for key, label in (("lines", "**Líneas**"), ("functions", "Funciones"), ("regions", "Regiones")):
    print(f"| {label} | {t[key]['covered']} | {t[key]['count']} | {pct(t[key]['covered'], t[key]['count'])} |")
print("\n<details><summary>Por área (líneas)</summary>\n")
print("| Área | Cubiertas | Total | % |\n|---|---:|---:|---:|")
for name, (covered, count) in sorted(areas.items()):
    print(f"| `{name}` | {covered} | {count} | {pct(covered, count)} |")
print("\n</details>\n")
print("Informe HTML y `lcov.info` en el artefacto del job (`reports/coverage/`).")
PY
    cat "$OUT_DIR/summary.md"
fi

if (( test_status != 0 || report_status != 0 )); then
    echo "Cobertura incompleta: fallaron las pruebas ($test_status) o el informe ($report_status)."
    exit 1
fi
echo "Informe de cobertura en $OUT_DIR/html/index.html"

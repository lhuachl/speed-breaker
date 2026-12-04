#!/usr/bin/env bash
# Ejecuta las verificaciones del proyecto (formato, clippy, rustdoc y pruebas) y, al
# terminar, genera automáticamente el informe en reports/tests/:
#   - latest.md / latest.json            último informe
#   - test-report-<fecha UTC>.md        histórico (se conservan los últimos 20)
#
# Cada prueba aparece agrupada por categoría según tests/categories.toml; una
# prueba sin categoría hace fallar la verificación.
#
# El código de salida es distinto de 0 si falla cualquier verificación, así que
# sirve igual en local (`make test`) que en CI.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

export DATABASE_URL="${DATABASE_URL:-postgres://speed:speed@localhost:5432/speed_breaker}"
OUT_DIR="${TEST_REPORT_DIR:-reports/tests}"
RAW_DIR="$OUT_DIR/.raw"
mkdir -p "$RAW_DIR"

started=$(date +%s)

echo "==> cargo fmt --check"
cargo fmt --check >"$RAW_DIR/fmt.log" 2>&1
fmt_status=$?

echo "==> cargo clippy --all-targets -- -D warnings"
cargo clippy --all-targets --color never -- -D warnings >"$RAW_DIR/clippy.log" 2>&1
clippy_status=$?

echo "==> cargo doc (rustdoc, avisos como errores)"
RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --color never >"$RAW_DIR/docs.log" 2>&1
docs_status=$?

echo "==> cargo test --no-fail-fast"
cargo test --no-fail-fast --color never >"$RAW_DIR/test.log" 2>&1
test_status=$?

finished=$(date +%s)

echo "==> generando informe"
python3 scripts/render_test_report.py \
    --raw-dir "$RAW_DIR" \
    --out-dir "$OUT_DIR" \
    --fmt-status "$fmt_status" \
    --clippy-status "$clippy_status" \
    --docs-status "$docs_status" \
    --test-status "$test_status" \
    --duration "$((finished - started))" \
    --require-categories
report_status=$?

if (( fmt_status != 0 || clippy_status != 0 || docs_status != 0 || test_status != 0 || report_status != 0 )); then
    echo "Verificación fallida. Detalle en $OUT_DIR/latest.md"
    exit 1
fi
echo "Todo en verde. Informe en $OUT_DIR/latest.md"

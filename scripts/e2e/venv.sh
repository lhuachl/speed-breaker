# Crea (una vez) el entorno virtual de las pruebas E2E/perf y exporta
# E2E_PYTHON. Se carga con `source`; la única dependencia es jsonschema.
ROOT="${ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
E2E_VENV="${E2E_VENV:-$ROOT/.venv-e2e}"
REQ="$ROOT/scripts/e2e/requirements.txt"

if [[ ! -x "$E2E_VENV/bin/python" ]]; then
    echo "==> Creando el entorno virtual $E2E_VENV"
    python3 -m venv "$E2E_VENV"
fi
# Reinstala solo si cambia requirements.txt.
if ! cmp -s "$REQ" "$E2E_VENV/.requirements.txt"; then
    "$E2E_VENV/bin/python" -m pip install --quiet --disable-pip-version-check -r "$REQ"
    cp "$REQ" "$E2E_VENV/.requirements.txt"
fi
export E2E_PYTHON="$E2E_VENV/bin/python"

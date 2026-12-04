#!/usr/bin/env python3
"""Avisos de RustSec ignorados: una sola fuente de verdad en `deny.toml`.

`cargo deny` lee `[advisories].ignore` directamente; `cargo audit` no tiene
fichero propio en este repositorio y recibe la misma lista como `--ignore`.

Cada entrada ignorada debe llevar `reason` con una fecha de revisión
"Revisar antes de AAAA-MM-DD". Pasada la fecha, este script falla: obliga a
volver a evaluar el aviso en lugar de olvidarlo.

    python3 scripts/advisory_ignores.py            # imprime: --ignore ID ...
    python3 scripts/advisory_ignores.py --today 2027-01-01

Solo usa la biblioteca estándar (3.11+).
"""

from __future__ import annotations

import argparse
import re
import sys
import tomllib
from datetime import date
from pathlib import Path

DENY_TOML = Path(__file__).resolve().parents[1] / "deny.toml"
REVIEW_RE = re.compile(r"Revisar antes de (\d{4}-\d{2}-\d{2})")


def ignored_advisories(deny_toml: Path, today: date) -> tuple[list[str], list[str]]:
    """Devuelve (ids ignorados, errores)."""
    with deny_toml.open("rb") as fh:
        ignores = tomllib.load(fh).get("advisories", {}).get("ignore", [])
    ids, errors = [], []
    for entry in ignores:
        if not isinstance(entry, dict) or "id" not in entry:
            errors.append(f"entrada sin `id` ni `reason`: {entry!r}")
            continue
        review = REVIEW_RE.search(entry.get("reason", ""))
        if not review:
            errors.append(f"{entry['id']}: el `reason` no incluye 'Revisar antes de AAAA-MM-DD'")
        elif date.fromisoformat(review.group(1)) < today:
            errors.append(f"{entry['id']}: la excepción caducó el {review.group(1)}; vuelve a evaluarla")
        ids.append(entry["id"])
    return ids, errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--deny-toml", type=Path, default=DENY_TOML)
    parser.add_argument("--today", type=date.fromisoformat, default=date.today())
    args = parser.parse_args()

    ids, errors = ignored_advisories(args.deny_toml, args.today)
    for error in errors:
        print(f"::error::{error}", file=sys.stderr)
    if errors:
        return 1
    print(" ".join(f"--ignore {advisory}" for advisory in ids))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

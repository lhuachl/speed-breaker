#!/usr/bin/env python3
"""Genera el informe de pruebas a partir de la salida de `scripts/test-report.sh`.

Lee los logs de `cargo fmt`, `cargo clippy` y `cargo test` y escribe:
  - <out>/latest.md y <out>/latest.json
  - <out>/test-report-<fecha UTC>.md (se conservan los últimos KEEP_REPORTS)

Cada prueba se clasifica en una categoría (seguridad, integridad, ...) según las
reglas versionadas de `tests/categories.toml`. Con `--require-categories` el
script termina con código 3 si alguna prueba queda sin categoría.

Modo auxiliar: `--classify-list <fichero>` lee la salida de
`cargo test -- --list` (stdout y stderr juntos) y muestra cuántas pruebas hay
por categoría, sin ejecutar nada (`make test-categories`).

Solo usa la biblioteca estándar de Python (3.11+, por `tomllib`).
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import re
import subprocess
import sys
import tomllib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

KEEP_REPORTS = 20
DEFAULT_CATEGORIES = Path(__file__).resolve().parents[1] / "tests" / "categories.toml"
UNCATEGORIZED = "sin-categoria"

RUNNING_RE = re.compile(r"^\s+Running (?:unittests )?(\S+)")
DOCTESTS_RE = re.compile(r"^\s+Doc-tests (\S+)")
TEST_LINE_RE = re.compile(r"^test (\S+)(?: - (.+?))? \.\.\. (ok|FAILED|ignored)")
LIST_LINE_RE = re.compile(r"^(.+): test$")
RESULT_RE = re.compile(
    r"^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; "
    r"\d+ measured; \d+ filtered out; finished in ([\d.]+)s"
)
FAILURE_HEADER_RE = re.compile(r"^---- (\S+) stdout ----$")
STATUS_ICON = {"ok": "✅", "FAILED": "❌", "ignored": "⏭️", "listed": "·"}


@dataclass
class Suite:
    name: str
    source: str = ""
    tests: dict[str, str] = field(default_factory=dict)
    passed: int = 0
    failed: int = 0
    ignored: int = 0
    seconds: float = 0.0
    finished: bool = False
    failures: dict[str, str] = field(default_factory=dict)


def suite_label(path: str) -> str:
    """`tests/identity.rs` -> `identity`, `src/lib.rs` -> `unitarias (src)`."""
    if path.startswith("src/"):
        return "unitarias (src)"
    if path.startswith("tests/"):
        return Path(path).stem
    return path


def new_suite(running: re.Match | None, doctests: re.Match | None) -> Suite:
    if running:
        return Suite(name=suite_label(running.group(1)), source=running.group(1))
    crate = doctests.group(1)
    return Suite(name=f"doc-tests ({crate})", source=f"doc-tests/{crate}")


def parse_list(log: str) -> list[Suite]:
    """Interpreta la salida de `cargo test -- --list`: las pruebas quedan con estado `listed`."""
    suites: list[Suite] = []
    current: Suite | None = None
    for line in log.splitlines():
        running = RUNNING_RE.match(line)
        doctests = DOCTESTS_RE.match(line)
        if running or doctests:
            current = new_suite(running, doctests)
            suites.append(current)
            continue
        listed = LIST_LINE_RE.match(line)
        if listed and current is not None:
            current.tests[listed.group(1)] = "listed"
    return [s for s in suites if s.tests]


def parse_tests(log: str) -> list[Suite]:
    suites: list[Suite] = []
    current: Suite | None = None
    failure_name: str | None = None
    failure_lines: list[str] = []

    def close_failure() -> None:
        nonlocal failure_name, failure_lines
        if current is not None and failure_name:
            current.failures[failure_name] = "\n".join(failure_lines).strip()
        failure_name, failure_lines = None, []

    for line in log.splitlines():
        running = RUNNING_RE.match(line)
        doctests = DOCTESTS_RE.match(line)
        if running or doctests:
            close_failure()
            current = new_suite(running, doctests)
            suites.append(current)
            continue
        if current is None:
            continue

        header = FAILURE_HEADER_RE.match(line)
        if header:
            close_failure()
            failure_name = header.group(1)
            continue
        if failure_name is not None:
            if line.strip() == "failures:" or line.startswith("test result:"):
                close_failure()
            else:
                failure_lines.append(line)
                continue

        test = TEST_LINE_RE.match(line)
        if test:
            name, suffix, status = test.groups()
            # En los doc-tests el sufijo forma parte del nombre ("src/x.rs - f (line 3)");
            # en el resto solo puede ser "should panic".
            if suffix and current.source.startswith("doc-tests/"):
                name = f"{name} - {suffix}"
            current.tests[name] = status
            continue

        result = RESULT_RE.match(line)
        if result:
            current.passed = int(result.group(2))
            current.failed = int(result.group(3))
            current.ignored = int(result.group(4))
            current.seconds = float(result.group(5))
            current.finished = True

    close_failure()
    return [s for s in suites if s.finished or s.tests]


# ----------------------------------------------------------------- categorías


class CategoryError(ValueError):
    """El fichero de categorías no es válido."""


@dataclass
class Rule:
    pattern: re.Pattern
    category: str
    tags: list[str]


@dataclass
class Categories:
    """Reglas de `tests/categories.toml`. El formato se explica en la cabecera de ese fichero."""

    order: list[str]
    titles: dict[str, str]
    rules: list[Rule]
    defaults: list[tuple[str, str]]

    @classmethod
    def load(cls, path: Path) -> Categories:
        with path.open("rb") as fh:
            raw = tomllib.load(fh)
        if raw.get("version") != 1:
            raise CategoryError(f"{path}: versión de formato no soportada: {raw.get('version')!r}")
        cats = raw.get("categories") or {}
        if not cats:
            raise CategoryError(f"{path}: no define categorías")

        def check(category: str, where: str) -> str:
            if category not in cats:
                raise CategoryError(f"{path}: {where} usa la categoría desconocida {category!r}")
            return category

        rules = []
        for i, raw_rule in enumerate(raw.get("rules", []), start=1):
            try:
                pattern = re.compile(raw_rule["pattern"])
            except re.error as exc:
                raise CategoryError(f"{path}: regla {i}: expresión regular inválida: {exc}") from exc
            tags = [check(t, f"la regla {i} (tags)") for t in raw_rule.get("tags", [])]
            rules.append(Rule(pattern, check(raw_rule["category"], f"la regla {i}"), tags))
        defaults = [
            (d["path"], check(d["category"], f"el valor por defecto {d['path']!r}"))
            for d in raw.get("defaults", [])
        ]
        return cls(
            order=list(cats),
            titles={k: v.get("title", k) for k, v in cats.items()},
            rules=rules,
            defaults=defaults,
        )

    def default_for(self, source: str) -> str | None:
        for glob, category in self.defaults:
            if fnmatch.fnmatchcase(source, glob):
                return category
        return None

    def classify(self, source: str, name: str) -> tuple[str, list[str]]:
        """Devuelve (categoría principal, etiquetas secundarias) de una prueba.

        Las reglas se evalúan en orden sobre `<fuente>::<nombre>`. La primera que
        coincide da la categoría principal (y sus `tags`); las demás que coinciden
        añaden su categoría como etiqueta. Si ninguna coincide, manda el valor por
        defecto del fichero fuente. Sin nada de eso la prueba queda `sin-categoria`.
        """
        test_id = f"{source}::{name}"
        primary: str | None = None
        tags: list[str] = []
        for rule in self.rules:
            if not rule.pattern.search(test_id):
                continue
            if primary is None:
                primary = rule.category
                tags.extend(rule.tags)
            else:
                tags.append(rule.category)
        if primary is None:
            primary = self.default_for(source) or UNCATEGORIZED
        return primary, [t for t in dict.fromkeys(tags) if t != primary]


def classify_suites(suites: list[Suite], categories: Categories) -> list[dict]:
    """Una entrada por prueba con su suite, estado, categoría y etiquetas."""
    tests = []
    for s in suites:
        for name, status in sorted(s.tests.items()):
            category, tags = categories.classify(s.source, name)
            tests.append(
                {
                    "suite": s.name,
                    "source": s.source,
                    "name": name,
                    "status": status,
                    "category": category,
                    "tags": tags,
                }
            )
    return tests


def category_summary(tests: list[dict], categories: Categories) -> list[dict]:
    order = list(categories.order)
    if any(t["category"] == UNCATEGORIZED for t in tests):
        order.append(UNCATEGORIZED)
    summary = []
    for cat in order:
        mine = [t for t in tests if t["category"] == cat]
        summary.append(
            {
                "id": cat,
                "title": categories.titles.get(cat, "Sin categoría"),
                "total": len(mine),
                "passed": sum(t["status"] == "ok" for t in mine),
                "failed": sum(t["status"] == "FAILED" for t in mine),
                "ignored": sum(t["status"] == "ignored" for t in mine),
            }
        )
    return summary


# ------------------------------------------------------------------- informe


def git(*args: str) -> str:
    try:
        return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "desconocido"


def rustc_version() -> str:
    try:
        return subprocess.run(["rustc", "--version"], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "desconocido"


def tail(text: str, lines: int = 40) -> str:
    return "\n".join(text.strip().splitlines()[-lines:])


def gate(status: int) -> str:
    return "✅ ok" if status == 0 else "❌ falla"


def render_markdown(data: dict, suites: list[Suite], logs: dict[str, str]) -> str:
    totals = data["totals"]
    out: list[str] = []
    verdict = "✅ TODO EN VERDE" if data["ok"] else "❌ HAY FALLOS"
    out.append(f"# Informe de pruebas · {verdict}\n")
    out.append("| Dato | Valor |\n|---|---|")
    out.append(f"| Fecha (UTC) | {data['generated_at']} |")
    out.append(f"| Rama | `{data['git']['branch']}` |")
    out.append(f"| Commit | `{data['git']['commit']}`{' (con cambios sin commitear)' if data['git']['dirty'] else ''} |")
    out.append(f"| Rust | {data['rustc']} |")
    out.append(f"| Duración total | {data['duration_seconds']} s |\n")

    out.append("## Verificaciones\n")
    out.append("| Verificación | Estado |\n|---|---|")
    out.append(f"| `cargo fmt --check` | {gate(data['gates']['fmt'])} |")
    out.append(f"| `cargo clippy -D warnings` | {gate(data['gates']['clippy'])} |")
    out.append(f"| `cargo doc` (rustdoc) | {gate(data['gates']['docs'])} |")
    out.append(f"| `cargo test` | {gate(data['gates']['tests'])} |")
    out.append(f"| Toda prueba tiene categoría (`tests/categories.toml`) | {gate(data['gates']['categories'])} |\n")

    out.append("## Resumen por categoría\n")
    out.append("| Categoría | Total | Pasan | Fallan | Ignoradas |\n|---|---:|---:|---:|---:|")
    for c in data["categories"]:
        mark = "❌ " if c["failed"] or c["id"] == UNCATEGORIZED else ""
        out.append(f"| {mark}{c['title']} (`{c['id']}`) | {c['total']} | {c['passed']} | {c['failed']} | {c['ignored']} |")
    out.append("")
    uncategorized = [t for t in data["tests"] if t["category"] == UNCATEGORIZED]
    if uncategorized:
        out.append("**Pruebas sin categoría.** Añade una regla o un valor por defecto en `tests/categories.toml`:\n")
        out.extend(f"- `{t['source']}` · `{t['name']}`" for t in uncategorized)
        out.append("")

    out.append("## Resumen por suite\n")
    out.append("| Suite | Pasan | Fallan | Ignoradas | Tiempo |\n|---|---:|---:|---:|---:|")
    for s in suites:
        if s.passed + s.failed + s.ignored == 0:
            continue
        mark = "❌ " if s.failed else ""
        out.append(f"| {mark}{s.name} | {s.passed} | {s.failed} | {s.ignored} | {s.seconds:.2f} s |")
    out.append(
        f"| **Total** | **{totals['passed']}** | **{totals['failed']}** | **{totals['ignored']}** | |\n"
    )

    failing = [(s, name) for s in suites for name, st in s.tests.items() if st == "FAILED"]
    if failing:
        out.append("## Pruebas fallidas\n")
        for suite, name in failing:
            detail = suite.failures.get(name, "(sin detalle en la salida)")
            out.append(f"### `{suite.name}` · `{name}`\n")
            out.append(f"```text\n{tail(detail, 30)}\n```\n")

    if data["gates"]["tests"] != 0 and not suites:
        out.append("## La compilación de las pruebas falló\n")
        out.append(f"```text\n{tail(logs['test'])}\n```\n")
    if data["gates"]["clippy"] != 0:
        out.append("## Salida de clippy\n")
        out.append(f"```text\n{tail(logs['clippy'])}\n```\n")
    if data["gates"]["docs"] != 0:
        out.append("## Salida de rustdoc\n")
        out.append(f"```text\n{tail(logs['docs'])}\n```\n")
    if data["gates"]["fmt"] != 0:
        out.append("## Archivos sin formatear\n")
        out.append(f"```text\n{tail(logs['fmt'])}\n```\n")

    out.append("## Pruebas por categoría\n")
    for c in data["categories"]:
        mine = [t for t in data["tests"] if t["category"] == c["id"]]
        if not mine:
            continue
        out.append(f"<details><summary>{c['title']} ({len(mine)} pruebas)</summary>\n")
        for t in sorted(mine, key=lambda t: (t["suite"], t["name"])):
            tags = f" · _{', '.join(t['tags'])}_" if t["tags"] else ""
            out.append(f"- {STATUS_ICON[t['status']]} `{t['suite']}` · `{t['name']}`{tags}")
        out.append("\n</details>\n")

    out.append("---\nGenerado por `scripts/test-report.sh`.")
    return "\n".join(out) + "\n"


def prune(out_dir: Path) -> None:
    reports = sorted(out_dir.glob("test-report-*.md"))
    for old in reports[:-KEEP_REPORTS]:
        old.unlink()


def classify_list(path: Path, categories: Categories) -> int:
    """Clasifica la salida de `cargo test -- --list`; código 1 si alguna prueba queda sin categoría."""
    suites = parse_list(path.read_text(encoding="utf-8", errors="replace"))
    tests = classify_suites(suites, categories)
    for c in category_summary(tests, categories):
        print(f"{c['id']:<14} {c['total']:>4}")
    print(f"{'total':<14} {len(tests):>4}")
    uncategorized = [t for t in tests if t["category"] == UNCATEGORIZED]
    for t in uncategorized:
        print(f"sin categoría: {t['source']}::{t['name']}", file=sys.stderr)
    return 1 if uncategorized else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--categories", type=Path, default=DEFAULT_CATEGORIES, help="reglas de categorías (TOML)")
    parser.add_argument("--require-categories", action="store_true", help="código 3 si hay pruebas sin categoría")
    parser.add_argument("--classify-list", type=Path, help="salida de `cargo test -- --list` a clasificar")
    parser.add_argument("--raw-dir", type=Path)
    parser.add_argument("--out-dir", type=Path)
    parser.add_argument("--fmt-status", type=int)
    parser.add_argument("--clippy-status", type=int)
    parser.add_argument("--docs-status", type=int, default=0)
    parser.add_argument("--test-status", type=int)
    parser.add_argument("--duration", type=int)
    args = parser.parse_args()

    try:
        categories = Categories.load(args.categories)
    except (OSError, tomllib.TOMLDecodeError, CategoryError, KeyError) as exc:
        print(f"Fichero de categorías inválido: {exc}", file=sys.stderr)
        return 2

    if args.classify_list:
        return classify_list(args.classify_list, categories)

    required = {
        "--raw-dir": args.raw_dir,
        "--out-dir": args.out_dir,
        "--fmt-status": args.fmt_status,
        "--clippy-status": args.clippy_status,
        "--test-status": args.test_status,
        "--duration": args.duration,
    }
    missing = [flag for flag, value in required.items() if value is None]
    if missing:
        parser.error(f"faltan argumentos: {', '.join(missing)}")

    logs = {
        name: (args.raw_dir / f"{name}.log").read_text(encoding="utf-8", errors="replace")
        if (args.raw_dir / f"{name}.log").exists()
        else ""
        for name in ("fmt", "clippy", "docs", "test")
    }
    suites = parse_tests(logs["test"])
    tests = classify_suites(suites, categories)
    uncategorized = [t for t in tests if t["category"] == UNCATEGORIZED]
    now = datetime.now(timezone.utc)

    totals = {
        "passed": sum(s.passed for s in suites),
        "failed": sum(s.failed for s in suites),
        "ignored": sum(s.ignored for s in suites),
    }
    gates = {
        "fmt": args.fmt_status,
        "clippy": args.clippy_status,
        "docs": args.docs_status,
        "tests": args.test_status,
        "categories": 1 if uncategorized else 0,
    }
    data = {
        "ok": all(v == 0 for v in gates.values()) and totals["failed"] == 0,
        "generated_at": now.strftime("%Y-%m-%d %H:%M:%S"),
        "duration_seconds": args.duration,
        "rustc": rustc_version(),
        "git": {
            "branch": git("rev-parse", "--abbrev-ref", "HEAD"),
            "commit": git("rev-parse", "--short", "HEAD"),
            "dirty": bool(git("status", "--porcelain")),
        },
        "gates": gates,
        "totals": totals,
        "categories": category_summary(tests, categories),
        "suites": [
            {
                "name": s.name,
                "passed": s.passed,
                "failed": s.failed,
                "ignored": s.ignored,
                "seconds": s.seconds,
                "failed_tests": sorted(n for n, st in s.tests.items() if st == "FAILED"),
            }
            for s in suites
        ],
        "tests": tests,
    }

    args.out_dir.mkdir(parents=True, exist_ok=True)
    markdown = render_markdown(data, suites, logs)
    stamped = args.out_dir / f"test-report-{now.strftime('%Y%m%dT%H%M%SZ')}.md"
    stamped.write_text(markdown, encoding="utf-8")
    (args.out_dir / "latest.md").write_text(markdown, encoding="utf-8")
    (args.out_dir / "latest.json").write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    prune(args.out_dir)

    print(
        f"Informe: {args.out_dir / 'latest.md'} · {totals['passed']} pasan, "
        f"{totals['failed']} fallan, {totals['ignored']} ignoradas"
    )
    if uncategorized:
        print(f"{len(uncategorized)} pruebas sin categoría: revisa tests/categories.toml", file=sys.stderr)
        if args.require_categories:
            return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

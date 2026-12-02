#!/usr/bin/env python3
"""Genera el informe de pruebas a partir de la salida de `scripts/test-report.sh`.

Lee los logs de `cargo fmt`, `cargo clippy` y `cargo test` y escribe:
  - <out>/latest.md y <out>/latest.json
  - <out>/test-report-<fecha UTC>.md (se conservan los últimos KEEP_REPORTS)

Solo usa la biblioteca estándar de Python.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

KEEP_REPORTS = 20

RUNNING_RE = re.compile(r"^\s+Running (?:unittests )?(\S+)")
DOCTESTS_RE = re.compile(r"^\s+Doc-tests (\S+)")
TEST_LINE_RE = re.compile(r"^test (\S+)(?: - \S+)? \.\.\. (ok|FAILED|ignored)")
RESULT_RE = re.compile(
    r"^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; "
    r"\d+ measured; \d+ filtered out; finished in ([\d.]+)s"
)
FAILURE_HEADER_RE = re.compile(r"^---- (\S+) stdout ----$")


@dataclass
class Suite:
    name: str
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
            name = suite_label(running.group(1)) if running else f"doc-tests ({doctests.group(1)})"
            current = Suite(name=name)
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
            current.tests[test.group(1)] = test.group(2)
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
    out.append(f"| `cargo test` | {gate(data['gates']['tests'])} |\n")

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

    out.append("## Detalle de pruebas\n")
    for s in suites:
        if not s.tests:
            continue
        out.append(f"<details><summary>{s.name} ({len(s.tests)} pruebas)</summary>\n")
        for name, status in sorted(s.tests.items()):
            icon = {"ok": "✅", "FAILED": "❌", "ignored": "⏭️"}[status]
            out.append(f"- {icon} `{name}`")
        out.append("\n</details>\n")

    out.append("---\nGenerado por `scripts/test-report.sh`.")
    return "\n".join(out) + "\n"


def prune(out_dir: Path) -> None:
    reports = sorted(out_dir.glob("test-report-*.md"))
    for old in reports[:-KEEP_REPORTS]:
        old.unlink()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw-dir", required=True, type=Path)
    parser.add_argument("--out-dir", required=True, type=Path)
    parser.add_argument("--fmt-status", required=True, type=int)
    parser.add_argument("--clippy-status", required=True, type=int)
    parser.add_argument("--docs-status", type=int, default=0)
    parser.add_argument("--test-status", required=True, type=int)
    parser.add_argument("--duration", required=True, type=int)
    args = parser.parse_args()

    logs = {
        name: (args.raw_dir / f"{name}.log").read_text(encoding="utf-8", errors="replace")
        if (args.raw_dir / f"{name}.log").exists()
        else ""
        for name in ("fmt", "clippy", "docs", "test")
    }
    suites = parse_tests(logs["test"])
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
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

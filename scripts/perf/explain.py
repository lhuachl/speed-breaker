#!/usr/bin/env python3
"""Captura `EXPLAIN (ANALYZE, BUFFERS)` de las consultas reales de cada
endpoint medido, sin tocar el código de la aplicación:

1. PostgreSQL arranca con `auto_explain` y `pg_stat_statements` precargados
   (scripts/perf/compose.perf.yml), con auto_explain apagado.
2. Se activa en caliente (`ALTER SYSTEM` + `pg_reload_conf()`): registra el
   plan con ANALYZE y BUFFERS de toda sentencia que tarde más de --min-ms.
3. Se llama una vez a cada endpoint, separando cada uno con una marca en el log.
4. Se apaga y se extraen del log de PostgreSQL los planes de cada endpoint.

También vuelca el top de pg_stat_statements (tiempo medio) de toda la prueba.
Escribe reports/perf/explain.md.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "e2e"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from bench import endpoints  # noqa: E402
from client import API_PREFIX, Client  # noqa: E402

MARK = "perf-marker:"


def psql(compose: list[str], sql: str) -> str:
    out = subprocess.run([*compose, "exec", "-T", "db", "psql", "-U", "speed", "-d", "speed_breaker",
                          "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
                         check=True, capture_output=True, text=True)
    return out.stdout


def set_auto_explain(compose: list[str], min_ms: int | None) -> None:
    if min_ms is None:
        stmts = ["ALTER SYSTEM RESET auto_explain.log_min_duration"]
    else:
        stmts = [f"ALTER SYSTEM SET auto_explain.log_min_duration = '{int(min_ms)}ms'",
                 "ALTER SYSTEM SET auto_explain.log_analyze = on",
                 "ALTER SYSTEM SET auto_explain.log_buffers = on",
                 "ALTER SYSTEM SET auto_explain.log_timing = on",
                 "ALTER SYSTEM SET auto_explain.log_format = 'text'"]
    for s in stmts:
        psql(compose, s)
    psql(compose, "SELECT pg_reload_conf()")
    time.sleep(1)  # los backends del pool releen la configuración al recibir SIGHUP


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base-url", default=os.environ.get("PERF_BASE_URL", "http://localhost:8097"))
    ap.add_argument("--state", default=os.environ.get("PERF_STATE", "reports/perf/state.json"))
    ap.add_argument("--compose", default="docker compose -f scripts/e2e/compose.yml -f scripts/perf/compose.perf.yml",
                    help="comando compose del entorno de perf")
    ap.add_argument("--min-ms", type=int, default=int(os.environ.get("PERF_EXPLAIN_MIN_MS", "5")))
    ap.add_argument("--out", default="reports/perf/explain.md")
    args = ap.parse_args()
    compose = args.compose.split()

    state = json.loads(Path(args.state).read_text(encoding="utf-8"))
    http = Client(args.base_url)
    token = http.request("POST", API_PREFIX + "/auth/login",
                         {"email": state["email"], "password": state["password"]}).body["tokens"]["access_token"]

    # Con zona explícita: sin ella, docker interpreta la hora como local.
    since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 1))
    set_auto_explain(compose, args.min_ms)
    try:
        for name, path in endpoints(state):
            psql(compose, f"DO $$ BEGIN RAISE LOG '{MARK} {name}'; END $$")
            http.request("GET", path, token=token)
        psql(compose, f"DO $$ BEGIN RAISE LOG '{MARK} end'; END $$")
    finally:
        set_auto_explain(compose, None)

    logs = subprocess.run([*compose, "logs", "--no-color", "--no-log-prefix", "--since", since, "db"],
                          check=True, capture_output=True, text=True).stdout
    plans = parse_plans(logs)
    top = psql(compose, """
        SELECT round(mean_exec_time::numeric, 2) || ' ms | ' || calls || ' | '
               || round(shared_blks_hit + shared_blks_read) || ' | '
               || regexp_replace(left(query, 220), '\\s+', ' ', 'g')
        FROM pg_stat_statements
        WHERE query NOT ILIKE '%pg_stat_statements%' AND calls > 5
        ORDER BY mean_exec_time DESC LIMIT 12""")

    lines = ["## EXPLAIN (ANALYZE, BUFFERS) por endpoint", "",
             f"Sentencias de más de {args.min_ms} ms en una llamada a cada endpoint, con los datos del seed.", ""]
    for name, _ in endpoints(state):
        found = sorted(plans.get(name, []), key=lambda p: -p[0])
        if not found:
            lines += [f"### {name}", "", f"Ninguna sentencia superó {args.min_ms} ms.", ""]
            continue
        lines += [f"### {name}", ""]
        for dur, plan in found[:2]:
            lines += [f"Duración: {dur:.1f} ms", "", "```", plan.strip(), "```", ""]
    lines += ["## pg_stat_statements: consultas con mayor tiempo medio (toda la prueba)", "",
              "| media | llamadas | bloques | consulta |", "|--:|--:|--:|---|"]
    for row in filter(None, top.splitlines()):
        parts = row.split(" | ", 3)
        if len(parts) == 4:
            lines.append(f"| {parts[0]} | {parts[1]} | {parts[2]} | `{parts[3].replace('|', '/')}` |")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"planes: {sum(len(v) for v in plans.values())} en {len(plans)} endpoints -> {out}")
    return 0


def parse_plans(logs: str) -> dict[str, list[tuple[float, str]]]:
    """Agrupa los planes de auto_explain por la última marca vista."""
    current: str | None = None
    plans: dict[str, list[tuple[float, str]]] = {}
    block: list[str] = []
    duration = 0.0

    def flush() -> None:
        nonlocal block
        if current and block:
            plans.setdefault(current, []).append((duration, "\n".join(block)))
        block = []

    for line in logs.splitlines():
        if MARK in line:
            # La marca sale dos veces (LOG y el STATEMENT del DO): solo cuenta la de LOG.
            m = re.search(rf"LOG:\s+{MARK} (\w+)", line)
            if m:
                flush()
                current = None if m.group(1) == "end" else m.group(1)
            continue
        d = re.search(r"LOG:\s+duration: ([\d.]+) ms\s+plan:", line)
        if d:
            flush()
            duration = float(d.group(1))
            block = []
            continue
        if re.search(r"\b(LOG|STATEMENT|ERROR|WARNING|DETAIL):", line):
            flush()
            continue
        if current is not None and (line.startswith(("\t", " ")) or block):
            if line.strip():
                block.append(line.rstrip())
    flush()
    return plans


if __name__ == "__main__":
    sys.exit(main())

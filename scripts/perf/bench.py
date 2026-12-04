#!/usr/bin/env python3
"""Mide la latencia de los endpoints pesados con `oha` sobre el workspace
sembrado por seed.py y compara el p95 con scripts/perf/thresholds.json.

Salida:
  - tabla markdown (p50/p95/p99, rps, errores, límite) en --out-md y, si
    existe, en $GITHUB_STEP_SUMMARY;
  - resultados completos en --out-json.
Sale con 1 si algún p95 supera su umbral o hay respuestas que no son 2xx.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "e2e"))

from client import API_PREFIX, Client, wait_ready  # noqa: E402

HERE = Path(__file__).resolve().parent


def endpoints(state: dict[str, Any]) -> list[tuple[str, str]]:
    """(nombre estable, ruta con query) de cada endpoint medido."""
    ws = state["workspace_id"]
    W, F = f"{API_PREFIX}/workspaces/{ws}", f"{API_PREFIX}/workspaces/{ws}/finance"
    return [
        ("accounts_list", f"{F}/accounts?limit=100"),
        ("net_worth", f"{F}/net-worth?target=USD"),
        ("cashflow_year", f"{F}/cashflow?from=2025-01-01T00:00:00Z&to=2026-01-01T00:00:00Z"),
        ("budget_status", f"{F}/budgets/{state['budget_id']}/status?at=2026-06-15T00:00:00Z"),
        ("transactions_page", f"{F}/transactions?limit=50"),
        ("transactions_by_account", f"{F}/transactions?limit=50&account_id={state['busy_account']}"),
        # La ventana de horas admite como mucho 366 días.
        ("project_economics_year", f"{W}/analytics/projects/{state['busy_project']}/economics"
                                   "?from=2025-01-01&to=2025-12-31"),
        ("time_summary_year", f"{W}/time/summary?from=2025-01-01&to=2025-12-31"),
        ("time_entries_page", f"{W}/time/entries?limit=50"),
        ("search", f"{W}/search?q={state['search_term']}"),
        ("backlinks_transaction", f"{W}/backlinks?type=finance_transaction&id={state['hot_transaction']}"),
        ("backlinks_page", f"{W}/pages/{state['hub_page']}/backlinks"),
        ("projects_page", f"{W}/projects?limit=50"),
    ]


def run_oha(oha: str, url: str, token: str, duration: str, conns: int) -> dict[str, Any]:
    auth = ["-H", f"Authorization: Bearer {token}"]
    # Calentamiento: conexiones del pool y caché de PostgreSQL.
    subprocess.run([oha, "--no-tui", "--output-format", "quiet", "-n", "20", "-c", "2", *auth, url], check=True)
    out = subprocess.run(
        [oha, "--no-tui", "--output-format", "json", "-z", duration, "-c", str(conns), *auth, url],
        check=True, capture_output=True, text=True,
    )
    return json.loads(out.stdout)


def summarize(raw: dict[str, Any]) -> dict[str, Any]:
    pct = raw.get("latencyPercentiles", {})
    codes = {str(k): int(v) for k, v in (raw.get("statusCodeDistribution") or {}).items()}
    # Las peticiones en vuelo al acabar `-z` salen como "aborted due to deadline": no son errores.
    transport = sum(int(v) for k, v in (raw.get("errorDistribution") or {}).items()
                    if "aborted due to deadline" not in k)
    non_2xx = sum(v for k, v in codes.items() if not k.startswith("2"))
    ms = lambda s: round((s or 0.0) * 1000, 1)  # noqa: E731 - oha da segundos
    return {
        "requests": sum(codes.values()) + transport,
        "p50_ms": ms(pct.get("p50")),
        "p95_ms": ms(pct.get("p95")),
        "p99_ms": ms(pct.get("p99")),
        "rps": round(raw.get("summary", {}).get("requestsPerSec") or 0.0, 1),
        "errors": non_2xx + transport,
        "status_codes": codes,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base-url", default=os.environ.get("PERF_BASE_URL", "http://localhost:8097"))
    ap.add_argument("--state", default=os.environ.get("PERF_STATE", "reports/perf/state.json"))
    ap.add_argument("--thresholds", default=str(HERE / "thresholds.json"))
    ap.add_argument("--duration", default=os.environ.get("PERF_DURATION", "10s"))
    ap.add_argument("--connections", type=int, default=int(os.environ.get("PERF_CONNECTIONS", "8")))
    ap.add_argument("--oha", default=os.environ.get("OHA", "oha"))
    ap.add_argument("--only", help="lista de endpoints separados por comas")
    ap.add_argument("--out-md", default="reports/perf/results.md")
    ap.add_argument("--out-json", default="reports/perf/results.json")
    args = ap.parse_args()

    oha = shutil.which(args.oha) or args.oha
    if not Path(oha).exists():
        print(f"oha no encontrado ({args.oha}); instálalo o usa OHA=/ruta/oha", file=sys.stderr)
        return 2
    state = json.loads(Path(args.state).read_text(encoding="utf-8"))
    thresholds = json.loads(Path(args.thresholds).read_text(encoding="utf-8"))
    limits: dict[str, float] = thresholds["p95_ms"]

    wait_ready(args.base_url, 60)
    http = Client(args.base_url)
    login = http.request("POST", API_PREFIX + "/auth/login", {"email": state["email"], "password": state["password"]})
    if login.status != 200:
        print(f"login -> {login.status}: {login.raw[:200]!r}", file=sys.stderr)
        return 1
    token = login.body["tokens"]["access_token"]

    selected = endpoints(state)
    if args.only:
        wanted = set(args.only.split(","))
        selected = [e for e in selected if e[0] in wanted]

    results: list[dict[str, Any]] = []
    for name, path in selected:
        probe = http.request("GET", path, token=token)
        if probe.status != 200:
            print(f"{name}: GET {path} -> {probe.status}: {probe.raw[:200]!r}", file=sys.stderr)
        raw = run_oha(oha, args.base_url.rstrip("/") + path, token, args.duration, args.connections)
        row = {"endpoint": name, "path": path.split("?")[0].replace(state["workspace_id"], "{ws}"),
               "bytes": len(probe.raw), **summarize(raw)}
        limit = limits.get(name, thresholds.get("default_p95_ms"))
        row["p95_limit_ms"] = limit
        row["ok"] = row["errors"] == 0 and (limit is None or row["p95_ms"] <= limit)
        results.append(row)
        print(f"{name:26s} p50 {row['p50_ms']:8.1f}  p95 {row['p95_ms']:8.1f}  p99 {row['p99_ms']:8.1f} ms  "
              f"{row['rps']:8.1f} rps  err {row['errors']}  {'ok' if row['ok'] else 'FALLO'}", flush=True)

    md = render_markdown(results, state, args)
    for out, content in ((args.out_md, md), (args.out_json, json.dumps(
            {"volumes": state.get("volumes"), "duration": args.duration, "connections": args.connections,
             "results": results}, indent=2))):
        Path(out).parent.mkdir(parents=True, exist_ok=True)
        Path(out).write_text(content + "\n", encoding="utf-8")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(md + "\n")
    print(f"\n{md}")
    return 0 if all(r["ok"] for r in results) else 1


def render_markdown(results: list[dict[str, Any]], state: dict[str, Any], args: argparse.Namespace) -> str:
    vols = ", ".join(f"{k} {v:,}".replace(",", ".") for k, v in (state.get("volumes") or {}).items())
    lines = [
        "## Rendimiento (oha)",
        "",
        f"`{args.connections}` conexiones, `{args.duration}` por endpoint. Volumen: {vols}.",
        "",
        "| Endpoint | Ruta | p50 ms | p95 ms | p99 ms | rps | Errores | Límite p95 | |",
        "|---|---|--:|--:|--:|--:|--:|--:|---|",
    ]
    for r in results:
        lines.append(
            f"| {r['endpoint']} | `{r['path']}` | {r['p50_ms']} | {r['p95_ms']} | {r['p99_ms']} | {r['rps']} | "
            f"{r['errors']} | {r['p95_limit_ms']} | {'✅' if r['ok'] else '❌'} |"
        )
    failed = [r["endpoint"] for r in results if not r["ok"]]
    lines += ["", f"**Resultado:** {'todos dentro del umbral' if not failed else 'superan el umbral: ' + ', '.join(failed)}"]
    return "\n".join(lines)


if __name__ == "__main__":
    sys.exit(main())

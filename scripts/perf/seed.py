#!/usr/bin/env python3
"""Seed de volumen realista para las pruebas de rendimiento.

Crea, **a través de la API** (mismas validaciones, mismo ledger de doble
entrada, mismos índices de búsqueda y enlaces que en producción), un workspace
con tres años de historia:

    20 cuentas en 3 divisas (USD, BOB, EUR), 30 categorías, tipos de cambio
    mensuales, 20 presupuestos, ~50k transacciones (ingresos, gastos,
    transferencias, cambios y reversos), 200 proyectos, 5k tareas, 30k entradas
    de tiempo, 2k páginas con 50k bloques (texto buscable y menciones).

Se hace por API y no por SQL para no duplicar las reglas del ledger: una
semilla por SQL se desincronizaría del esquema en silencio. Es más lento
(minutos), pero se paraleliza con hilos.

`--scale` multiplica todos los volúmenes (0.1 para una prueba rápida).
Escribe el estado (ids "calientes" que usa bench.py) en --state.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Iterable

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "e2e"))

from client import API_PREFIX, Client, mailpit_token, wait_ready  # noqa: E402

PASSWORD = "perf password 0123456789"
CURRENCIES = ("USD", "BOB", "EUR")
END = datetime(2026, 11, 30, 23, 0, tzinfo=UTC)
START = END - timedelta(days=3 * 365)
WORDS = (
    "presupuesto ahorro viaje factura cliente proyecto reunión diseño informe banco "
    "inversión alquiler comida transporte salud educación regalo impuestos meta mes "
    "semana revisar pagar cobrar planificar hogar coche seguro tarjeta préstamo nómina "
    "proveedor contrato entrega sprint backlog idea nota resumen objetivo riesgo hito"
).split()


class Seeder:
    def __init__(self, base_url: str, mailpit_url: str, scale: float, workers: int, rng_seed: int) -> None:
        self.mailpit_url = mailpit_url
        self.http = Client(base_url, timeout=60)
        self.scale = scale
        self.workers = workers
        self.rng = random.Random(rng_seed)
        self._token_lock = threading.Lock()
        self._token_at = 0.0
        self.token = ""
        self.refresh = ""
        self.errors = 0
        self.requests = 0
        self._count_lock = threading.Lock()

    # -------------------------------------------------------------- http
    def n(self, full: int) -> int:
        return max(1, round(full * self.scale))

    def _auth(self) -> str:
        # Access token de 15 min por defecto: se renueva cada 10 min.
        with self._token_lock:
            if time.monotonic() - self._token_at > 600:
                r = self.http.request("POST", API_PREFIX + "/auth/refresh", {"refresh_token": self.refresh})
                if r.status != 200:
                    raise RuntimeError(f"refresh failed: {r.status} {r.raw[:200]!r}")
                self.token, self.refresh = r.body["access_token"], r.body["refresh_token"]
                self._token_at = time.monotonic()
            return self.token

    def call(self, method: str, path: str, body: Any = None, expect: int = 201, **kw: Any) -> Any:
        r = self.http.request(method, API_PREFIX + path, body, token=self._auth(), **kw)
        with self._count_lock:
            self.requests += 1
        if r.status != expect:
            with self._count_lock:
                self.errors += 1
            raise RuntimeError(f"{method} {path} -> {r.status}: {r.raw[:300]!r}")
        return r.body

    def parallel(self, label: str, items: Iterable[Any], fn: Callable[[Any], Any]) -> list[Any]:
        items = list(items)
        started = time.monotonic()
        done = 0
        results: list[Any] = [None] * len(items)
        lock = threading.Lock()

        def run(i_item: tuple[int, Any]) -> None:
            nonlocal done
            i, item = i_item
            results[i] = fn(item)
            with lock:
                done += 1
                if done % 5000 == 0:
                    print(f"      {label}: {done}/{len(items)}", flush=True)

        with ThreadPoolExecutor(self.workers) as pool:
            for _ in pool.map(run, enumerate(items)):
                pass
        secs = time.monotonic() - started
        print(f"  {label}: {len(items)} en {secs:.1f}s ({len(items) / max(secs, 1e-9):.0f}/s)", flush=True)
        return results

    # ----------------------------------------------------------- helpers
    def when(self) -> datetime:
        return START + timedelta(seconds=self.rng.uniform(0, (END - START).total_seconds()))

    def text(self, words: int) -> str:
        return " ".join(self.rng.choice(WORDS) for _ in range(words))

    @staticmethod
    def iso(ts: datetime) -> str:
        return ts.strftime("%Y-%m-%dT%H:%M:%SZ")

    # -------------------------------------------------------------- seed
    def run(self) -> dict[str, Any]:
        email = f"perf-{uuid.uuid4().hex[:8]}@example.com"
        r = self.http.request("POST", API_PREFIX + "/auth/register",
                              {"email": email, "password": PASSWORD, "display_name": "Perf"})
        if r.status != 202:
            raise RuntimeError(f"register -> {r.status}: {r.raw[:300]!r}")
        # Como una persona: abre el enlace de verificación que llega a Mailpit.
        link_token = mailpit_token(self.mailpit_url, email, "/verificar?")
        r = self.http.request("POST", API_PREFIX + "/auth/verify-email", {"token": link_token})
        if r.status != 200:
            raise RuntimeError(f"verify-email -> {r.status}: {r.raw[:300]!r}")
        self.token, self.refresh = r.body["tokens"]["access_token"], r.body["tokens"]["refresh_token"]
        self._token_at = time.monotonic()
        ws = self.call("POST", "/workspaces", {"name": "Perf"})["id"]
        F, W = f"/workspaces/{ws}/finance", f"/workspaces/{ws}"
        rng = self.rng
        state: dict[str, Any] = {"email": email, "password": PASSWORD, "workspace_id": ws}
        t0 = time.monotonic()

        # --- catálogo -------------------------------------------------
        print("Finanzas", flush=True)
        n_accounts = 20
        accounts = []
        for i in range(n_accounts):
            cur = CURRENCIES[i % 3]
            opening = {"USD": "25000.00", "BOB": "150000.00", "EUR": "20000.00"}[cur]
            a = self.call("POST", f"{F}/accounts",
                          {"name": f"Cuenta {i:02d} {cur}", "kind": rng.choice(["bank", "cash", "card", "savings"]),
                           "currency": cur, "opening_balance": opening, "opened_at": self.iso(START)})
            accounts.append(a)
        by_cur = {c: [a for a in accounts if a["currency"] == c] for c in CURRENCIES}
        cats_exp = [self.call("POST", f"{F}/categories", {"name": f"Gasto {i:02d}", "kind": "expense"})["id"]
                    for i in range(20)]
        cats_inc = [self.call("POST", f"{F}/categories", {"name": f"Ingreso {i:02d}", "kind": "income"})["id"]
                    for i in range(10)]
        months = [START.replace(day=1) + timedelta(days=31 * k) for k in range(37)]
        rates = [(q, base_rate, m) for q, base_rate in (("BOB", 6.96), ("EUR", 0.92)) for m in months]
        for q, base_rate, m in rates:
            self.call("POST", f"{F}/exchange-rates",
                      {"base": "USD", "quote": q, "rate": f"{base_rate * rng.uniform(0.97, 1.03):.6f}",
                       "valid_at": self.iso(m.replace(day=1, hour=0, minute=0, second=0))})
        budgets = []
        for i, cat in enumerate(cats_exp):
            budgets.append(self.call("POST", f"{F}/budgets",
                                     {"category_id": cat, "period": "monthly", "currency": CURRENCIES[i % 3],
                                      "amount": "2500.00"})["id"])
        state.update(accounts=[a["id"] for a in accounts], budget_id=budgets[0],
                     busy_account=by_cur["USD"][0]["id"])

        # --- transacciones -------------------------------------------
        n_tx = self.n(50_000)
        n_reversals = max(1, n_tx // 100)
        plan: list[tuple[str, dict[str, Any]]] = []
        for _ in range(n_tx - n_reversals):
            roll = rng.random()
            ts = self.iso(self.when())
            if roll < 0.60:
                cur_i = rng.randrange(3)
                acc = rng.choice(by_cur[CURRENCIES[cur_i]])
                # Gastos de las 20 categorías; el presupuesto i va en la divisa i % 3.
                cat = rng.choice([c for j, c in enumerate(cats_exp) if j % 3 == cur_i])
                plan.append(("/transactions", {"kind": "expense", "account_id": acc["id"],
                                               "amount": f"{rng.uniform(2, 400):.2f}", "category_id": cat,
                                               "occurred_at": ts, "description": self.text(3),
                                               "tags": rng.sample(WORDS, 2)}))
            elif roll < 0.85:
                acc = rng.choice(accounts)
                plan.append(("/transactions", {"kind": "income", "account_id": acc["id"],
                                               "amount": f"{rng.uniform(50, 3000):.2f}",
                                               "category_id": rng.choice(cats_inc), "occurred_at": ts,
                                               "description": self.text(3)}))
            elif roll < 0.95:
                cur = rng.choice(CURRENCIES)
                a, b = rng.sample(by_cur[cur], 2)
                plan.append(("/transfers", {"from_account_id": a["id"], "to_account_id": b["id"],
                                            "amount": f"{rng.uniform(10, 1000):.2f}", "occurred_at": ts}))
            else:
                a = rng.choice(by_cur["USD"])
                q = rng.choice(["BOB", "EUR"])
                b = rng.choice(by_cur[q])
                plan.append(("/exchanges", {"from_account_id": a["id"], "to_account_id": b["id"],
                                            "from_amount": f"{rng.uniform(10, 500):.2f}",
                                            "fx_rate": "6.96" if q == "BOB" else "0.92", "occurred_at": ts}))
        created = self.parallel("transacciones", plan, lambda p: self.call("POST", F + p[0], p[1]))
        incomes_expenses = [t for t in created if t["kind"] in ("income", "expense")]
        to_reverse = rng.sample(incomes_expenses, min(n_reversals, len(incomes_expenses)))
        self.parallel("reversos", to_reverse,
                      lambda t: self.call("POST", f"{F}/transactions/{t['id']}/reverse", {}))
        reversed_ids = {t["id"] for t in to_reverse}

        # --- proyectos, tareas, tiempo --------------------------------
        print("Productividad", flush=True)
        n_projects = self.n(200)
        projects = self.parallel(
            "proyectos", range(n_projects),
            lambda i: self.call("POST", f"{W}/projects",
                                {"name": f"Proyecto {i:03d}",
                                 "hourly_rate": {"amount": f"{20 + i % 60}.00", "currency": CURRENCIES[i % 3]}}))
        busy = projects[0]["id"]
        n_tasks = self.n(5_000)
        task_plan = [(projects[i % n_projects]["id"], i) for i in range(n_tasks)]
        tasks = self.parallel(
            "tareas", task_plan,
            lambda p: self.call("POST", f"{W}/projects/{p[0]}/tasks",
                                {"title": f"Tarea {p[1]} {self.text(3)}",
                                 "priority": rng.choice(["low", "medium", "high"])}))
        tasks_by_project: dict[str, list[str]] = {}
        for t in tasks:
            tasks_by_project.setdefault(t["project_id"], []).append(t["id"])

        n_entries = self.n(30_000)
        entry_plan = []
        for i in range(n_entries):
            # El 10 % de las horas va al proyecto "ocupado"; el resto se reparte.
            pid = busy if i % 10 == 0 else projects[rng.randrange(n_projects)]["id"]
            start = self.when().replace(second=0)
            entry_plan.append({"project_id": pid,
                               "task_id": rng.choice(tasks_by_project.get(pid, [None])),
                               "started_at": self.iso(start),
                               "stopped_at": self.iso(start + timedelta(minutes=rng.randint(15, 180))),
                               "billable": rng.random() < 0.7, "note": self.text(4)})
        self.parallel("entradas de tiempo", entry_plan, lambda e: self.call("POST", f"{W}/time/entries", e))

        # Vínculos proyecto <-> transacción: el proyecto ocupado concentra 500.
        linkable = [t for t in incomes_expenses if t["id"] not in reversed_ids]
        rng.shuffle(linkable)
        n_links = min(len(linkable), self.n(2_000))
        link_plan = [(busy if i < n_links // 4 else projects[rng.randrange(n_projects)]["id"], linkable[i]["id"])
                     for i in range(n_links)]
        self.parallel("vínculos a proyectos", link_plan,
                      lambda p: self.call("POST", f"{W}/projects/{p[0]}/transactions", {"transaction_id": p[1]}))

        # --- páginas y bloques ---------------------------------------
        print("Páginas", flush=True)
        n_pages = self.n(2_000)
        hub = self.call("POST", f"{W}/pages", {"title": "Índice general"})["id"]
        roots = [self.call("POST", f"{W}/pages", {"title": f"Área {i}"})["id"] for i in range(20)]
        pages = self.parallel(
            "páginas", range(n_pages - 21),
            lambda i: self.call("POST", f"{W}/pages",
                                {"title": f"{self.text(3).capitalize()} {i}", "parent_id": rng.choice(roots)}))
        page_ids = [hub, *roots, *(p["id"] for p in pages)]
        hot_tx = linkable[0]["id"] if linkable else created[0]["id"]
        blocks_per_page = max(1, round(self.n(50_000) / len(page_ids)))

        def fill(page_id: str) -> None:
            ops: list[dict[str, Any]] = [{"op": "insert", "type": "heading_2",
                                          "content": {"text": self.text(4)}}]
            # Cada página menciona el índice y la transacción "caliente": backlinks densos.
            if page_id != hub:
                ops.append({"op": "insert", "type": "mention",
                            "content": {"target_type": "page", "target_id": hub}})
                ops.append({"op": "insert", "type": "mention",
                            "content": {"target_type": "finance_transaction", "target_id": hot_tx}})
            while len(ops) < blocks_per_page:
                ops.append({"op": "insert", "type": rng.choice(["paragraph", "paragraph", "checklist", "bulleted_list"]),
                            "content": {"text": self.text(rng.randint(8, 40))}})
            for i in range(0, len(ops), 200):
                self.call("PATCH", f"{W}/pages/{page_id}/blocks", {"operations": ops[i:i + 200]}, expect=200)

        self.parallel("bloques (por página)", page_ids, fill)

        state.update(busy_project=busy, hub_page=hub, hot_transaction=hot_tx,
                     search_term="presupuesto",
                     volumes={"accounts": n_accounts, "categories": 30, "exchange_rates": len(rates),
                              "budgets": len(budgets), "transactions": len(created) + len(to_reverse),
                              "projects": n_projects, "tasks": n_tasks, "time_entries": n_entries,
                              "project_links": n_links, "pages": len(page_ids),
                              "blocks": blocks_per_page * len(page_ids) - 2},
                     seed_seconds=round(time.monotonic() - t0, 1), requests=self.requests)
        return state


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base-url", default=os.environ.get("PERF_BASE_URL", "http://localhost:8097"))
    ap.add_argument("--mailpit-url",
                    default=os.environ.get("PERF_MAILPIT_URL", "http://localhost:58025"),
                    help="Mailpit del que se lee el enlace de verificación del usuario")
    ap.add_argument("--scale", type=float, default=float(os.environ.get("PERF_SCALE", "1")))
    ap.add_argument("--workers", type=int, default=int(os.environ.get("PERF_SEED_WORKERS", "16")))
    ap.add_argument("--seed", type=int, default=20261203, help="semilla aleatoria (reproducible)")
    ap.add_argument("--state", default=os.environ.get("PERF_STATE", "reports/perf/state.json"))
    args = ap.parse_args()

    wait_ready(args.base_url, 120)
    seeder = Seeder(args.base_url, args.mailpit_url, args.scale, args.workers, args.seed)
    state = seeder.run()
    path = Path(args.state)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    print(f"Seed listo en {state['seed_seconds']}s ({state['requests']} peticiones): "
          + ", ".join(f"{k}={v}" for k, v in state["volumes"].items()))
    print(f"estado: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

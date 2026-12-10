#!/usr/bin/env python3
"""Smoke test E2E + verificación de contrato contra una instancia en marcha.

Recorre los flujos principales (identidad, finanzas, proyectos, tiempo, páginas,
analytics, aislamiento entre usuarios y sobre de error), comprueba las cifras de
negocio (saldos, neto, neto por hora...) y valida **cada** respuesta JSON contra
el contrato OpenAPI que sirve la propia instancia.

Uso:
    python3 scripts/e2e/smoke.py --base-url http://localhost:8097 \
        [--mailpit-url http://localhost:8025]

Variables equivalentes: E2E_BASE_URL, E2E_MAILPIT_URL. Sin Mailpit se omite el
flujo de invitaciones. Sale con 1 si falla un paso o hay desajustes de contrato.
"""

from __future__ import annotations

import argparse
import calendar
import json
import os
import re
import sys
import time
import traceback
import urllib.parse
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from client import API_PREFIX, Client, Response, wait_ready  # noqa: E402
from contract import ContractChecker  # noqa: E402

PASSWORD = "correct horse battery staple"
# Fechas fijas fuera de "hoy": las ventanas de economía y de horas no ven el
# temporizador que se arranca y se para durante la prueba.
DAY = "2026-01-15"
DAY_TS = f"{DAY}T10:00:00Z"


class StepFailed(AssertionError):
    """Una comprobación de negocio falló."""


class Smoke:
    def __init__(self, base_url: str, mailpit_url: str | None, verbose: bool) -> None:
        self.base_url = base_url.rstrip("/")
        self.mailpit_url = mailpit_url.rstrip("/") if mailpit_url else None
        self.verbose = verbose
        self.contract: ContractChecker | None = None
        self.http = Client(self.base_url, on_response=self._on_response)
        self.passed = 0
        self.skipped: list[str] = []
        self.run_id = uuid.uuid4().hex[:8]

    # ----------------------------------------------------------- utilidades
    def _on_response(self, r: Response) -> None:
        if self.contract is not None and r.path.startswith(API_PREFIX + "/"):
            self.contract.check(r.method, r.path, r.status, r.body, is_json=r.is_json)
        if self.verbose:
            print(f"      {r.method} {r.path} -> {r.status}")

    def call(self, method: str, path: str, body: Any = None, *, expect: int, **kw: Any) -> Any:
        r = self.http.request(method, API_PREFIX + path, body, **kw)
        if r.status != expect:
            raise StepFailed(
                f"{method} {path}: expected HTTP {expect}, got {r.status}\n"
                f"      body: {r.raw[:600].decode(errors='replace')}"
            )
        return r.body

    def raw(self, method: str, path: str, body: Any = None, **kw: Any) -> Response:
        return self.http.request(method, API_PREFIX + path, body, **kw)

    def eq(self, label: str, actual: Any, expected: Any) -> None:
        if actual != expected:
            raise StepFailed(f"{label}: expected {expected!r}, got {actual!r}")

    def money(self, label: str, actual: Any, expected: str) -> None:
        """Importes decimales en cadena: se exige también la escala ("1320.00")."""
        if not isinstance(actual, str):
            raise StepFailed(f"{label}: expected a decimal string, got {actual!r}")
        if actual != expected or Decimal(actual) != Decimal(expected):
            raise StepFailed(f"{label}: expected {expected}, got {actual}")

    def ok(self, label: str, cond: bool, detail: Any = "") -> None:
        if not cond:
            raise StepFailed(f"{label} {detail}".rstrip())

    def step(self, name: str, fn: Any) -> None:
        started = time.monotonic()
        try:
            fn()
        except StepFailed as exc:
            print(f"FAIL {name}\n      {exc}")
            raise
        self.passed += 1
        print(f"ok   {name} ({(time.monotonic() - started) * 1000:.0f} ms)")

    # ------------------------------------------------------------- arranque
    def load_contract(self) -> None:
        r = self.http.request("GET", API_PREFIX + "/openapi.json")
        if r.status != 200 or not r.is_json:
            raise StepFailed(f"GET /api/v1/openapi.json -> {r.status}")
        self.contract = ContractChecker(r.body)

    def register(self, label: str) -> dict[str, Any]:
        email = f"e2e-{label}-{self.run_id}@example.com"
        out = self.call(
            "POST", "/auth/register",
            {"email": email, "password": PASSWORD, "display_name": f"E2E {label}"},
            expect=201,
        )
        out["email"] = email
        return out

    def personal_workspace(self, token: str) -> str:
        page = self.call("GET", "/workspaces", token=token, expect=200)
        personal = [w for w in page["data"] if w["kind"] == "personal"]
        self.eq("personal workspaces", len(personal), 1)
        return personal[0]["id"]

    # =============================================================== flujos
    def run(self) -> int:
        self.step("health, ready, docs y contrato", self.t_platform)
        self.step("identidad: registro, login, refresh, perfil, workspace", self.t_identity)
        self.step("finanzas: cuentas, movimientos, idempotencia, saldos", self.t_finance)
        self.step("finanzas: cashflow, patrimonio, conversión, presupuesto", self.t_finance_reports)
        self.step("finanzas: listados paginados y filtros", self.t_finance_lists)
        self.step("proyectos y tareas", self.t_projects)
        self.step("tiempo: temporizador, entrada manual y resumen", self.t_time)
        self.step("economía del proyecto con transacciones vinculadas", self.t_economics)
        self.step("páginas, bloques, menciones, backlinks y búsqueda", self.t_pages)
        self.step("aislamiento entre usuarios", self.t_isolation)
        if self.mailpit_url:
            self.step("invitación por correo (Mailpit) y rol viewer", self.t_invitation)
        else:
            self.skipped.append("invitación por correo: sin --mailpit-url")
        self.step("agenda, serie mensual, vínculos, preferencias y divisas", self.t_client_views)
        if self.mailpit_url:
            self.step("traspaso de propiedad de un workspace compartido", self.t_transfer)
        else:
            self.skipped.append("traspaso de propiedad: sin --mailpit-url")
        self.step("sobre de error y request_id", self.t_errors)
        self.step("cierre de sesión y reutilización de refresh token", self.t_logout)
        return 0

    # ------------------------------------------------------------ plataforma
    def t_platform(self) -> None:
        for path in ("/health", "/ready"):
            r = self.http.request("GET", path)
            self.eq(f"GET {path}", r.status, 200)
        r = self.http.request("GET", "/docs")
        self.eq("GET /docs", r.status, 200)
        self.ok("/docs is HTML", "html" in r.headers.get("content-type", ""), r.headers)
        self.load_contract()
        assert self.contract is not None
        self.ok("contract has operations", len(self.contract.all_operations()) > 50)
        # Google OAuth es un to-do: sin GOOGLE_CLIENT_ID responde 503 (con él, 303 a Google).
        r = self.raw("GET", "/auth/google/start")
        self.ok("google start", r.status in (303, 503), f"-> {r.status}")
        if r.status == 503:
            self.call("GET", "/auth/google/callback", query={"code": "x", "state": "y"}, expect=503)
        self.call("GET", "/auth/google/callback", query={"error": "access_denied"}, expect=401)

    # -------------------------------------------------------------- identidad
    def t_identity(self) -> None:
        a = self.register("alice")
        self.ok("register returns tokens", a["tokens"]["access_token"] and a["tokens"]["refresh_token"])
        self.call("POST", "/auth/register",
                  {"email": a["email"], "password": PASSWORD, "display_name": "dup"}, expect=409)
        self.call("POST", "/auth/login", {"email": a["email"], "password": "wrong password!!"}, expect=401)
        login = self.call("POST", "/auth/login", {"email": a["email"], "password": PASSWORD}, expect=200)
        self.eq("login user email", login["user"]["email"], a["email"])
        pair = self.call("POST", "/auth/refresh", {"refresh_token": login["tokens"]["refresh_token"]}, expect=200)
        self.ok("refresh rotates the refresh token", pair["refresh_token"] != login["tokens"]["refresh_token"])
        self.token = pair["access_token"]
        self.refresh_token = pair["refresh_token"]
        self.old_refresh = login["tokens"]["refresh_token"]

        me = self.call("GET", "/users/me", token=self.token, expect=200)
        self.eq("me.email", me["email"], a["email"])
        self.user_id = me["id"]
        me = self.call("PATCH", "/users/me", {"display_name": "Alice E2E"}, token=self.token, expect=200)
        self.eq("me.display_name", me["display_name"], "Alice E2E")

        self.personal_ws = self.personal_workspace(self.token)
        ws = self.call("POST", "/workspaces", {"name": f"E2E {self.run_id}"}, token=self.token, expect=201)
        self.eq("new workspace kind", ws["kind"], "shared")
        self.ws = ws["id"]
        ws = self.call("PATCH", f"/workspaces/{self.ws}", {"name": f"E2E {self.run_id} (ren)"},
                       token=self.token, expect=200)
        self.eq("renamed workspace", ws["name"], f"E2E {self.run_id} (ren)")
        self.call("GET", f"/workspaces/{self.ws}", token=self.token, expect=200)
        members = self.call("GET", f"/workspaces/{self.ws}/members", token=self.token, expect=200)
        self.eq("members", [(m["user_id"], m["role"]) for m in members["data"]], [(self.user_id, "owner")])

        key = self.call("POST", f"/workspaces/{self.ws}/api-keys", {"name": "e2e", "role": "viewer"},
                        token=self.token, expect=201)
        self.ok("api key secret", key["token"].startswith("sbk_"), key)
        self.eq("api key role", key["key"]["role"], "viewer")
        self.api_key = key["token"]
        self.api_key_id = key["key"]["id"]
        keys = self.call("GET", f"/workspaces/{self.ws}/api-keys", token=self.token, expect=200)
        self.ok("api key listed", any(k["id"] == self.api_key_id for k in keys["data"]))

    # --------------------------------------------------------------- finanzas
    @property
    def F(self) -> str:
        return f"/workspaces/{self.ws}/finance"

    def balance(self, account_id: str) -> str:
        return self.call("GET", f"{self.F}/accounts/{account_id}", token=self.token, expect=200)["balance"]

    def t_finance(self) -> None:
        t, F = self.token, self.F
        cur = self.call("GET", f"{F}/currencies", token=t, query={"limit": 100}, expect=200)
        codes = {c["code"] for c in cur["data"]}
        self.ok("global currencies", {"USD", "BOB"} <= codes, codes)
        self.call("POST", f"{F}/currencies",
                  {"code": "HRS", "name": "Horas", "kind": "time", "scale": 2}, token=t, expect=201)

        self.cat_food = self.call("POST", f"{F}/categories", {"name": "Supermercado", "kind": "expense"},
                                  token=t, expect=201)["id"]
        self.cat_salary = self.call("POST", f"{F}/categories", {"name": "Sueldo", "kind": "income"},
                                    token=t, expect=201)["id"]
        self.call("POST", f"{F}/categories", {"name": "supermercado", "kind": "expense"}, token=t, expect=409)
        self.call("PATCH", f"{F}/categories/{self.cat_salary}", {"name": "Salario"}, token=t, expect=200)
        tmp = self.call("POST", f"{F}/categories", {"name": "Temporal", "kind": "expense"}, token=t, expect=201)
        self.call("GET", f"{F}/categories/{tmp['id']}", token=t, expect=200)
        self.call("DELETE", f"{F}/categories/{tmp['id']}", token=t, expect=204)

        bank = self.call("POST", f"{F}/accounts",
                         {"name": "Banco USD", "kind": "bank", "currency": "USD", "opening_balance": "1000.00",
                          "opened_at": "2026-01-01T00:00:00Z"},
                         token=t, expect=201)
        self.money("opening balance", bank["balance"], "1000.00")
        self.eq("ledger kind", bank["ledger_kind"], "asset")
        cash = self.call("POST", f"{F}/accounts", {"name": "Efectivo USD", "kind": "cash", "currency": "USD"},
                         token=t, expect=201)
        bob = self.call("POST", f"{F}/accounts", {"name": "Banco BOB", "kind": "bank", "currency": "BOB"},
                        token=t, expect=201)
        self.bank, self.cash, self.bob = bank["id"], cash["id"], bob["id"]

        # Ingreso con Idempotency-Key: la repetición devuelve la misma transacción.
        key = {"Idempotency-Key": f"e2e-income-{self.run_id}"}
        income_body = {"kind": "income", "account_id": self.bank, "amount": "500.00", "category_id": self.cat_salary,
                       "occurred_at": DAY_TS, "description": "Sueldo enero", "tags": ["e2e"]}
        inc = self.call("POST", f"{F}/transactions", income_body, token=t, headers=key, expect=201)
        replay = self.raw("POST", f"{F}/transactions", income_body, token=t, headers=key)
        self.eq("idempotent replay status", replay.status, 201)
        self.eq("idempotent replay id", replay.body["id"], inc["id"])
        self.call("POST", f"{F}/transactions", {**income_body, "amount": "501.00"},
                  token=t, headers=key, expect=422)
        self.eq("income entries", sorted(e["side"] for e in inc["entries"]), ["credit", "debit"])
        self.income_id = inc["id"]

        exp = self.call("POST", f"{F}/transactions",
                        {"kind": "expense", "account_id": self.bank, "amount": "120.00",
                         "category_id": self.cat_food, "occurred_at": DAY_TS, "description": "Super (revertido)"},
                        token=t, expect=201)
        self.call("POST", f"{F}/transactions",
                  {"kind": "expense", "account_id": self.bank, "amount": "50.00",
                   "category_id": self.cat_food, "occurred_at": DAY_TS, "description": "Super"},
                  token=t, expect=201)
        self.call("POST", f"{F}/transfers",
                  {"from_account_id": self.bank, "to_account_id": self.cash, "amount": "80.00",
                   "occurred_at": DAY_TS},
                  token=t, headers={"Idempotency-Key": f"e2e-transfer-{self.run_id}"}, expect=201)
        self.call("POST", f"{F}/transfers",
                  {"from_account_id": self.bank, "to_account_id": self.bob, "amount": "1.00"},
                  token=t, expect=422)  # divisas distintas: usar /exchanges
        fx = self.call("POST", f"{F}/exchanges",
                       {"from_account_id": self.bank, "to_account_id": self.bob, "from_amount": "100.00",
                        "fx_rate": "6.96", "occurred_at": DAY_TS},
                       token=t, expect=201)
        self.eq("exchange kind", fx["kind"], "exchange")

        rev = self.call("POST", f"{F}/transactions/{exp['id']}/reverse", {"note": "devuelto"}, token=t, expect=201)
        self.eq("reversal kind", rev["kind"], "reversal")
        self.call("POST", f"{F}/transactions/{exp['id']}/reverse", {}, token=t, expect=409)
        got = self.call("GET", f"{F}/transactions/{exp['id']}", token=t, expect=200)
        self.eq("reversed status", got["status"], "reversed")
        upd = self.call("PATCH", f"{F}/transactions/{self.income_id}", {"description": "Sueldo enero (editado)"},
                        token=t, expect=200)
        self.eq("metadata update", upd["description"], "Sueldo enero (editado)")

        # 1000 + 500 - 120 - 50 - 80 - 100 + 120 = 1270
        self.money("bank balance", self.balance(self.bank), "1270.00")
        self.money("cash balance", self.balance(self.cash), "80.00")
        self.money("BOB balance", self.balance(self.bob), "696.00")

        # Una cuenta con movimientos se archiva, no se borra.
        self.call("DELETE", f"{F}/accounts/{self.cash}", token=t, expect=409)
        empty = self.call("POST", f"{F}/accounts", {"name": "Vacía", "kind": "wallet", "currency": "USD"},
                          token=t, expect=201)
        self.call("PATCH", f"{F}/accounts/{empty['id']}", {"name": "Vacía 2"}, token=t, expect=200)
        self.call("DELETE", f"{F}/accounts/{empty['id']}", token=t, expect=204)

    def t_finance_reports(self) -> None:
        t, F = self.token, self.F
        window = {"from": "2026-01-01T00:00:00Z", "to": "2026-02-01T00:00:00Z"}
        cf = self.call("GET", f"{F}/cashflow", token=t, query=window, expect=200)
        lines = {line["currency"]: line for line in cf["currencies"]}
        self.ok("cashflow currencies", set(lines) == {"USD"}, cf)
        # Ingresos 500; gastos 50 (el de 120 está revertido). Transferencias,
        # cambios y apertura no son flujo.
        self.money("cashflow USD income", lines["USD"]["income"], "500.00")
        self.money("cashflow USD expense", lines["USD"]["expense"], "50.00")
        self.money("cashflow USD net", lines["USD"]["net"], "450.00")

        nw = self.call("GET", f"{F}/net-worth", token=t, expect=200)
        bal = {b["currency"]: b["amount"] for b in nw["balances"]}
        self.money("net worth USD", bal.get("USD"), "1350.00")
        self.money("net worth BOB", bal.get("BOB"), "696.00")
        self.eq("no conversion without target", nw["conversion"], None)

        nw = self.call("GET", f"{F}/net-worth", token=t, query={"target": "USD"}, expect=200)
        self.eq("missing BOB rate", nw["conversion"]["missing_rates"], ["BOB"])
        self.eq("no total with missing rates", nw["conversion"]["total"], None)

        self.call("POST", f"{F}/exchange-rates",
                  {"base": "USD", "quote": "BOB", "rate": "6.96", "valid_at": "2026-01-01T00:00:00Z"},
                  token=t, expect=201)
        rates = self.call("GET", f"{F}/exchange-rates", token=t, query={"base": "USD"}, expect=200)
        self.eq("rates listed", len(rates["data"]), 1)
        nw = self.call("GET", f"{F}/net-worth", token=t, query={"target": "USD"}, expect=200)
        conv = nw["conversion"]
        self.eq("missing rates", conv["missing_rates"], [])
        # 1350 USD + 696 BOB / 6.96 = 1450 USD (tipo inverso).
        self.money("net worth in USD", conv["total"], "1450.00")
        self.ok("inverse rate used", any(r["currency"] == "BOB" and r["inverse"] for r in conv["rates"]), conv)

        budget = self.call("POST", f"{F}/budgets",
                           {"category_id": self.cat_food, "period": "monthly", "amount": "300.00",
                            "currency": "USD"},
                           token=t, expect=201)
        st = self.call("GET", f"{F}/budgets/{budget['id']}/status", token=t,
                       query={"at": DAY_TS}, expect=200)
        self.money("budget spent", st["spent"], "50.00")
        self.money("budget remaining", st["remaining"], "250.00")
        self.eq("budget exceeded", st["exceeded"], False)
        self.call("PATCH", f"{F}/budgets/{budget['id']}", {"amount": "40.00"}, token=t, expect=200)
        st = self.call("GET", f"{F}/budgets/{budget['id']}/status", token=t, query={"at": DAY_TS}, expect=200)
        self.money("budget remaining after cut", st["remaining"], "-10.00")
        self.eq("budget exceeded after cut", st["exceeded"], True)
        self.call("GET", f"{F}/budgets/{budget['id']}", token=t, expect=200)
        self.call("GET", f"{F}/budgets", token=t, query={"category_id": self.cat_food}, expect=200)
        other = self.call("POST", f"{F}/budgets",
                          {"category_id": self.cat_food, "period": "yearly", "amount": "1000.00", "currency": "USD"},
                          token=t, expect=201)
        self.call("DELETE", f"{F}/budgets/{other['id']}", token=t, expect=204)

    def t_finance_lists(self) -> None:
        t, F = self.token, self.F
        accounts = self.call("GET", f"{F}/accounts", token=t, expect=200)
        self.eq("accounts", sorted(a["name"] for a in accounts["data"]), ["Banco BOB", "Banco USD", "Efectivo USD"])
        page1 = self.call("GET", f"{F}/transactions", token=t, query={"limit": 3}, expect=200)
        self.eq("page size", len(page1["data"]), 3)
        self.ok("next cursor", page1["next_cursor"])
        seen = [x["id"] for x in page1["data"]]
        cursor = page1["next_cursor"]
        while cursor:
            page = self.call("GET", f"{F}/transactions", token=t, query={"limit": 3, "cursor": cursor}, expect=200)
            seen += [x["id"] for x in page["data"]]
            cursor = page["next_cursor"]
        # apertura, ingreso, 2 gastos, transferencia, cambio, reverso
        self.eq("transactions walked", len(seen), 7)
        self.eq("unique ids", len(set(seen)), 7)
        exp = self.call("GET", f"{F}/transactions", token=t,
                        query={"kind": "expense", "status": "posted", "account_id": self.bank}, expect=200)
        self.eq("posted expenses", [x["description"] for x in exp["data"]], ["Super"])
        self.call("GET", f"{F}/transactions", token=t, query={"limit": 0}, expect=422)
        self.call("GET", f"{F}/transactions", token=t, query={"cursor": "not-a-cursor"}, expect=422)
        self.call("GET", f"{F}/categories", token=t, query={"kind": "expense"}, expect=200)

    # --------------------------------------------------- proyectos y tiempo
    @property
    def W(self) -> str:
        return f"/workspaces/{self.ws}"

    def t_projects(self) -> None:
        t, W = self.token, self.W
        self.call("POST", f"{W}/projects", {"name": "Sin divisa", "hourly_rate": {"amount": "10", "currency": "ZZZ"}},
                  token=t, expect=422)
        pr = self.call("POST", f"{W}/projects",
                       {"name": "Cliente A", "color": "#3366ff",
                        "hourly_rate": {"amount": "50.00", "currency": "USD"}},
                       token=t, expect=201)
        self.project = pr["id"]
        upd = self.call("PATCH", f"{W}/projects/{self.project}", {"status": "active", "due_date": "2026-12-31"},
                        token=t, expect=200)
        self.eq("project due date", upd["due_date"], "2026-12-31")
        self.call("GET", f"{W}/projects/{self.project}", token=t, expect=200)
        task = self.call("POST", f"{W}/projects/{self.project}/tasks",
                         {"title": "Diseño", "priority": "high", "due_date": "2026-01-31"}, token=t, expect=201)
        self.task = task["id"]
        sub = self.call("POST", f"{W}/projects/{self.project}/tasks",
                        {"title": "Bocetos", "parent_task_id": self.task}, token=t, expect=201)
        subs = self.call("GET", f"{W}/tasks/{self.task}/subtasks", token=t, expect=200)
        self.eq("subtasks", [s["id"] for s in subs["data"]], [sub["id"]])
        done = self.call("PATCH", f"{W}/tasks/{sub['id']}", {"status": "done"}, token=t, expect=200)
        self.eq("task status", done["status"], "done")
        roots = self.call("GET", f"{W}/projects/{self.project}/tasks", token=t, query={"root_only": "true"}, expect=200)
        self.eq("root tasks", [x["id"] for x in roots["data"]], [self.task])
        self.call("GET", f"{W}/tasks/{self.task}", token=t, expect=200)
        tmp = self.call("POST", f"{W}/projects/{self.project}/tasks", {"title": "Borrar"}, token=t, expect=201)
        self.call("DELETE", f"{W}/tasks/{tmp['id']}", token=t, expect=204)
        projects = self.call("GET", f"{W}/projects", token=t, query={"sort": "-created_at"}, expect=200)
        self.ok("project listed", any(p["id"] == self.project for p in projects["data"]))
        gone = self.call("POST", f"{W}/projects", {"name": "Borrar"}, token=t, expect=201)
        self.call("DELETE", f"{W}/projects/{gone['id']}", token=t, expect=204)

    def t_time(self) -> None:
        t, W = self.token, self.W
        idle = self.call("GET", f"{W}/time/timer", token=t, expect=200)
        self.eq("no running timer", idle["running"], None)
        run = self.call("POST", f"{W}/time/timer/start", {"project_id": self.project, "task_id": self.task},
                        token=t, expect=201)
        self.eq("timer running", run["running"], True)
        self.call("POST", f"{W}/time/timer/start", {}, token=t, expect=409)
        state = self.call("GET", f"{W}/time/timer", token=t, expect=200)
        self.eq("timer state id", state["running"]["id"], run["id"])
        stopped = self.call("POST", f"{W}/time/timer/stop", {}, token=t, expect=200)
        self.eq("timer stopped", stopped["running"], False)
        self.call("POST", f"{W}/time/timer/stop", {}, token=t, expect=404)

        entry = self.call("POST", f"{W}/time/entries",
                          {"project_id": self.project, "task_id": self.task,
                           "started_at": f"{DAY}T08:00:00Z", "stopped_at": f"{DAY}T12:00:00Z",
                           "billable": True, "note": "Taller"},
                          token=t, expect=201)
        self.eq("manual duration", entry["duration_seconds"], 4 * 3600)
        extra = self.call("POST", f"{W}/time/entries",
                          {"project_id": self.project, "started_at": f"{DAY}T13:00:00Z",
                           "stopped_at": f"{DAY}T14:30:00Z", "billable": False},
                          token=t, expect=201)
        self.call("PATCH", f"{W}/time/entries/{extra['id']}", {"stopped_at": f"{DAY}T14:00:00Z"},
                  token=t, expect=200)
        self.call("POST", f"{W}/time/entries",
                  {"started_at": f"{DAY}T15:00:00Z", "stopped_at": f"{DAY}T14:00:00Z"}, token=t, expect=422)
        self.call("GET", f"{W}/time/entries/{entry['id']}", token=t, expect=200)
        entries = self.call("GET", f"{W}/time/entries", token=t,
                            query={"from": DAY, "to": DAY, "project_id": self.project}, expect=200)
        self.eq("entries in window", len(entries["data"]), 2)

        summary = self.call("GET", f"{W}/time/summary", token=t, query={"from": DAY, "to": DAY}, expect=200)
        self.eq("summary total seconds", summary["total_seconds"], 5 * 3600)
        self.eq("summary billable seconds", summary["billable_seconds"], 4 * 3600)
        self.money("summary total hours", summary["total_hours"], "5.00")
        by_project = {p["project_id"]: p for p in summary["projects"]}
        self.eq("summary project seconds", by_project[self.project]["seconds"], 5 * 3600)
        self.eq("summary days", [d["date"] for d in summary["days"]], [DAY])

        # Entrada fuera de la ventana para comprobar el filtro y el borrado.
        tmp = self.call("POST", f"{W}/time/entries",
                        {"started_at": "2025-12-31T10:00:00Z", "stopped_at": "2025-12-31T11:00:00Z"},
                        token=t, expect=201)
        self.call("DELETE", f"{W}/time/entries/{tmp['id']}", token=t, expect=204)

    def t_economics(self) -> None:
        t, W, F = self.token, self.W, self.F
        client = self.call("POST", f"{F}/accounts", {"name": "Cuenta Cliente A", "kind": "bank", "currency": "USD"},
                           token=t, expect=201)
        inv = self.call("POST", f"{F}/transactions",
                        {"kind": "income", "account_id": client["id"], "amount": "1000.00",
                         "occurred_at": DAY_TS, "description": "Factura Cliente A"},
                        token=t, expect=201)
        host = self.call("POST", f"{F}/transactions",
                         {"kind": "expense", "account_id": client["id"], "amount": "200.00",
                          "occurred_at": DAY_TS, "description": "Hosting Cliente A"},
                         token=t, expect=201)
        for tx in (inv, host):
            link = self.call("POST", f"{W}/projects/{self.project}/transactions", {"transaction_id": tx["id"]},
                             token=t, expect=201)
            self.eq("linked transaction", link["transaction"]["id"], tx["id"])
        self.call("POST", f"{W}/projects/{self.project}/transactions", {"transaction_id": inv["id"]},
                  token=t, expect=409)
        linked = self.call("GET", f"{W}/projects/{self.project}/transactions", token=t, expect=200)
        self.eq("linked count", len(linked["data"]), 2)
        self.invoice_id = inv["id"]

        E = f"{W}/analytics/projects/{self.project}/economics"
        win = {"from": DAY, "to": DAY}
        eco = self.call("GET", E, token=t, query=win, expect=200)
        usd = {c["currency"]: c for c in eco["currencies"]}["USD"]
        self.money("economics income", usd["income"], "1000.00")
        self.money("economics expense", usd["expense"], "200.00")
        self.money("economics net", usd["net"], "800.00")
        # 5 h en la ventana: 800 / 5 = 160 por hora.
        self.money("economics net per hour", usd["net_per_hour"], "160.00")
        self.money("economics hours", eco["hours"]["total_hours"], "5.00")
        self.money("economics billable hours", eco["hours"]["billable_hours"], "4.00")
        self.money("labor value total", eco["labor_value"]["total"], "250.00")
        self.money("labor value billable", eco["labor_value"]["billable"], "200.00")

        rev = self.call("POST", f"{F}/transactions/{host['id']}/reverse", {}, token=t, expect=201)
        self.call("POST", f"{W}/projects/{self.project}/transactions", {"transaction_id": rev["id"]},
                  token=t, expect=422)
        eco = self.call("GET", E, token=t, query=win, expect=200)
        usd = {c["currency"]: c for c in eco["currencies"]}["USD"]
        self.money("economics net after reversal", usd["net"], "1000.00")
        self.money("economics net per hour after reversal", usd["net_per_hour"], "200.00")

        self.call("DELETE", f"{W}/projects/{self.project}/transactions/{host['id']}", token=t, expect=204)
        linked = self.call("GET", f"{W}/projects/{self.project}/transactions", token=t, expect=200)
        self.eq("linked after unlink", [x["transaction"]["id"] for x in linked["data"]], [inv["id"]])

    # -------------------------------------------------------------- páginas
    def t_pages(self) -> None:
        t, W = self.token, self.W
        word = f"uyuni{self.run_id}"
        parent = self.call("POST", f"{W}/pages", {"title": "Plan financiero", "icon": "💰"}, token=t, expect=201)
        child = self.call("POST", f"{W}/pages", {"title": "Viaje", "parent_id": parent["id"]}, token=t, expect=201)
        kids = self.call("GET", f"{W}/pages/{parent['id']}/children", token=t, expect=200)
        self.eq("children", [k["id"] for k in kids["data"]], [child["id"]])
        self.call("PATCH", f"{W}/pages/{child['id']}", {"title": "Viaje a Uyuni"}, token=t, expect=200)

        blocks = self.call("GET", f"{W}/pages/{parent['id']}/blocks", token=t, expect=200)
        self.eq("new page has no blocks", blocks["blocks"], [])
        res = self.call("PATCH", f"{W}/pages/{parent['id']}/blocks",
                        {"operations": [
                            {"op": "insert", "type": "heading_1", "content": {"text": "Metas"}},
                            {"op": "insert", "type": "paragraph",
                             "content": {"text": f"Ahorrar para el viaje a {word} en abril"}},
                            {"op": "insert", "type": "mention",
                             "content": {"target_type": "finance_transaction", "target_id": self.invoice_id}},
                            {"op": "insert", "type": "mention",
                             "content": {"target_type": "page", "target_id": child["id"]}},
                        ]},
                        token=t, expect=200)
        self.eq("blocks in order", [b["type"] for b in res["blocks"]], ["heading_1", "paragraph", "mention", "mention"])
        heading = res["blocks"][0]
        upd = self.call("PATCH", f"{W}/pages/{parent['id']}/blocks",
                        {"operations": [{"op": "update", "id": heading["id"], "version": heading["version"],
                                         "content": {"text": "Metas 2026"}}]},
                        token=t, expect=200)
        self.eq("heading updated", upd["blocks"][0]["content"]["text"], "Metas 2026")
        # La versión anterior ya no es válida: control optimista por bloque.
        self.call("PATCH", f"{W}/pages/{parent['id']}/blocks",
                  {"operations": [{"op": "update", "id": heading["id"], "version": heading["version"],
                                   "content": {"text": "tarde"}}]},
                  token=t, expect=409)
        tree = self.call("GET", f"{W}/pages/{parent['id']}/blocks", token=t, expect=200)
        self.eq("block count", len(tree["blocks"]), 4)

        bl = self.call("GET", f"{W}/backlinks", token=t,
                       query={"type": "finance_transaction", "id": self.invoice_id}, expect=200)
        self.eq("transaction backlinks", [(b["source"]["id"], b["origin"]) for b in bl["data"]],
                [(parent["id"], "mention")])
        bl = self.call("GET", f"{W}/pages/{child['id']}/backlinks", token=t, expect=200)
        self.eq("page backlinks", [b["source"]["id"] for b in bl["data"]], [parent["id"]])

        link = self.call("POST", f"{W}/links",
                         {"source": {"type": "page", "id": child["id"]},
                          "target": {"type": "project", "id": self.project}},
                         token=t, expect=201)
        bl = self.call("GET", f"{W}/backlinks", token=t, query={"type": "project", "id": self.project}, expect=200)
        self.eq("project backlinks", [(b["source"]["id"], b["origin"]) for b in bl["data"]],
                [(child["id"], "manual")])
        self.call("DELETE", f"{W}/links/{link['id']}", token=t, expect=204)

        hits = self.call("GET", f"{W}/search", token=t, query={"q": word}, expect=200)
        self.eq("search hits", [h["page_id"] for h in hits["data"]], [parent["id"]])
        self.ok("search snippet marks the term", "<b>" in (hits["data"][0].get("snippet") or ""), hits)
        hits = self.call("GET", f"{W}/search", token=t, query={"q": "Uyuni"}, expect=200)
        self.ok("title hit", child["id"] in [h["page_id"] for h in hits["data"]], hits)

        self.call("DELETE", f"{W}/pages/{child['id']}", token=t, expect=204)
        archived = self.call("GET", f"{W}/pages", token=t, query={"archived": "true"}, expect=200)
        self.ok("archived page listed", any(p["id"] == child["id"] for p in archived["data"]), archived)
        self.call("POST", f"{W}/pages/{child['id']}/restore", token=t, expect=200)
        self.call("GET", f"{W}/pages/{child['id']}", token=t, expect=200)
        tmp = self.call("POST", f"{W}/pages", {"title": "Efímera"}, token=t, expect=201)
        self.call("DELETE", f"{W}/pages/{tmp['id']}", token=t, query={"permanent": "true"}, expect=204)
        self.call("GET", f"{W}/pages/{tmp['id']}", token=t, expect=404)
        self.page = parent["id"]

    # ----------------------------------------------------------- aislamiento
    def t_isolation(self) -> None:
        bob = self.register("bob")
        self.bob = bob
        tb = bob["tokens"]["access_token"]
        bob_ws = self.personal_workspace(tb)
        W, F = self.W, self.F
        for path in (W, f"{F}/accounts", f"{F}/accounts/{self.bank}", f"{W}/projects/{self.project}",
                     f"{W}/pages/{self.page}", f"{W}/search?q=viaje"):
            r = self.raw("GET", path, token=tb)
            self.ok(f"bob GET {path}", r.status in (403, 404), f"-> {r.status}")
        r = self.raw("POST", f"{F}/transactions",
                     {"kind": "income", "account_id": self.bank, "amount": "1.00"}, token=tb)
        self.ok("bob writes into alice's workspace", r.status in (403, 404), f"-> {r.status}")
        # Ids de Alice usados dentro del workspace de Bob: no existen ahí.
        self.call("GET", f"/workspaces/{bob_ws}/finance/accounts/{self.bank}", token=tb, expect=404)
        self.call("GET", f"/workspaces/{bob_ws}/projects/{self.project}", token=tb, expect=404)
        self.call("GET", f"/workspaces/{bob_ws}/pages/{self.page}", token=tb, expect=404)
        r = self.raw("POST", f"/workspaces/{bob_ws}/projects/{self.project}/tasks", {"title": "x"}, token=tb)
        self.eq("task in foreign project", r.status, 404)
        r = self.raw("POST", f"/workspaces/{bob_ws}/finance/transactions",
                     {"kind": "income", "account_id": self.bank, "amount": "1.00"}, token=tb)
        self.ok("transaction on foreign account", r.status in (404, 422), f"-> {r.status}")
        hits = self.call("GET", f"/workspaces/{bob_ws}/search", token=tb, query={"q": "Uyuni"}, expect=200)
        self.eq("bob search sees nothing", hits["data"], [])
        # Sin token y con token inválido.
        self.call("GET", f"{F}/accounts", expect=401)
        self.call("GET", f"{F}/accounts", token="not-a-jwt", expect=401)
        # API key de solo lectura: lee, pero no escribe.
        self.call("GET", f"{F}/accounts", token=self.api_key, expect=200)
        self.call("POST", f"{F}/categories", {"name": "Con API key", "kind": "expense"},
                  token=self.api_key, expect=403)
        self.call("DELETE", f"{W}/api-keys/{self.api_key_id}", token=self.token, expect=204)
        self.call("GET", f"{F}/accounts", token=self.api_key, expect=401)

    def t_invitation(self) -> None:
        W = self.W
        bob_email = self.bob["email"]
        inv = self.call("POST", f"{W}/invitations", {"email": bob_email, "role": "viewer"},
                        token=self.token, expect=201)
        invs = self.call("GET", f"{W}/invitations", token=self.token, expect=200)
        self.ok("invitation listed", any(i["id"] == inv["id"] for i in invs["data"]))
        token = self.invitation_token(bob_email)
        tb = self.bob["tokens"]["access_token"]
        ws = self.call("POST", "/invitations/accept", {"token": token}, token=tb, expect=200)
        self.eq("accepted workspace", ws["id"], self.ws)
        self.call("GET", f"{self.F}/accounts", token=tb, expect=200)
        self.call("POST", f"{self.F}/categories", {"name": "Bob", "kind": "expense"}, token=tb, expect=403)
        members = self.call("GET", f"{W}/members", token=self.token, expect=200)
        roles = {m["user_id"]: m["role"] for m in members["data"]}
        self.eq("bob role", roles.get(self.bob["user"]["id"]), "viewer")
        self.call("PATCH", f"{W}/members/{self.bob['user']['id']}", {"role": "editor"}, token=self.token, expect=204)
        self.call("POST", f"{self.F}/categories", {"name": "Bob", "kind": "expense"}, token=tb, expect=201)
        self.call("DELETE", f"{W}/members/{self.bob['user']['id']}", token=self.token, expect=204)
        r = self.raw("GET", f"{self.F}/accounts", token=tb)
        self.ok("removed member loses access", r.status in (403, 404), f"-> {r.status}")
        other = self.call("POST", f"{W}/invitations", {"email": f"nadie-{self.run_id}@example.com", "role": "editor"},
                          token=self.token, expect=201)
        self.call("DELETE", f"{W}/invitations/{other['id']}", token=self.token, expect=204)

    def invitation_token(self, email: str, *, latest: bool = False) -> str:
        """Busca el correo de invitación en Mailpit y extrae el token del enlace."""
        assert self.mailpit_url
        mp = Client(self.mailpit_url)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            r = mp.request("GET", "/api/v1/search", query={"query": f"to:{email}"})
            msgs = (r.body or {}).get("messages") or []
            # Con `latest`, espera a que llegue el segundo correo (Mailpit lista el más nuevo primero).
            if len(msgs) >= (2 if latest else 1):
                msg = mp.request("GET", f"/api/v1/message/{msgs[0]['ID']}").body
                text = (msg.get("Text") or "") + (msg.get("HTML") or "")
                m = re.search(r"token=([A-Za-z0-9_\-.%]+)", text)
                self.ok("token in invitation email", m is not None, text[:300])
                return urllib.parse.unquote(m.group(1))
            time.sleep(0.5)
        raise StepFailed(f"no invitation email for {email} in Mailpit")

    # ---------------------------------------------------- consultas de cliente
    def t_client_views(self) -> None:
        t, W, F = self.token, self.W, self.F

        agenda = self.call("GET", f"{W}/tasks", token=t,
                           query={"scope": "today", "project_status": "active", "limit": 100}, expect=200)
        self.ok("overdue task in today's agenda", any(x["id"] == self.task for x in agenda["data"]), agenda)
        due = self.call("GET", f"{W}/tasks", token=t,
                        query={"due_before": "today", "project_id": self.project}, expect=200)
        self.eq("due tasks", [x["id"] for x in due["data"]], [self.task])
        self.call("GET", f"{W}/tasks", token=t, query={"due_before": "mañana"}, expect=422)

        month = DAY[:7]
        series = self.call("GET", f"{F}/cashflow/monthly", token=t,
                           query={"from": month, "to": month}, expect=200)
        self.eq("one month", [m["month"] for m in series["months"]], [month])
        self.eq("month equals the series total", series["months"][0]["currencies"], series["totals"])
        last = calendar.monthrange(int(month[:4]), int(month[5:]))[1]
        ranged = self.call("GET", f"{F}/cashflow", token=t,
                           query={"from": f"{month}-01", "to": f"{month}-{last:02d}"}, expect=200)
        self.eq("series matches the cashflow report", series["totals"], ranged["currencies"])
        self.call("GET", f"{F}/cashflow/monthly", token=t, query={"from": "2024-01", "to": month}, expect=422)

        linked = self.call("GET", f"{W}/projects/{self.project}/transactions", token=t, expect=200)
        ids = [link["transaction"]["id"] for link in linked["data"]]
        self.ok("project has linked transactions", bool(ids), linked)
        found = self.call("POST", f"{W}/project-transactions/lookup",
                          {"transaction_ids": ids + [str(uuid.uuid4())]}, token=t, expect=200)
        self.eq("lookup", sorted((x["transaction_id"], x["project_id"]) for x in found),
                sorted((i, self.project) for i in ids))

        empty = self.call("GET", f"{W}/me/preferences", token=t, expect=200)
        self.eq("no capacity chosen", empty["daily_capacity_hours"], None)
        wanted = {"daily_capacity_hours": 6,
                  "onboarding": {"dismissed": True, "completed_steps": ["timezone", "account"]}}
        self.eq("saved preferences",
                self.call("PUT", f"{W}/me/preferences", wanted, token=t, expect=200), wanted)
        self.eq("stored preferences", self.call("GET", f"{W}/me/preferences", token=t, expect=200), wanted)
        self.call("PUT", f"{W}/me/preferences", {**wanted, "daily_capacity_hours": 30}, token=t, expect=422)

        ws = self.call("PATCH", W, {"working_currencies": ["BOB", "USD"]}, token=t, expect=200)
        self.eq("working currencies", ws["working_currencies"], ["BOB", "USD"])
        self.call("PATCH", W, {"working_currencies": ["ZZZ"]}, token=t, expect=422)

    def t_transfer(self) -> None:
        owner, heir = self.token, self.bob["tokens"]["access_token"]
        ws = self.call("POST", "/workspaces", {"name": f"Traspaso {self.run_id}"}, token=owner, expect=201)
        base = f"/workspaces/{ws['id']}"
        self.call("POST", f"{base}/invitations", {"email": self.bob["email"], "role": "editor"},
                  token=owner, expect=201)
        self.call("POST", "/invitations/accept", {"token": self.invitation_token(self.bob["email"], latest=True)},
                  token=heir, expect=200)
        heir_id = self.bob["user"]["id"]
        self.call("POST", f"{base}/transfer-ownership", {"user_id": heir_id}, token=heir, expect=403)
        view = self.call("POST", f"{base}/transfer-ownership", {"user_id": heir_id}, token=owner, expect=200)
        self.eq("former owner", view["role"], "admin")
        self.eq("new owner", self.call("GET", base, token=heir, expect=200)["role"], "owner")
        self.call("POST", f"/workspaces/{self.personal_ws}/transfer-ownership", {"user_id": heir_id},
                  token=owner, expect=409)
        self.call("DELETE", f"{base}/members/{self.user_id}", token=owner, expect=204)

    # ---------------------------------------------------------------- errores
    def t_errors(self) -> None:
        cases = [
            ("GET", "/no-such-route", None, None, 404, "RESOURCE_NOT_FOUND"),
            ("DELETE", "/auth/login", None, None, 405, "METHOD_NOT_ALLOWED"),
            ("GET", f"{self.F}/accounts", None, None, 401, "UNAUTHENTICATED"),
            ("GET", f"{self.F}/accounts/{uuid.uuid4()}", None, self.token, 404, "RESOURCE_NOT_FOUND"),
            ("GET", f"{self.F}/accounts/not-a-uuid", None, self.token, 422, "VALIDATION_FAILED"),
            ("POST", f"{self.F}/transactions", {"kind": "income"}, self.token, 422, "VALIDATION_FAILED"),
            ("POST", f"{self.F}/transactions",
             {"kind": "income", "account_id": self.bank, "amount": "-5"}, self.token, 422, "VALIDATION_FAILED"),
        ]
        for method, path, body, token, status, code in cases:
            r = self.raw(method, path, body, token=token)
            self.eq(f"{method} {path} status", r.status, status)
            self.ok(f"{method} {path} JSON envelope", r.is_json and isinstance(r.body, dict) and "error" in r.body,
                    r.raw[:200])
            err = r.body["error"]
            self.eq(f"{method} {path} code", err["code"], code)
            self.ok(f"{method} {path} request_id", err["request_id"].startswith("req_"), err)
            self.eq(f"{method} {path} header = body request_id", r.header("x-request-id"), err["request_id"])
        r = self.raw("POST", f"{self.F}/transactions", token=self.token, raw_body=b"{not json")
        self.eq("malformed JSON", r.status, 422)
        self.eq("malformed JSON code", r.body["error"]["code"], "VALIDATION_FAILED")
        ok = self.http.request("GET", "/health")
        self.ok("x-request-id on success", (ok.header("x-request-id") or "").startswith("req_"), ok.headers)

    def t_logout(self) -> None:
        # Reutilizar un refresh token ya rotado se rechaza (detección de robo).
        self.call("POST", "/auth/refresh", {"refresh_token": self.old_refresh}, expect=401)
        self.call("POST", "/auth/logout", {"refresh_token": self.refresh_token}, expect=204)
        self.call("POST", "/auth/refresh", {"refresh_token": self.refresh_token}, expect=401)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base-url", default=os.environ.get("E2E_BASE_URL", "http://localhost:8097"))
    ap.add_argument("--mailpit-url", default=os.environ.get("E2E_MAILPIT_URL") or None)
    ap.add_argument("--wait", type=float, default=float(os.environ.get("E2E_WAIT_SECONDS", "60")),
                    help="segundos de espera a /ready antes de empezar")
    ap.add_argument("--report", default=os.environ.get("E2E_REPORT"),
                    help="escribe el resultado en markdown en este archivo")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()

    print(f"E2E contra {args.base_url}" + (f" (Mailpit {args.mailpit_url})" if args.mailpit_url else ""))
    smoke = Smoke(args.base_url, args.mailpit_url, args.verbose)
    try:
        wait_ready(args.base_url, args.wait)
    except TimeoutError as exc:
        print(f"FALLO: la instancia no está lista: {exc}")
        if args.report:
            write_report(Path(args.report), smoke, f"la instancia no está lista: {exc}", "FALLO")
        return 1
    failed: str | None = None
    try:
        smoke.run()
    except StepFailed as exc:
        failed = str(exc)
    except Exception:  # noqa: BLE001 - error inesperado del propio script o de red
        failed = traceback.format_exc()
        print(failed)

    print()
    contract_ok = True
    if smoke.contract is not None:
        print(smoke.contract.report())
        contract_ok = not smoke.contract.mismatches
        uncovered = smoke.contract.uncovered()
        if uncovered:
            print(f"Operaciones sin cubrir ({len(uncovered)}): " + ", ".join(uncovered))
    for s in smoke.skipped:
        print(f"omitido: {s}")
    verdict = "OK" if failed is None and contract_ok else "FALLO"
    print(f"\n{verdict}: {smoke.passed} pasos superados" + (f"; fallo: {failed.splitlines()[0]}" if failed else ""))

    if args.report:
        write_report(Path(args.report), smoke, failed, verdict)
    return 0 if verdict == "OK" else 1


def write_report(path: Path, smoke: Smoke, failed: str | None, verdict: str) -> None:
    lines = [f"## E2E smoke + contrato: {verdict}", "", f"- Pasos superados: {smoke.passed}"]
    if failed:
        lines += ["- Fallo:", "", "```", failed.strip(), "```"]
    if smoke.contract is not None:
        c = smoke.contract
        lines += ["", "### Contrato", "", "```", c.report(), "```"]
        unc = c.uncovered()
        if unc:
            lines += ["", f"<details><summary>{len(unc)} operaciones sin cubrir</summary>", "",
                      *[f"- `{u}`" for u in unc], "", "</details>"]
    for s in smoke.skipped:
        lines.append(f"- Omitido: {s}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"informe: {path}")


if __name__ == "__main__":
    sys.exit(main())

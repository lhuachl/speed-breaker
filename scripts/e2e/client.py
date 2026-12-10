"""Cliente HTTP mínimo (solo biblioteca estándar) para las pruebas E2E y el
seed de rendimiento. Cada respuesta puede pasar por el verificador de contrato.
"""

from __future__ import annotations

import http.client
import json
import re
import threading
import time
import urllib.parse
from dataclasses import dataclass
from typing import Any, Callable

API_PREFIX = "/api/v1"


@dataclass
class Response:
    """Respuesta ya leída."""

    method: str
    path: str
    status: int
    headers: dict[str, str]
    body: Any
    raw: bytes
    is_json: bool

    def header(self, name: str) -> str | None:
        return self.headers.get(name.lower())


class Client:
    """HTTP/1.1 con keep-alive: una conexión por hilo."""

    def __init__(
        self,
        base_url: str,
        *,
        on_response: Callable[[Response], None] | None = None,
        timeout: float = 30.0,
    ) -> None:
        parsed = urllib.parse.urlsplit(base_url.rstrip("/"))
        if parsed.scheme not in ("http", "https"):
            raise ValueError(f"base URL must be http(s): {base_url!r}")
        self.scheme = parsed.scheme
        self.netloc = parsed.netloc
        self.base_path = parsed.path
        self.timeout = timeout
        self.on_response = on_response
        self._local = threading.local()

    def _conn(self) -> http.client.HTTPConnection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            cls = http.client.HTTPSConnection if self.scheme == "https" else http.client.HTTPConnection
            conn = cls(self.netloc, timeout=self.timeout)
            self._local.conn = conn
        return conn

    def _reset(self) -> None:
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
        self._local.conn = None

    def request(
        self,
        method: str,
        path: str,
        body: Any = None,
        *,
        token: str | None = None,
        headers: dict[str, str] | None = None,
        query: dict[str, Any] | None = None,
        raw_body: bytes | None = None,
    ) -> Response:
        """`path` relativo a la base (incluye `/api/v1` cuando corresponde)."""
        url = self.base_path + path
        if query:
            url += "?" + urllib.parse.urlencode({k: v for k, v in query.items() if v is not None})
        hdrs = {"Accept": "application/json"}
        data = raw_body
        if body is not None:
            data = json.dumps(body).encode()
        if data is not None:
            hdrs["Content-Type"] = "application/json"
        if token:
            hdrs["Authorization"] = f"Bearer {token}"
        hdrs.update(headers or {})

        for attempt in range(3):
            try:
                conn = self._conn()
                conn.request(method, url, body=data, headers=hdrs)
                resp = conn.getresponse()
                raw = resp.read()
                break
            except (http.client.HTTPException, ConnectionError, OSError):
                # Conexión keep-alive cerrada por el servidor: se reintenta con una nueva.
                self._reset()
                if attempt == 2:
                    raise
                time.sleep(0.2 * (attempt + 1))

        resp_headers = {k.lower(): v for k, v in resp.getheaders()}
        ctype = resp_headers.get("content-type", "")
        is_json = "json" in ctype and len(raw) > 0
        parsed: Any = None
        if is_json:
            parsed = json.loads(raw)
        result = Response(
            method=method.upper(),
            path=self.base_path + path,
            status=resp.status,
            headers=resp_headers,
            body=parsed,
            raw=raw,
            is_json=is_json,
        )
        if self.on_response is not None:
            self.on_response(result)
        return result


def wait_ready(base_url: str, timeout_s: float = 120.0) -> None:
    """Espera a que `/ready` responda 200 (base de datos lista y migraciones aplicadas)."""
    client = Client(base_url, timeout=5.0)
    deadline = time.monotonic() + timeout_s
    last = "no response"
    while time.monotonic() < deadline:
        try:
            r = client.request("GET", "/ready")
            if r.status == 200:
                return
            last = f"HTTP {r.status}"
        except OSError as exc:
            last = str(exc)
            client._reset()
        time.sleep(1)
    raise TimeoutError(f"{base_url}/ready not ready after {timeout_s:.0f}s ({last})")


def mailpit_token(mailpit_url: str, email: str, link_path: str, timeout_s: float = 30.0) -> str:
    """Token del correo más reciente a `email` cuyo enlace contiene `link_path`.

    `link_path` distingue el tipo de correo (`/verificar?`, `/invitations/accept?`):
    el mismo buzón recibe varios. Espera a que el worker lo envíe.
    """
    mailpit = Client(mailpit_url)
    pattern = re.compile(re.escape(link_path) + r"token=([A-Za-z0-9_\-]+)")
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        found = mailpit.request("GET", "/api/v1/search", query={"query": f'to:"{email}"'})
        for message in (found.body or {}).get("messages") or []:
            text = mailpit.request("GET", f"/api/v1/message/{message['ID']}").body.get("Text") or ""
            match = pattern.search(text)
            if match:
                return match.group(1)
        time.sleep(0.25)
    raise TimeoutError(f"no email with {link_path} for {email} in Mailpit")

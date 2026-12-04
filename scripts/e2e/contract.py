"""Verificación de contrato: valida cada respuesta JSON contra el documento
OpenAPI que sirve la propia instancia (`/api/v1/openapi.json`).

- Localiza la operación por método y plantilla de ruta (`/x/{id}` ~ `/x/<uuid>`).
- Toma el esquema de la respuesta para el estado devuelto y resuelve los `$ref`
  a `#/components/schemas/...` con el registro de `jsonschema` (OpenAPI 3.1 es
  JSON Schema 2020-12).
- Un estado que el contrato no declara también es un desajuste.
- Modo estricto (por defecto): un campo de la respuesta que el esquema no
  declara es un desajuste. utoipa no emite `additionalProperties: false` en las
  vistas, así que se añade a todo objeto con `properties` antes de validar.
- Formatos `uuid` y `date` comprobados (FormatChecker de jsonschema).
- Las respuestas de error se validan además contra el sobre común
  `{"error": {code, message, details, request_id}}` (README / CONTRIBUTING),
  documentado o no en el contrato.

Los desajustes no detienen el recorrido: se acumulan y se informan al final con
un diff legible (ruta JSON, valor recibido y regla incumplida).
"""

from __future__ import annotations

import copy
import json
import re
from dataclasses import dataclass, field
from typing import Any

from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

# Sobre de error común de la API. No figura en el contrato, así que se define aquí.
ERROR_ENVELOPE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["error"],
    "additionalProperties": False,
    "properties": {
        "error": {
            "type": "object",
            "required": ["code", "message", "details", "request_id"],
            "additionalProperties": False,
            "properties": {
                "code": {"type": "string", "pattern": "^[A-Z][A-Z_]+$"},
                "message": {"type": "string", "minLength": 1},
                "details": {"type": "object"},
                "request_id": {"type": "string", "minLength": 1},
            },
        }
    },
}

HTTP_METHODS = ("get", "post", "put", "patch", "delete", "head", "options")


@dataclass
class Mismatch:
    """Un desajuste entre una respuesta real y el contrato."""

    method: str
    path: str
    status: int
    operation: str
    problems: list[str]

    def render(self) -> str:
        head = f"{self.method} {self.path} -> {self.status} [{self.operation}]"
        return head + "\n" + "\n".join(f"    - {p}" for p in self.problems)


@dataclass
class _Operation:
    method: str
    template: str
    regex: re.Pattern[str]
    operation_id: str
    responses: dict[str, Any]
    literal_segments: int


@dataclass
class ContractChecker:
    """Valida respuestas contra un documento OpenAPI 3.x ya cargado."""

    spec: dict[str, Any]
    strict: bool = True
    mismatches: list[Mismatch] = field(default_factory=list)
    covered: set[tuple[str, str, int]] = field(default_factory=set)
    checked: int = 0

    def __post_init__(self) -> None:
        version = str(self.spec.get("openapi", ""))
        if not version.startswith("3."):
            raise ValueError(f"unsupported OpenAPI version {version!r}")
        if self.strict:
            self.spec = _close_objects(copy.deepcopy(self.spec))
        # Los `$ref` del contrato apuntan a `#/components/...` del propio documento.
        root = Resource.from_contents(self.spec, default_specification=DRAFT202012)
        self._registry = Registry().with_resource("urn:openapi", root)
        self._operations = self._index_operations()
        self._error_validator = Draft202012Validator(ERROR_ENVELOPE_SCHEMA)

    # ------------------------------------------------------------ índice
    def _index_operations(self) -> list[_Operation]:
        ops: list[_Operation] = []
        for template, item in self.spec.get("paths", {}).items():
            for method in HTTP_METHODS:
                op = item.get(method)
                if op is None:
                    continue
                pattern = "^" + re.sub(r"\\\{[^}]+\\\}", "[^/]+", re.escape(template)) + "$"
                literal = sum(1 for s in template.split("/") if s and not s.startswith("{"))
                ops.append(
                    _Operation(
                        method=method.upper(),
                        template=template,
                        regex=re.compile(pattern),
                        operation_id=op.get("operationId", f"{method} {template}"),
                        responses=op.get("responses", {}),
                        literal_segments=literal,
                    )
                )
        return ops

    def all_operations(self) -> list[tuple[str, str]]:
        """Pares (método, plantilla) declarados en el contrato."""
        return [(o.method, o.template) for o in self._operations]

    def _find(self, method: str, path: str) -> _Operation | None:
        candidates = [o for o in self._operations if o.method == method and o.regex.match(path)]
        if not candidates:
            return None
        # `/pages/{id}/blocks` gana a `/pages/{id}` y una ruta literal a una con parámetro.
        return max(candidates, key=lambda o: o.literal_segments)

    # -------------------------------------------------------- validación
    def _schema_for(self, op: _Operation, status: int) -> tuple[bool, dict[str, Any] | None]:
        """(¿estado declarado?, esquema JSON del cuerpo o None si no declara cuerpo)."""
        # Ojo: una respuesta sin cuerpo se serializa como `{}` (falsy): se busca por clave.
        key = next((k for k in (str(status), f"{str(status)[0]}XX") if k in op.responses), None)
        declared = key is not None
        response = op.responses[key] if key else op.responses.get("default")
        if response is None:
            return declared, None
        if "$ref" in response:
            response = self._resolve_pointer(response["$ref"])
        content = response.get("content") or {}
        media = content.get("application/json") or next(
            (v for k, v in content.items() if k.endswith("json")), None
        )
        if not media or "schema" not in media:
            return declared, None
        return declared, media["schema"]

    def _resolve_pointer(self, ref: str) -> dict[str, Any]:
        node: Any = self.spec
        for part in ref.removeprefix("#/").split("/"):
            node = node[part.replace("~1", "/").replace("~0", "~")]
        return node

    def check(self, method: str, path: str, status: int, body: Any, *, is_json: bool) -> None:
        """Valida una respuesta. `path` sin query string ni prefijo de host."""
        method = method.upper()
        path = path.split("?", 1)[0]
        problems: list[str] = []
        op = self._find(method, path)
        if op is None:
            # Una ruta o un método inexistentes (404/405) no están en el contrato por
            # definición: solo se exige el sobre de error. Cualquier otro estado es un
            # endpoint sin documentar.
            if status in (404, 405) and is_json:
                problems = [f"error envelope: {_format_error(e)}" for e in self._error_validator.iter_errors(body)]
            else:
                problems = ["path/method not in the contract"]
            if problems:
                self._record(method, path, status, "<no operation>", problems)
            return
        self.checked += 1
        self.covered.add((op.method, op.template, status))

        declared, schema = self._schema_for(op, status)
        if not declared:
            documented = ", ".join(sorted(op.responses)) or "none"
            problems.append(f"status {status} not documented (documented: {documented})")

        if schema is not None:
            if not is_json:
                problems.append("contract declares a JSON body but the response is not JSON")
            else:
                problems += self._validate(schema, body)
        elif is_json and body is not None and status < 400:
            problems.append(
                "response has a JSON body but the contract declares no content: "
                + _short(body)
            )

        if status >= 400:
            if not is_json:
                problems.append("error response is not JSON (expected the error envelope)")
            else:
                problems += [
                    f"error envelope: {_format_error(e)}"
                    for e in self._error_validator.iter_errors(body)
                ]

        if problems:
            self._record(method, path, status, op.operation_id, problems)

    def _validate(self, schema: dict[str, Any], body: Any) -> list[str]:
        # Los `$ref` del esquema de la respuesta apuntan al documento del contrato;
        # dentro de los componentes se resuelven solos respecto a `urn:openapi`.
        validator = Draft202012Validator(
            _rebase_refs(schema),
            registry=self._registry,
            format_checker=Draft202012Validator.FORMAT_CHECKER,
        )
        return [_format_error(e) for e in sorted(validator.iter_errors(body), key=_error_key)]

    def _record(self, method: str, path: str, status: int, op: str, problems: list[str]) -> None:
        self.mismatches.append(Mismatch(method, path, status, op, problems))

    # ------------------------------------------------------------ informe
    def report(self) -> str:
        lines = [
            f"Contrato: {self.checked} respuestas validadas, "
            f"{len({(m, t) for m, t, _ in self.covered})}/{len(self._operations)} operaciones cubiertas, "
            f"{len(self.mismatches)} desajustes."
        ]
        for m in self.mismatches:
            lines.append(m.render())
        return "\n".join(lines)

    def uncovered(self) -> list[str]:
        hit = {(m, t) for m, t, _ in self.covered}
        return sorted(f"{m} {t}" for m, t in self.all_operations() if (m, t) not in hit)


def _close_objects(node: Any) -> Any:
    """Añade `additionalProperties: false` a los objetos con `properties` que no lo fijan."""
    if isinstance(node, dict):
        for v in node.values():
            _close_objects(v)
        if isinstance(node.get("properties"), dict) and "additionalProperties" not in node:
            node["additionalProperties"] = False
    elif isinstance(node, list):
        for v in node:
            _close_objects(v)
    return node


def _rebase_refs(node: Any) -> Any:
    """`#/components/...` -> `urn:openapi#/components/...` para el registro."""
    if isinstance(node, dict):
        out = {}
        for k, v in node.items():
            if k == "$ref" and isinstance(v, str) and v.startswith("#/"):
                out[k] = "urn:openapi" + v
            else:
                out[k] = _rebase_refs(v)
        return out
    if isinstance(node, list):
        return [_rebase_refs(v) for v in node]
    return node


def _error_key(err: Any) -> tuple[str, str]:
    return ("/".join(map(str, err.absolute_path)), err.message)


def _format_error(err: Any) -> str:
    where = "$" + "".join(f"[{p}]" if isinstance(p, int) else f".{p}" for p in err.absolute_path)
    rule = "/".join(map(str, err.absolute_schema_path))
    return f"at {where}: {err.message} (schema rule: {rule})"


def _short(value: Any, limit: int = 160) -> str:
    text = json.dumps(value, ensure_ascii=False)
    return text if len(text) <= limit else text[: limit - 3] + "..."

"""Pruebas del verificador de contrato con un documento OpenAPI mínimo.

    python3 -m unittest discover -s scripts/e2e -p 'test_*.py'
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from contract import ContractChecker  # noqa: E402

UUID = "01a23e98-b1b4-712d-b4e7-39dabefe1cdb"

SPEC = {
    "openapi": "3.1.0",
    "paths": {
        "/api/v1/things/{id}": {
            "get": {
                "operationId": "get_thing",
                "responses": {
                    "200": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/Thing"}}}},
                    "404": {},
                },
            },
            "delete": {"operationId": "delete_thing", "responses": {"204": {}}},
        },
        "/api/v1/things/{id}/parts": {
            "get": {
                "operationId": "list_parts",
                "responses": {"200": {"content": {"application/json": {"schema": {
                    "type": "object", "required": ["data"],
                    "properties": {"data": {"type": "array", "items": {"$ref": "#/components/schemas/Thing"}}},
                }}}}},
            }
        },
    },
    "components": {"schemas": {
        "Thing": {
            "type": "object", "required": ["id", "amount"],
            "properties": {
                "id": {"type": "string", "format": "uuid"},
                "amount": {"type": "string"},
                "parent": {"oneOf": [{"$ref": "#/components/schemas/Thing"}, {"type": "null"}]},
            },
        }
    }},
}

ERROR = {"error": {"code": "RESOURCE_NOT_FOUND", "message": "nope", "details": {}, "request_id": "req_1"}}


class ContractCheckerTest(unittest.TestCase):
    def check(self, method: str, path: str, status: int, body: object, *, is_json: bool = True) -> list[str]:
        c = ContractChecker(SPEC)
        c.check(method, path, status, body, is_json=is_json)
        return [p for m in c.mismatches for p in m.problems]

    def test_valid_body_with_nested_refs(self) -> None:
        body = {"id": UUID, "amount": "1.00", "parent": {"id": UUID, "amount": "2.00", "parent": None}}
        self.assertEqual(self.check("GET", f"/api/v1/things/{UUID}", 200, body), [])

    def test_missing_required_and_wrong_type(self) -> None:
        problems = self.check("GET", f"/api/v1/things/{UUID}", 200, {"id": UUID, "amount": 1})
        self.assertTrue(any("$.amount" in p and "not of type 'string'" in p for p in problems), problems)
        problems = self.check("GET", f"/api/v1/things/{UUID}", 200, {"id": UUID})
        self.assertTrue(any("'amount' is a required property" in p for p in problems), problems)

    def test_undeclared_field_is_reported_in_strict_mode(self) -> None:
        problems = self.check("GET", f"/api/v1/things/{UUID}", 200, {"id": UUID, "amount": "1", "extra": 1})
        self.assertTrue(any("'extra' was unexpected" in p for p in problems), problems)

    def test_uuid_format(self) -> None:
        problems = self.check("GET", f"/api/v1/things/{UUID}", 200, {"id": "nope", "amount": "1"})
        self.assertTrue(any("$.id" in p and "uuid" in p for p in problems), problems)

    def test_undocumented_status(self) -> None:
        problems = self.check("GET", f"/api/v1/things/{UUID}", 422, ERROR | {"error": {**ERROR["error"], "code": "VALIDATION_FAILED"}})
        self.assertEqual(problems, ["status 422 not documented (documented: 200, 404)"])

    def test_documented_error_needs_the_envelope(self) -> None:
        self.assertEqual(self.check("GET", f"/api/v1/things/{UUID}", 404, ERROR), [])
        problems = self.check("GET", f"/api/v1/things/{UUID}", 404, {"message": "x"})
        self.assertTrue(problems and all(p.startswith("error envelope") for p in problems), problems)

    def test_most_specific_template_and_query_string(self) -> None:
        body = {"data": [{"id": UUID, "amount": "1"}]}
        self.assertEqual(self.check("GET", f"/api/v1/things/{UUID}/parts?limit=5", 200, body), [])

    def test_unknown_route(self) -> None:
        self.assertEqual(self.check("GET", "/api/v1/missing", 404, ERROR), [])
        self.assertEqual(self.check("GET", "/api/v1/missing", 200, {}), ["path/method not in the contract"])

    def test_body_without_declared_content(self) -> None:
        self.assertEqual(self.check("DELETE", f"/api/v1/things/{UUID}", 204, None, is_json=False), [])
        problems = self.check("DELETE", f"/api/v1/things/{UUID}", 204, {"x": 1})
        self.assertTrue(any("declares no content" in p for p in problems), problems)


if __name__ == "__main__":
    unittest.main()

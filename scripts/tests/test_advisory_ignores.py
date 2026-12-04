"""Pruebas de scripts/advisory_ignores.py."""

import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

import advisory_ignores  # noqa: E402

DENY = """\
[advisories]
ignore = [
    { id = "RUSTSEC-0000-0001", reason = "Sin uso. Revisar antes de 2027-03-31." },
    { id = "RUSTSEC-0000-0002", reason = "Sin fecha." },
]
"""


class AdvisoryIgnoresTests(unittest.TestCase):
    def load(self, text: str, today: date):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, "deny.toml")
            path.write_text(text)
            return advisory_ignores.ignored_advisories(path, today)

    def test_entries_need_a_review_date(self):
        ids, errors = self.load(DENY, date(2026, 12, 1))

        self.assertEqual(ids, ["RUSTSEC-0000-0001", "RUSTSEC-0000-0002"])
        self.assertEqual(len(errors), 1)
        self.assertIn("RUSTSEC-0000-0002", errors[0])

    def test_an_expired_exception_is_an_error(self):
        _, errors = self.load(DENY.replace('    { id = "RUSTSEC-0000-0002", reason = "Sin fecha." },\n', ""), date(2027, 4, 1))

        self.assertEqual(len(errors), 1)
        self.assertIn("caducó", errors[0])

    def test_every_exception_in_the_repository_has_a_reason_and_review_date(self):
        # Solo el formato: la caducidad la vigila el workflow de seguridad, no `make test`.
        _, errors = advisory_ignores.ignored_advisories(advisory_ignores.DENY_TOML, date.min)

        self.assertEqual(errors, [])


if __name__ == "__main__":
    unittest.main()

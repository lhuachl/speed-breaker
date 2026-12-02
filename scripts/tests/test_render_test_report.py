"""Pruebas del generador de informes. Ejecutar con:

    python3 -m unittest discover -s scripts/tests
"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

import render_test_report as report  # noqa: E402

FAILING_LOG = """\
   Compiling speed-breaker v0.1.0
     Running unittests src/lib.rs (target/debug/deps/speed_breaker-abc)

running 2 tests
test shared::money::tests::adds ... ok
test shared::money::tests::mixes ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s

     Running tests/identity.rs (target/debug/deps/identity-def)

running 3 tests
test login_works ... ok
test viewer_cannot_write ... FAILED
test slow_case ... ignored

failures:

---- viewer_cannot_write stdout ----

thread 'viewer_cannot_write' panicked at tests/identity.rs:42:5:
assertion `left == right` failed
  left: 200
 right: 403

failures:
    viewer_cannot_write

test result: FAILED. 1 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 1.50s

   Doc-tests speed_breaker

running 0 tests

test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
"""


class ParseTests(unittest.TestCase):
    def test_counts_and_failures_are_extracted_per_suite(self):
        suites = {s.name: s for s in report.parse_tests(FAILING_LOG)}

        self.assertEqual(set(suites), {"unitarias (src)", "identity", "doc-tests (speed_breaker)"})
        identity = suites["identity"]
        self.assertEqual((identity.passed, identity.failed, identity.ignored), (1, 1, 1))
        self.assertEqual(identity.tests["viewer_cannot_write"], "FAILED")
        self.assertIn("left: 200", identity.failures["viewer_cannot_write"])
        self.assertIn("right: 403", identity.failures["viewer_cannot_write"])

    def test_compile_errors_produce_no_suites(self):
        self.assertEqual(report.parse_tests("error[E0308]: mismatched types\n"), [])


class EndToEndTests(unittest.TestCase):
    def render(self, test_log: str, test_status: int) -> tuple[str, dict, int]:
        with tempfile.TemporaryDirectory() as tmp:
            raw, out = Path(tmp, "raw"), Path(tmp, "out")
            raw.mkdir()
            (raw / "test.log").write_text(test_log)
            (raw / "fmt.log").write_text("")
            (raw / "clippy.log").write_text("")
            code = subprocess.run(
                [
                    sys.executable, str(SCRIPTS / "render_test_report.py"),
                    "--raw-dir", str(raw), "--out-dir", str(out),
                    "--fmt-status", "0", "--clippy-status", "0",
                    "--test-status", str(test_status), "--duration", "7",
                ],
                capture_output=True,
                check=False,
            ).returncode
            return (out / "latest.md").read_text(), json.loads((out / "latest.json").read_text()), code

    def test_a_failing_run_is_reported_with_its_message(self):
        markdown, data, code = self.render(FAILING_LOG, test_status=101)

        self.assertEqual(code, 0, "rendering itself must succeed even when tests fail")
        self.assertFalse(data["ok"])
        self.assertEqual(data["totals"], {"passed": 3, "failed": 1, "ignored": 1})
        self.assertIn("❌ HAY FALLOS", markdown)
        self.assertIn("## Pruebas fallidas", markdown)
        self.assertIn("viewer_cannot_write", markdown)
        self.assertIn("right: 403", markdown)

    def test_a_build_failure_shows_the_compiler_output(self):
        markdown, data, _ = self.render("error[E0425]: cannot find value `x`\n", test_status=101)

        self.assertFalse(data["ok"])
        self.assertIn("La compilación de las pruebas falló", markdown)
        self.assertIn("E0425", markdown)


if __name__ == "__main__":
    unittest.main()

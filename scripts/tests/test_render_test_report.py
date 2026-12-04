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
REPO = SCRIPTS.parent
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


LIST_LOG = """\
     Running unittests src/lib.rs (target/debug/deps/speed_breaker-abc)
shared::money::tests::adds: test
modules::pages::domain::tests::titles_are_trimmed_and_bounded: test

2 tests, 0 benchmarks
     Running tests/identity.rs (target/debug/deps/identity-def)
a_viewer_can_read_but_never_write: test
register_creates_exactly_one_personal_workspace: test

2 tests, 0 benchmarks
   Doc-tests speed_breaker
src/shared/money.rs - shared::money::Money (line 12): test

1 test, 0 benchmarks
"""

MINI_CATEGORIES = """\
version = 1
[categories.seguridad]
title = "Seguridad"
[categories.integridad]
title = "Integridad"
[categories.funcional]
title = "Funcional"

[[rules]]
category = "seguridad"
pattern = "viewer|token"

[[rules]]
category = "integridad"
tags = ["funcional"]
pattern = "money|token"

[[defaults]]
path = "tests/identity*.rs"
category = "funcional"
"""


def write_categories(directory: str, text: str) -> Path:
    path = Path(directory, "categories.toml")
    path.write_text(text)
    return path


class CategoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.cats = report.Categories.load(write_categories(self.tmp.name, MINI_CATEGORIES))

    def test_the_first_matching_rule_wins_and_later_ones_become_tags(self):
        self.assertEqual(self.cats.classify("tests/identity.rs", "viewer_cannot_write"), ("seguridad", []))
        self.assertEqual(
            self.cats.classify("tests/identity.rs", "refresh_token_rotates"), ("seguridad", ["integridad"])
        )
        self.assertEqual(self.cats.classify("src/lib.rs", "shared::money::tests::adds"), ("integridad", ["funcional"]))

    def test_without_a_rule_the_file_default_applies(self):
        self.assertEqual(self.cats.classify("tests/identity_extra.rs", "anything"), ("funcional", []))

    def test_without_rule_or_default_the_test_is_uncategorized(self):
        self.assertEqual(self.cats.classify("tests/unknown.rs", "anything"), (report.UNCATEGORIZED, []))

    def test_an_unknown_category_is_rejected(self):
        bad = MINI_CATEGORIES.replace('category = "funcional"', 'category = "otra"')
        with self.assertRaises(report.CategoryError):
            report.Categories.load(write_categories(self.tmp.name, bad))

    def test_an_invalid_regex_is_rejected(self):
        bad = MINI_CATEGORIES.replace('"viewer|token"', '"viewer|(token"')
        with self.assertRaises(report.CategoryError):
            report.Categories.load(write_categories(self.tmp.name, bad))

    def test_the_list_output_of_cargo_is_parsed_per_suite(self):
        suites = {s.source: s for s in report.parse_list(LIST_LOG)}

        self.assertEqual(set(suites), {"src/lib.rs", "tests/identity.rs", "doc-tests/speed_breaker"})
        self.assertIn("a_viewer_can_read_but_never_write", suites["tests/identity.rs"].tests)
        self.assertIn("src/shared/money.rs - shared::money::Money (line 12)", suites["doc-tests/speed_breaker"].tests)


class RepositoryCategoriesTests(unittest.TestCase):
    """El fichero real tests/categories.toml: válido y sin huecos."""

    EXPECTED = {
        "seguridad", "integridad", "concurrencia", "funcional", "validacion", "contrato",
        "resiliencia", "arquitectura", "propiedades", "rendimiento", "e2e",
    }

    @classmethod
    def setUpClass(cls):
        cls.cats = report.Categories.load(report.DEFAULT_CATEGORIES)

    def test_defines_exactly_the_agreed_categories(self):
        self.assertEqual(set(self.cats.order), self.EXPECTED)

    def test_every_test_source_has_a_default_category(self):
        sources = sorted(p.relative_to(REPO).as_posix() for p in (REPO / "tests").glob("*.rs"))
        sources += ["src/lib.rs", "src/main.rs", "doc-tests/speed_breaker"]
        missing = [s for s in sources if self.cats.default_for(s) is None]
        self.assertEqual(missing, [], "añade un [[defaults]] en tests/categories.toml para estos ficheros")

    def test_sample_tests_land_in_the_expected_category(self):
        samples = {
            ("tests/identity.rs", "a_viewer_can_read_but_never_write"): "seguridad",
            ("tests/pages.rs", "search_snippets_escape_block_html"): "seguridad",
            ("tests/finance.rs", "a_reversal_restores_balances_and_happens_only_once"): "integridad",
            ("tests/idempotency.rs", "concurrent_requests_with_the_same_key_run_once"): "concurrencia",
            ("tests/projects.rs", "projects_support_full_crud"): "funcional",
            ("tests/foundation.rs", "unknown_route_uses_the_common_error_envelope"): "validacion",
            ("tests/projects.rs", "project_endpoints_are_in_the_openapi_contract"): "contrato",
            ("tests/jobs.rs", "an_abandoned_running_job_is_recovered"): "resiliencia",
            ("tests/architecture.rs", "the_ownership_map_matches_the_migrations"): "arquitectura",
            ("tests/finance_properties.rs", "random_operation_sequences_keep_the_ledger_consistent"): "propiedades",
            ("tests/perf_api.rs", "list_projects_p95"): "rendimiento",
            ("tests/e2e_flows.rs", "signup_to_first_transaction"): "e2e",
        }
        got = {key: self.cats.classify(*key)[0] for key in samples}
        self.assertEqual(got, samples)


class EndToEndTests(unittest.TestCase):
    def render(self, test_log: str, test_status: int, *extra: str) -> tuple[str, dict, int]:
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
                    "--test-status", str(test_status), "--duration", "7", *extra,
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

    def test_tests_are_grouped_by_category_in_markdown_and_json(self):
        markdown, data, _ = self.render(FAILING_LOG, test_status=101)

        self.assertIn("## Resumen por categoría", markdown)
        self.assertIn("## Pruebas por categoría", markdown)
        by_name = {t["name"]: t for t in data["tests"]}
        self.assertEqual(by_name["viewer_cannot_write"]["category"], "seguridad")
        self.assertEqual(by_name["viewer_cannot_write"]["status"], "FAILED")
        self.assertEqual(by_name["shared::money::tests::adds"]["category"], "integridad")
        seguridad = next(c for c in data["categories"] if c["id"] == "seguridad")
        self.assertEqual((seguridad["failed"], seguridad["ignored"]), (1, 1))
        self.assertEqual(data["gates"]["categories"], 0)

    def test_an_uncategorized_test_fails_only_when_categories_are_required(self):
        with tempfile.TemporaryDirectory() as tmp:
            cats = write_categories(tmp, MINI_CATEGORIES.split("[[defaults]]")[0])
            markdown, data, lenient = self.render(FAILING_LOG, 0, "--categories", str(cats))
            _, _, strict = self.render(FAILING_LOG, 0, "--categories", str(cats), "--require-categories")

        self.assertEqual((lenient, strict), (0, 3))
        self.assertFalse(data["ok"])
        self.assertEqual(data["gates"]["categories"], 1)
        self.assertIn("Pruebas sin categoría", markdown)
        self.assertIn("slow_case", markdown)

    def test_classify_list_exits_non_zero_on_gaps(self):
        with tempfile.TemporaryDirectory() as tmp:
            listing = Path(tmp, "list.txt")
            listing.write_text(LIST_LOG)
            cats = write_categories(tmp, MINI_CATEGORIES)
            run = subprocess.run(
                [sys.executable, str(SCRIPTS / "render_test_report.py"),
                 "--categories", str(cats), "--classify-list", str(listing)],
                capture_output=True, text=True, check=False,
            )

        self.assertEqual(run.returncode, 1)
        self.assertIn("titles_are_trimmed_and_bounded", run.stderr)
        self.assertIn("seguridad", run.stdout)

    def test_a_build_failure_shows_the_compiler_output(self):
        markdown, data, _ = self.render("error[E0425]: cannot find value `x`\n", test_status=101)

        self.assertFalse(data["ok"])
        self.assertIn("La compilación de las pruebas falló", markdown)
        self.assertIn("E0425", markdown)


if __name__ == "__main__":
    unittest.main()

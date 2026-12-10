# Atajos de desarrollo. `make help` lista los objetivos.

.DEFAULT_GOAL := help
.PHONY: help up down run test test-quick test-categories coverage security lint fmt docs docker e2e perf openapi web-install web-dev web-test web-e2e mobile-install mobile-start mobile-test

help: ## Muestra esta ayuda
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-16s %s\n", $$1, $$2}'

up: ## Levanta PostgreSQL y Mailpit de desarrollo
	docker compose up -d db mailpit

down: ## Detiene los servicios de desarrollo
	docker compose down

run: ## Arranca la API (lee .env)
	cargo run

test: ## Formato, clippy y pruebas; informe por categoría en reports/tests/
	python3 -m unittest discover -s scripts/tests -q
	./scripts/test-report.sh

test-quick: ## Solo las pruebas, sin informe
	cargo test

test-categories: ## Reparto de pruebas por categoría (tests/categories.toml), sin ejecutarlas
	@mkdir -p reports/tests
	@cargo test -- --list >reports/tests/list.txt 2>&1 || { cat reports/tests/list.txt; exit 1; }
	@python3 scripts/render_test_report.py --classify-list reports/tests/list.txt

coverage: ## Cobertura con cargo-llvm-cov (HTML, lcov y resumen en reports/coverage/)
	./scripts/coverage.sh

security: ## cargo audit, cargo deny y gitleaks, como el workflow de seguridad
	ignores="$$(python3 scripts/advisory_ignores.py)" && cargo audit --deny warnings $$ignores
	cargo deny --locked check
	gitleaks git --redact --no-banner --config .gitleaks.toml .

lint: ## Clippy con warnings como errores
	cargo clippy --all-targets -- -D warnings

fmt: ## Formatea el código
	cargo fmt

docs: ## Genera la documentación rustdoc en target/doc y la abre
	RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --open

docker: ## Construye la imagen de producción local (speed-breaker:local)
	docker build -t speed-breaker:local .

e2e: ## Smoke E2E + contrato OpenAPI contra la imagen de producción (Docker, puerto 8097)
	./scripts/e2e/run.sh

perf: ## Seed de volumen + latencias con oha + EXPLAIN contra la imagen (requiere oha)
	./scripts/perf/run.sh

openapi: ## Regenera el contrato y el cliente tipado de la web (openapi.json y schema.d.ts)
	cargo run --quiet -- openapi > web/src/lib/api/openapi.json.tmp
	mv web/src/lib/api/openapi.json.tmp web/src/lib/api/openapi.json
	pnpm -C web gen:api

web-install: ## Instala las dependencias de la web (pnpm)
	pnpm -C web install --frozen-lockfile

web-dev: web-install ## Web en desarrollo en http://localhost:4321 (API_URL, por defecto http://localhost:8080)
	pnpm -C web dev

web-test: web-install ## Web: astro check, Biome y Vitest
	pnpm -C web check
	pnpm -C web test

web-e2e: web-install ## Web: Playwright contra API + web + PostgreSQL + Mailpit en Docker (puerto 4398)
	./web/e2e/run.sh

mobile-install: ## Instala las dependencias de la app Android (pnpm)
	pnpm -C mobile install --frozen-lockfile

mobile-start: mobile-install ## App en Expo Go (EXPO_PUBLIC_API_URL=http://<IP-LAN>:8080)
	pnpm -C mobile start

mobile-test: mobile-install ## App: contrato, tsc, Biome y Jest
	pnpm -C mobile check
	pnpm -C mobile test

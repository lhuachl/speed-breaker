# Atajos de desarrollo. `make help` lista los objetivos.

.DEFAULT_GOAL := help
.PHONY: help up down run test test-quick lint fmt docs docker

help: ## Muestra esta ayuda
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-12s %s\n", $$1, $$2}'

up: ## Levanta PostgreSQL y Mailpit de desarrollo
	docker compose up -d db mailpit

down: ## Detiene los servicios de desarrollo
	docker compose down

run: ## Arranca la API (lee .env)
	cargo run

test: ## Formato, clippy y pruebas; genera el informe en reports/tests/
	python3 -m unittest discover -s scripts/tests -q
	./scripts/test-report.sh

test-quick: ## Solo las pruebas, sin informe
	cargo test

lint: ## Clippy con warnings como errores
	cargo clippy --all-targets -- -D warnings

fmt: ## Formatea el código
	cargo fmt

docs: ## Genera la documentación rustdoc en target/doc y la abre
	RUSTDOCFLAGS="-D warnings" cargo doc --no-deps --open

docker: ## Construye la imagen de producción local (speed-breaker:local)
	docker build -t speed-breaker:local .

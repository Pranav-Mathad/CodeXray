.PHONY: setup check lint fmt test contracts web web-check help

help:
	@echo "make setup      install Python and web dependencies"
	@echo "make check      everything CI runs"
	@echo "make test       Python tests"
	@echo "make lint       ruff"
	@echo "make fmt        format Python and web code"
	@echo "make contracts  regenerate schemas/, the fixture bundle and the web types"
	@echo "make web        run the web app against the synthetic fixture"

setup:
	uv sync
	cd web && npm ci

check: lint test web-check

lint:
	uv run ruff check .

fmt:
	uv run ruff check --fix .
	uv run ruff format .
	cd web && npm run fmt

test:
	uv run pytest

# Run after any change to src/codexray/core/contracts.py, then commit the results.
contracts:
	uv run codexray contracts-export
	uv run python scripts/make_fixture_bundle.py
	cd web && npm run contracts

web:
	cd web && npm run dev

web-check:
	cd web && npm run contracts:check && npm run typecheck && npm test && npm run build

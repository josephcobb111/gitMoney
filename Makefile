SHELL := /bin/bash
PYTHON := backend/.venv/bin/python
PYTEST := backend/.venv/bin/pytest
RUFF := backend/.venv/bin/ruff
BLACK := backend/.venv/bin/black
ISORT := backend/.venv/bin/isort
FLAKE8 := backend/.venv/bin/flake8
MYPY := backend/.venv/bin/mypy

.PHONY: help setup test lint format typecheck build run check clean

help:
	@echo "gitMoney targets:"
	@echo "  make setup      Install backend (with dev tools) and frontend dependencies"
	@echo "  make test       Run pytest with coverage report (>=80%)"
	@echo "  make lint       Run ruff and flake8 on backend"
	@echo "  make format     Format backend Python files with isort, black, and ruff"
	@echo "  make typecheck  Run mypy on backend and tsc on frontend"
	@echo "  make build      Build production frontend bundle"
	@echo "  make check      Run full QA suite (lint + typecheck + test + frontend build)"
	@echo "  make run        Launch gitMoney locally on http://127.0.0.1:8000"

setup:
	python3 -m venv backend/.venv
	backend/.venv/bin/pip install --upgrade pip
	backend/.venv/bin/pip install -e ".[dev]"
	npm --prefix frontend install

test:
	$(PYTEST)

lint:
	$(RUFF) check backend
	$(FLAKE8) --config=setup.cfg backend/app

format:
	$(ISORT) --profile black --line-length 140 backend
	$(BLACK) --line-length 140 backend
	$(RUFF) format backend

typecheck:
	$(MYPY) --config-file=pyproject.toml backend/app
	cd frontend && npx tsc -p tsconfig.json --noEmit

build:
	npm --prefix frontend run build

check: lint typecheck test build

run:
	./start.sh

clean:
	rm -rf htmlcov .coverage .pytest_cache .mypy_cache .ruff_cache frontend/dist

# AGENTS.md

`gitMoney` is a **local-first, strictly offline** personal finance application built with **Python (FastAPI + SQLite)** and **React (TypeScript + Tailwind CSS + Recharts)**. It streamlines monthly expense tracking via a **Statement Import → Review & Approve Queue → Ledger + Cashflow / Monthly Spending** workflow while preserving full backwards compatibility with a 5-column Google Sheets ledger.

This file provides repository instructions, architecture context, and domain invariants for coding agents (Antigravity/Gemini, Claude Code, Codex/ChatGPT, and similar tools).

## Workflow Guidelines
- **Scope & Communication:** Keep responses concise, avoid unrelated edits outside the requested task, and ask for clarification when requirements are ambiguous.
- **Public Repository & Privacy (CRITICAL):** This is a **public** repository. Never commit, print into tracked docs, or hardcode personal financial data, real transaction names, real account numbers, real budget figures, personal/family/business names, Google Sheet IDs, or email addresses. All local financial data lives exclusively in gitignored paths (`data/gitmoney.db`, `*.csv`, `local_config*.json`). Always use synthetic merchants and categories (e.g., `Corner Market`, `City Electric`, `SideBusiness`) in tests, docs, and examples.
- **Live Local Database Safety:** Never wipe, overwrite, or mutate `data/gitmoney.db` during automated tests or development experiments. Tests must always isolate SQLite via the `GITMONEY_DB_PATH` environment variable (pointing to `tmp_path`).
- **Strictly Offline & Free by Default:** Do not introduce paid services, external bank aggregators (Plaid, etc.), or cloud LLM calls unless explicitly requested by the user.
- **Changelog:** Update `CHANGELOG.md` for user-visible features, fixes, or breaking changes.

## Execution Environment
- **Backend Python venv:** `backend/.venv/` (Python 3.10+, tested on 3.12; install runtime + dev/QA tools via `backend/.venv/bin/pip install -e ".[dev]"`).
- **Frontend Node/npm:** `frontend/` (Node 20+, Vite 6, React 18, TypeScript 5.7, Tailwind CSS v4).
- **Database path override:** `GITMONEY_DB_PATH` env var overrides the default `data/gitmoney.db`.

## Common Commands
- **Run full QA suite (lint + typecheck + pytest coverage + frontend build):**
  ```bash
  make check
  ```
- **Tests & Coverage (enforces >= 80% coverage on `backend/app`):**
  ```bash
  make test
  # Or without coverage plugin:
  backend/.venv/bin/pytest -o addopts="-vv -ra"
  ```
- **Linting & Formatting (140-char line length):**
  ```bash
  make lint
  make format
  ```
- **Type Checking (backend mypy + frontend tsc):**
  ```bash
  make typecheck
  ```
- **Build & Run Locally (serves built React SPA + API on `http://127.0.0.1:8000`):**
  ```bash
  make build
  ./start.sh
  ```
- **Live Frontend Dev Mode (hot reload on `http://127.0.0.1:5173`, proxies `/api` to `:8000`):**
  ```bash
  cd backend && .venv/bin/uvicorn app.main:app --reload
  cd frontend && npm run dev
  ```
- **Pre-commit hooks:**
  ```bash
  backend/.venv/bin/pre-commit run --all-files
  ```

## Repository Structure
- `backend/app/`: FastAPI backend & domain logic
  - `_version.py`: Single-source package version (`__version__`, tracked by `.bumpversion.cfg`).
  - `main.py`: FastAPI app setup, CORS, router mounting, `/api/health`, and static SPA serving from `frontend/dist/`.
  - `database.py`: SQLite WAL connection management, schema initialization (`init_db`), `db_session` context manager, `ensure_category_exists`, Google Sheets timestamp/date formatters, and deterministic category color palette.
  - `models.py`: Pydantic v2 request/response schemas for transactions, splits, CSV preview/mapping, pending review items, rules, categories, settings, and quick exclusion toggles.
  - `parsers.py`: Bank CSV parsers (`preview_csv`, `parse_csv_transactions`, `detect_institution_and_mapping`), date/amount normalization, transfer/payment detection (`TRANSFER_PATTERNS`), and exact-hash + fuzzy duplicate detection (`find_duplicate_transaction`).
  - `categorizer.py`: Strictly offline 3-layer hybrid `OfflineCategorizer` (explicit/auto-learned rules → normalized historical consensus → scikit-learn word+char TF-IDF + `ComplementNB`), plus `learn_from_approval` and `AMBIGUOUS_MERCHANTS` safeguards.
  - `services.py`: Recency-ranked category listing (`get_categories_ranked`), Cashflow Analyzer (`get_cashflow_analysis`), Monthly Spending vs. Budget + multi-month trends (`get_monthly_spending`), and backwards-compatible 5-column Google Sheets CSV export (`export_sheets_csv`).
  - `routers/`:
    - `transactions.py`: Ledger listing/filtering/sorting, manual entry (`POST /api/transactions`), inline editing, deletion, and transaction splitting.
    - `imports.py`: CSV preview/upload, batch listing/deletion, review queue listing/editing, approve, skip, restore, split, bulk high-confidence approve, and re-scoring.
    - `analytics.py`: `/api/analytics/date-bounds`, `/api/analytics/cashflow`, `/api/analytics/monthly`.
    - `categories.py`: Recency-ranked categories CRUD + Living Expense and monthly budget updates.
    - `rules.py`: Explicit and auto-learned merchant categorization rules CRUD.
    - `settings.py`: App preferences (`recent_window_months`, `top_categories_limit`, `monthly_income`) and generalized Quick Exclusion Toggles (`saved_filter_toggles`).
    - `export.py`: Backwards-compatible Google Sheets CSV download (`/api/export/sheets-csv`) and sync marker reset.
- `backend/scripts/import_history.py`: Generic CLI importer for seeding local SQLite from any 5-column Google Form Responses CSV plus an optional untracked JSON config for budgets, Living Expense exclusions, and quick toggles.
- `backend/tests/`: Pytest test suite using 100% synthetic data (`test_core.py`, `test_quality.py`).
- `frontend/src/`: Monarch-inspired minimal React + TypeScript + Tailwind SPA
  - `App.tsx`: Top-level navigation, metadata loading, global Quick Exclusion Toggle state, drill-down routing to filtered Ledger, and global Add Transaction modal.
  - `api.ts`, `types.ts`, `utils.ts`: Typed API client, domain interfaces, currency/date formatters.
  - `components/`: `Layout.tsx` (sidebar + global quick-filter toggle bar + Resolve Other trigger), `CategoryPicker.tsx` (top recent categories + *"Show all"* toggle + live search + optional `dropUp`), `ReviewCardModal.tsx` (pop-up card triage opened automatically after CSV import, inline *"Show all"* category expansion, HSA toggle, Recommended Skip as default `Enter` action), `ResolveOtherModal.tsx` (dedicated second-pass card workflow to eliminate `"Other"` transactions), `AddTransactionModal.tsx`, `SplitModal.tsx`.
  - `pages/`: `MonthlySpendingPage.tsx`, `CashflowPage.tsx`, `ReviewQueuePage.tsx`, `LedgerPage.tsx`, `RulesPage.tsx`, `SettingsPage.tsx`.
- `start.sh` & `start.command`: Single-command / double-clickable macOS launcher.
- `pyproject.toml`, `setup.cfg`, `.coveragerc`, `.pre-commit-config.yaml`, `.bumpversion.cfg`, `Makefile`, `.github/workflows/ci.yml`: QA, coverage, versioning, and CI configuration.

## SQLite Schema & Key Domain Invariants
Preserve these invariants when modifying backend or frontend code:
1. **Expense Sign Convention:**
   - Outflows / expenses are **positive** (`+49.19`); refunds, credits, and reimbursements are **negative** (`-15.76`).
   - Bank CSV parsers normalize into this convention: Capital One Credit Card maps `Debit -> +` and `Credit -> -`; Capital One Bank uses `Transaction Type` (`Debit -> +`, `Credit -> -`); Relay exports outflows as negative numbers, so `detect_institution_and_mapping` sets `invert_sign = True` when the majority of rows are negative.
2. **Living Expenses Formula (`Cashflow Analyzer`):**
   - `categories.is_living_expense` (boolean, editable in Settings) controls which categories count toward Living Expenses.
   - `living_expenses_annualized` mirrors the spreadsheet's `DATEDIF` formula exactly:
     `(living_expenses_actual / max((end_date - start_date).days, 1)) * 365.0`.
   - Always preserve both `living_expenses_actual` and `living_expenses_annualized` in `/api/analytics/cashflow`.
3. **Backwards-Compatible Google Sheets CSV Export:**
   - Must output exact headers: `Timestamp,Transaction Name,Date,Category,How much did it cost?`
   - `Date` is formatted as `M/D/YYYY` (no leading zeros); `Timestamp` preserves Google Form style `M/D/YYYY H:MM:SS`; `Amount` is plain numeric without `$` or commas.
   - `transactions.exported_at` tracks sync status: historical imports are marked exported on seed, while newly approved CSV imports and manual entries start with `exported_at = NULL` so `"Only new since last export"` works cleanly.
4. **Generalized Quick Exclusion Toggles:**
   - Stored in `saved_filter_toggles` (`label`, `category_name`, `default_included`, `sort_order`).
   - Never hardcode personal or business category names in source code; all toggle behavior must remain data-driven via `/api/settings/toggles` and `excluded_categories` query params across `/api/analytics/*` and `/api/transactions`.
5. **Offline Categorization Safeguards:**
   - `OfflineCategorizer` caches its trained scikit-learn pipeline in memory keyed by `(db_file, count, max_id)` and calls `.invalidate()` whenever transactions mutate.
   - Multi-category retailers and P2P platforms in `AMBIGUOUS_MERCHANTS` (e.g., Amazon, Target, Walmart, Zelle, Venmo, CashApp, PayPal) must **never** be auto-locked into a rigid auto-learned rule and have their predicted confidence capped below `0.80` so they stay visible in the Review Queue for manual renaming/categorization.
6. **Smart Category Ranking:**
   - `/api/categories` sorts categories by `(recent_count DESC, total_count DESC, name ASC)` anchored to the latest transaction date in SQLite (`recent_window_months`, default `18`), flagging the top `top_categories_limit` (default `12`) as `is_top = True`.
7. **Clean Display Names & Raw Statement Context:**
   - `clean_display_name` strips bank boilerplate prefixes (`Withdrawal from ...`, `Debit Card Purchase - ...`, `ACH Withdrawal - ...`, store `#` / order `*` codes) so proposed transaction names are concise and human-readable (e.g., `"Withdrawal from Metro Gas QGC"` → `"Metro Gas QGC"`).
   - `raw_description` is preserved in SQLite (`transactions` and `pending_transactions`) for reconciliation, duplicate detection, and rule matching, hidden in table lists, and displayed subtly at the bottom of `ReviewCardModal` / `ResolveOtherModal` cards to help identify vague merchants (e.g., `Apple 9.99`).
8. **Recommended Skip Safety & Multi-CSV Import:**
   - Rows flagged with `is_duplicate` or `is_likely_transfer` recommend **Skip** as the primary action (and default `Enter` key action) so fast review never accidentally logs credit card payments, transfers, or duplicates.
   - `ReviewQueuePage` supports multi-file CSV drag-and-drop/selection and opens `ReviewCardModal` automatically right after import.
9. **Account Defaults & First-Pass `"Other"` Deferral:**
   - `app_settings['account_default_categories']` (JSON map of lowercase account substring → default category, editable in Settings; defaults to `{}` in public repo) runs right after explicit manual rules so dedicated accounts (e.g., a business checking account) propose their default category with high confidence (`0.93`).
   - Merchants listed in `app_settings['defer_to_other_merchants']` (default `["amazon", "amzn", "instacart", "venmo"]`, configurable in Settings) default to `"Other"` on first-pass import (unless overridden by an explicit manual rule or account default) and are excluded from auto-learned rule locking.
   - `ResolveOtherModal` provides a dedicated card-based second pass (with timeframe filter, inline rename, split, HSA toggle, and full category expansion) to eliminate `"Other"` transactions.
10. **HSA Reimbursement Tracking & Prediction:**
    - `transactions.is_hsa_eligible` and `pending_transactions.is_hsa_eligible` (auto-migrated non-destructively in `init_db`) track HSA-eligible expenses across Card Review, List Review, Manual Entry, Split, and Ledger, with an `HSA Eligible Only` filter and `/api/export/hsa-csv` export (leaving the 5-column Google Sheets export unchanged).
    - `OfflineCategorizer.predict_hsa_eligible` automatically pre-suggests HSA eligibility offline using previously marked HSA merchants, Health/Medical/Dental/Vision categories, and medical/pharmacy keywords while excluding non-eligible items (insurance premiums, gyms, spas) and transfers.
    - `POST /api/imports/batches/cancel-all` cancels all in-progress multi-file imports in one action without modifying already-approved ledger transactions.

## Roadmap / Future Enhancements
Planned future enhancements discussed with the user (do not build unless asked):
- **Budget planner tab** (income, pre-tax/post-tax deductions, recurring bill definitions)
- **Net Worth tracking** (point-in-time assets/liabilities + historical snapshots)
- **Wealth Plan & Financial Goals** views
- Additional statement parsers (e.g., PDF statements or OFX/QFX) if needed beyond CSV

## Code Conventions
- **Formatting:** Max line length `140` characters (`black`, `isort --profile black`, `ruff`, `flake8`).
- **Imports:** Absolute imports only (`from app...`), enforced by `ruff` (`TID252: ban-relative-imports = "all"`).
- **Docstrings:** Google style.
- **Test Coverage:** Maintain at least `80%` coverage on `backend/app` (`pytest` enforces `--cov-fail-under=80`).
- **Frontend:** Strict TypeScript (`tsc -b` must pass cleanly with zero errors).

# gitMoney

A clean, local-first, 100% offline personal finance app built with **Python (FastAPI + SQLite)** and **React (TypeScript + Tailwind CSS)**.

Designed to replace manual transaction entry with a fast **Statement Import → Review & Approve → Cashflow & Monthly Spending** workflow — while keeping all financial data strictly local on your machine.

## Features (v1)

- **Strictly Local & Offline**: All transactions, rules, budgets, and ML categorization stay on your machine in a single SQLite file (`data/gitmoney.db`, gitignored by default). Zero cloud APIs, zero bank-credential sharing, zero fees.
- **CSV Statement Import**: Built-in parsers for **Capital One** (Credit Card & Checking/Savings) and **Relay**, plus a flexible **Generic CSV** mapper for any bank export. Automatically flags potential duplicates and internal transfers/credit card payments.
- **Offline Auto-Categorization**: Hybrid categorization engine combining user-editable merchant rules with a local TF-IDF + Naive Bayes classifier trained on your own transaction history. Learns automatically as you review.
- **Fast Review Queue**: Keyboard-friendly triage interface to approve, rename (e.g., adding item details to vague merchant strings), re-categorize, skip, split, or bulk-approve high-confidence transactions.
- **Smart Category Picker**: Frequently used recent categories float to the top with a one-click toggle to reveal all categories.
- **Full Ledger & Quick Manual Entry**: Searchable, filterable transaction history plus a quick-add modal for one-off cash, Venmo, or CashApp expenses.
- **Cashflow Analyzer & Monthly Spending**: Custom date-range cashflow breakdown with configurable **Annualized Living Expenses**, generalized **Quick Exclusion Toggles** (e.g., toggle a business or project category on/off globally), monthly budget vs. actual progress bars, and multi-month spending trends.
- **Backwards-Compatible CSV Export**: Export all rows, a date range, or only new transactions since your last export in the classic 5-column Google Form / Sheets format (`Timestamp`, `Transaction Name`, `Date`, `Category`, `How much did it cost?`).

## Privacy First

The `.gitignore` excludes `data/`, `*.db`, `*.sqlite*`, `*.csv`, `*.pdf`, `*.xlsx`, and local config files so personal financial data is never pushed to GitHub.

## Quick Start (macOS / Linux)

### 1. Backend Setup

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Frontend Setup

```bash
cd frontend
npm install
npm run build
```

### 3. Run the App

Double-click `start.command` on macOS, or run from the terminal:

```bash
./start.sh
```

Then open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.

For live-reloading frontend development, run the backend (`uvicorn app.main:app --reload`) and frontend (`cd frontend && npm run dev`) separately and open [http://127.0.0.1:5173](http://127.0.0.1:5173).

## Importing Existing Spreadsheet History

If you have an existing CSV exported from Google Sheets with columns `Timestamp, Transaction Name, Date, Category, How much did it cost?`:

```bash
cd backend
source .venv/bin/activate
python scripts/import_history.py --csv /path/to/your_history.csv
```

Optionally pass `--config /path/to/local_config.json` to initialize monthly budgets, Living Expenses category flags, and default Quick Exclusion Toggles.

## Running Tests & Quality Checks

Install development tools once:

```bash
backend/.venv/bin/pip install -e ".[dev]"
```

Then run the full QA suite (`ruff`, `flake8`, `mypy`, `pytest` with >=80% coverage, and frontend `tsc` + Vite build):

```bash
make check
```

See [AGENTS.md](AGENTS.md) for architecture notes and domain invariants, and [CHANGELOG.md](CHANGELOG.md) for release history.

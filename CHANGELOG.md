# Changelog

All notable changes to **gitMoney** are documented in this file.

## 0.1.0

Initial v1 release of **gitMoney** — local-first, strictly offline personal finance application.

### What's Included
- **Statement Import & Parsers**: Capital One (credit card & checking/savings), Relay business checking, and generic auto-mapped CSV importer with duplicate and transfer/payment detection.
- **Offline Auto-Categorization**: 3-layer local engine combining explicit/auto-learned merchant rules, normalized historical consensus, and local TF-IDF + ComplementNB classification.
- **Review & Approve Queue**: Monarch-inspired triage UI with inline merchant renaming, smart recency-ranked category picker, confidence pills, split transactions, skip/restore, and bulk high-confidence approval.
- **Ledger & Manual Entry**: Searchable, sortable transaction ledger with inline editing, splitting, and a quick-add modal for Venmo/CashApp/cash expenses.
- **Cashflow Analyzer & Monthly Spending**: Custom date-range cashflow breakdown with configurable Annualized Living Expenses, generalized Quick Exclusion Toggles, monthly budget progress bars, and 12-month trend charts.
- **Backwards-Compatible Export**: 5-column Google Sheets CSV export supporting unexported-only, date-range, and full exports.
- **Project Infrastructure**: Standardized `pyproject.toml`, `setup.cfg`, `.coveragerc`, `.pre-commit-config.yaml`, `Makefile`, GitHub Actions CI, `AGENTS.md`, and automated test coverage enforcement.

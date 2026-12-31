#!/usr/bin/env python3
"""Import historical 5-column Google Sheets Form Responses CSV into local gitMoney SQLite DB.

Usage:
    python scripts/import_history.py --csv /path/to/form_responses.csv [--config /path/to/local_config.json] [--reset]

The optional local_config.json (kept untracked / gitignored) supports:
{
  "monthly_income": 0,
  "living_expense_excluded": ["Savings", "Retirement"],
  "monthly_budgets": {"Housing": 2000, "Food": 600},
  "quick_toggles": [{"label": "Business", "category_name": "Business", "default_included": true}]
}
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.database import db_session, ensure_category_exists, format_sheets_timestamp, init_db, utc_now_iso
from app.parsers import parse_amount, parse_date_iso
from app.services import set_setting


def import_history(
    csv_path: Path,
    config_path: Path | None = None,
    reset: bool = False,
    min_year: int = 2000,
    mark_exported: bool = True,
) -> dict[str, int]:
    init_db()
    config = json.loads(config_path.read_text(encoding="utf-8")) if config_path and config_path.exists() else {}

    imported = 0
    skipped = 0
    now = utc_now_iso()
    exported_val = now if mark_exported else None

    with db_session() as conn:
        if reset:
            conn.execute("DELETE FROM pending_transactions")
            conn.execute("DELETE FROM import_batches")
            conn.execute("DELETE FROM transactions")
            conn.execute("DELETE FROM saved_filter_toggles")
            conn.execute("DELETE FROM categories")

        with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                name = (row.get("Transaction Name") or "").strip()
                raw_date = (row.get("Date") or "").strip()
                category = (row.get("Category") or "").strip()
                raw_amt = row.get("How much did it cost?") or ""
                timestamp = (row.get("Timestamp") or "").strip() or format_sheets_timestamp()

                iso_date = parse_date_iso(raw_date)
                amount = parse_amount(raw_amt)
                if not name or not iso_date or amount is None or not category:
                    skipped += 1
                    continue

                year = int(iso_date[:4])
                if year < min_year:
                    skipped += 1
                    continue

                cat = ensure_category_exists(conn, category)
                conn.execute(
                    """
                    INSERT INTO transactions
                        (timestamp, name, raw_description, date, category, amount, account, source, notes, exported_at, created_at)
                    VALUES (?, ?, NULL, ?, ?, ?, 'Historical Import', 'historical_import', '', ?, ?)
                    """,
                    (timestamp, name, iso_date, cat, round(float(amount), 2), exported_val, now),
                )
                imported += 1

        # Apply optional local configuration (never stored in git)
        excluded_living = {c.strip() for c in config.get("living_expense_excluded", []) if c and c.strip()}
        for cat_name in excluded_living:
            ensure_category_exists(conn, cat_name)
            conn.execute("UPDATE categories SET is_living_expense = 0 WHERE name = ?", (cat_name,))

        for cat_name, budget_amt in config.get("monthly_budgets", {}).items():
            ensure_category_exists(conn, cat_name)
            conn.execute(
                "UPDATE categories SET monthly_budget = ? WHERE name = ?",
                (round(float(budget_amt), 2), cat_name),
            )

        if "monthly_income" in config:
            set_setting(conn, "monthly_income", f"{float(config['monthly_income']):.2f}")

        if "account_default_categories" in config and isinstance(config["account_default_categories"], dict):
            acct_map = {
                str(k).strip().lower(): ensure_category_exists(conn, str(v))
                for k, v in config["account_default_categories"].items()
                if str(k).strip() and str(v).strip()
            }
            set_setting(conn, "account_default_categories", json.dumps(acct_map))

        for idx, toggle in enumerate(config.get("quick_toggles", []), start=1):
            cat_name = ensure_category_exists(conn, toggle["category_name"])
            conn.execute(
                """
                INSERT INTO saved_filter_toggles (label, category_name, default_included, sort_order, created_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(category_name) DO UPDATE SET
                    label = excluded.label,
                    default_included = excluded.default_included
                """,
                (
                    toggle["label"],
                    cat_name,
                    1 if toggle.get("default_included", True) else 0,
                    idx,
                    now,
                ),
            )

        if mark_exported and imported > 0:
            set_setting(conn, "last_sheets_export_at", now)

    return {"imported": imported, "skipped": skipped}


def main() -> None:
    parser = argparse.ArgumentParser(description="Import historical transactions CSV into gitMoney SQLite database.")
    parser.add_argument("--csv", required=True, type=Path, help="Path to 5-column Form Responses CSV")
    parser.add_argument("--config", type=Path, default=None, help="Optional local JSON config for budgets & toggles")
    parser.add_argument("--reset", action="store_true", help="Clear existing transactions/categories before importing")
    parser.add_argument("--min-year", type=int, default=2000, help="Skip malformed dates older than this year")
    args = parser.parse_args()

    stats = import_history(args.csv, args.config, reset=args.reset, min_year=args.min_year)
    print(f"Imported {stats['imported']} transactions (skipped {stats['skipped']}).")


if __name__ == "__main__":
    main()

"""SQLite database initialization and connection helpers for gitMoney."""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = REPO_ROOT / "data" / "gitmoney.db"

# Curated, visually cohesive palette inspired by modern personal finance apps
CATEGORY_PALETTE = [
    "#0F766E",  # deep teal
    "#2563EB",  # royal blue
    "#7C3AED",  # violet
    "#D97706",  # warm amber
    "#DC2626",  # crimson
    "#059669",  # emerald
    "#0284C7",  # sky blue
    "#DB2777",  # rose
    "#4F46E5",  # indigo
    "#EA580C",  # burnt orange
    "#65A30D",  # olive green
    "#0891B2",  # cyan
    "#9333EA",  # purple
    "#CA8A04",  # ochre
    "#E11D48",  # ruby
    "#475569",  # slate
]


def get_db_path() -> Path:
    env_path = os.environ.get("GITMONEY_DB_PATH")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def format_sheets_timestamp(dt: datetime | None = None) -> str:
    """Format timestamp like Google Forms: M/D/YYYY H:MM:SS."""
    target = dt or datetime.now()
    return f"{target.month}/{target.day}/{target.year} {target.hour}:{target.minute:02d}:{target.second:02d}"


def format_sheets_date(iso_date: str) -> str:
    """Convert YYYY-MM-DD to M/D/YYYY for Google Sheets compatibility."""
    parts = iso_date.split("-")
    if len(parts) != 3:
        return iso_date
    year, month, day = int(parts[0]), int(parts[1]), int(parts[2])
    return f"{month}/{day}/{year}"


def pick_category_color(name: str) -> str:
    idx = sum(ord(ch) for ch in name) % len(CATEGORY_PALETTE)
    return CATEGORY_PALETTE[idx]


def get_connection() -> sqlite3.Connection:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Create tables and indexes if they do not exist."""
    with db_session() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                is_living_expense INTEGER NOT NULL DEFAULT 1,
                monthly_budget REAL NOT NULL DEFAULT 0.0,
                color TEXT NOT NULL DEFAULT '#475569',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS import_batches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                institution TEXT NOT NULL,
                account_label TEXT NOT NULL DEFAULT '',
                row_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                name TEXT NOT NULL,
                raw_description TEXT,
                date TEXT NOT NULL,
                category TEXT NOT NULL,
                amount REAL NOT NULL,
                account TEXT NOT NULL DEFAULT 'Manual',
                account_number TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'manual',
                import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,
                external_hash TEXT,
                notes TEXT NOT NULL DEFAULT '',
                is_hsa_eligible INTEGER NOT NULL DEFAULT 0,
                exported_at TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS pending_transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
                raw_description TEXT NOT NULL,
                proposed_name TEXT NOT NULL,
                date TEXT NOT NULL,
                amount REAL NOT NULL,
                account TEXT NOT NULL DEFAULT '',
                account_number TEXT NOT NULL DEFAULT '',
                proposed_category TEXT NOT NULL,
                confidence REAL NOT NULL DEFAULT 0.0,
                confidence_level TEXT NOT NULL DEFAULT 'low',
                reason TEXT NOT NULL DEFAULT '',
                is_duplicate INTEGER NOT NULL DEFAULT 0,
                duplicate_of_id INTEGER,
                is_likely_transfer INTEGER NOT NULL DEFAULT 0,
                transfer_reason TEXT NOT NULL DEFAULT '',
                is_hsa_eligible INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending',
                approved_transaction_id INTEGER,
                external_hash TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS categorization_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pattern TEXT NOT NULL,
                match_type TEXT NOT NULL DEFAULT 'contains',
                category TEXT NOT NULL,
                rename_to TEXT NOT NULL DEFAULT '',
                priority INTEGER NOT NULL DEFAULT 100,
                hit_count INTEGER NOT NULL DEFAULT 0,
                is_auto_learned INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS saved_filter_toggles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                label TEXT NOT NULL,
                category_name TEXT NOT NULL UNIQUE,
                default_included INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date DESC);
            CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category);
            CREATE INDEX IF NOT EXISTS idx_tx_hash ON transactions(external_hash);
            CREATE INDEX IF NOT EXISTS idx_tx_exported ON transactions(exported_at);
            CREATE INDEX IF NOT EXISTS idx_pending_batch ON pending_transactions(batch_id);
            CREATE INDEX IF NOT EXISTS idx_pending_status ON pending_transactions(status);
            CREATE INDEX IF NOT EXISTS idx_rules_priority ON categorization_rules(priority ASC, id ASC);
            """)

        # Non-destructive schema migrations for existing local SQLite databases
        _ensure_column(conn, "transactions", "is_hsa_eligible", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "pending_transactions", "is_hsa_eligible", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "transactions", "account_number", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "pending_transactions", "account_number", "TEXT NOT NULL DEFAULT ''")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tx_hsa ON transactions(is_hsa_eligible)")

        defaults = {
            "recent_window_months": "18",
            "top_categories_limit": "12",
            "monthly_income": "0",
            "last_sheets_export_at": "",
            "defer_to_other_merchants": '["amazon", "amzn", "instacart", "venmo"]',
            "account_default_categories": "{}",
        }
        for key, value in defaults.items():
            conn.execute(
                "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
                (key, value),
            )


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    existing = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in existing:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def ensure_category_exists(conn: sqlite3.Connection, category_name: str) -> str:
    clean = category_name.strip() or "Other"
    conn.execute(
        """
        INSERT OR IGNORE INTO categories (name, is_living_expense, monthly_budget, color, created_at)
        VALUES (?, 1, 0.0, ?, ?)
        """,
        (clean, pick_category_color(clean), utc_now_iso()),
    )
    return clean

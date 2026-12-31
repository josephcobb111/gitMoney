"""Core domain services: category ranking, Cashflow Analyzer, Monthly Spending, Sheets CSV export."""

from __future__ import annotations

import calendar
import csv
import io
import sqlite3
from datetime import date, datetime, timedelta
from typing import Optional

from app.database import format_sheets_date, utc_now_iso
from app.models import CategoryOut


def get_setting(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def get_categories_ranked(conn: sqlite3.Connection) -> list[CategoryOut]:
    """Return categories sorted by recent usage first, with top N marked for quick pickers."""
    recent_months = int(get_setting(conn, "recent_window_months", "18") or "18")
    top_limit = int(get_setting(conn, "top_categories_limit", "12") or "12")

    # Anchor recency window to the latest transaction date in the DB (falls back to today)
    latest_row = conn.execute("SELECT MAX(date) AS max_date FROM transactions").fetchone()
    if latest_row and latest_row["max_date"]:
        try:
            anchor = datetime.strptime(latest_row["max_date"], "%Y-%m-%d").date()
        except ValueError:
            anchor = date.today()
    else:
        anchor = date.today()

    cutoff_date = (anchor - timedelta(days=recent_months * 30)).strftime("%Y-%m-%d")

    rows = conn.execute(
        """
        SELECT
            c.id,
            c.name,
            c.is_living_expense,
            c.monthly_budget,
            c.color,
            COALESCE(SUM(CASE WHEN t.date >= ? THEN 1 ELSE 0 END), 0) AS recent_count,
            COUNT(t.id) AS total_count
        FROM categories c
        LEFT JOIN transactions t ON t.category = c.name
        GROUP BY c.id, c.name, c.is_living_expense, c.monthly_budget, c.color
        ORDER BY recent_count DESC, total_count DESC, c.name ASC
        """,
        (cutoff_date,),
    ).fetchall()

    result: list[CategoryOut] = []
    for idx, r in enumerate(rows):
        result.append(
            CategoryOut(
                id=int(r["id"]),
                name=r["name"],
                is_living_expense=bool(r["is_living_expense"]),
                monthly_budget=round(float(r["monthly_budget"]), 2),
                color=r["color"],
                recent_count=int(r["recent_count"]),
                total_count=int(r["total_count"]),
                is_top=(idx < top_limit),
            )
        )
    return result


def _exclusion_clause(excluded_categories: list[str], col: str = "t.category") -> tuple[str, list[str]]:
    clean = [c.strip() for c in excluded_categories if c and c.strip()]
    if not clean:
        return "", []
    placeholders = ",".join("?" for _ in clean)
    return f" AND {col} NOT IN ({placeholders})", clean


def get_cashflow_analysis(
    conn: sqlite3.Connection,
    start_date: str,
    end_date: str,
    excluded_categories: list[str],
) -> dict:
    """Mirror the Cashflow Analyzer tab: date-range spend breakdown + Annualized Living Expenses."""
    excl_sql, excl_params = _exclusion_clause(excluded_categories, "t.category")

    rows = conn.execute(
        f"""
        SELECT
            c.name AS category,
            c.is_living_expense,
            c.color,
            COALESCE(SUM(t.amount), 0.0) AS amount,
            COUNT(t.id) AS tx_count
        FROM categories c
        LEFT JOIN transactions t
            ON t.category = c.name
            AND t.date BETWEEN ? AND ?
            {excl_sql}
        GROUP BY c.name, c.is_living_expense, c.color
        ORDER BY amount DESC, c.name ASC
        """,
        [start_date, end_date, *excl_params],
    ).fetchall()

    excl_set = {c.strip() for c in excluded_categories if c and c.strip()}
    total_spend = 0.0
    living_actual = 0.0
    total_tx = 0
    breakdown: list[dict] = []

    for r in rows:
        if r["category"] in excl_set:
            continue
        amt = round(float(r["amount"]), 2)
        cnt = int(r["tx_count"])
        total_spend += amt
        total_tx += cnt
        if bool(r["is_living_expense"]):
            living_actual += amt
        breakdown.append(
            {
                "category": r["category"],
                "amount": amt,
                "tx_count": cnt,
                "is_living_expense": bool(r["is_living_expense"]),
                "color": r["color"],
            }
        )

    total_spend = round(total_spend, 2)
    living_actual = round(living_actual, 2)

    for item in breakdown:
        item["percent_of_spend"] = round((item["amount"] / total_spend * 100.0), 2) if total_spend != 0 else 0.0

    # Exact Google Sheet DATEDIF(start, end, "D") annualization formula
    try:
        d_start = datetime.strptime(start_date, "%Y-%m-%d").date()
        d_end = datetime.strptime(end_date, "%Y-%m-%d").date()
        span_days = max((d_end - d_start).days, 1)
    except ValueError:
        span_days = 365

    living_annualized = round((living_actual / span_days) * 365.0, 2)
    monthly_average = round((total_spend / max(span_days, 1)) * 30.4375, 2)

    return {
        "start_date": start_date,
        "end_date": end_date,
        "span_days": span_days,
        "total_spend": total_spend,
        "living_expenses_actual": living_actual,
        "living_expenses_annualized": living_annualized,
        "monthly_average": monthly_average,
        "transaction_count": total_tx,
        "categories": breakdown,
    }


def get_monthly_spending(
    conn: sqlite3.Connection,
    year: int,
    month: int,
    excluded_categories: list[str],
    trend_months: int = 12,
) -> dict:
    """Monthly Spending vs Budget targets + multi-month trend chart."""
    last_day = calendar.monthrange(year, month)[1]
    start_date = f"{year:04d}-{month:02d}-01"
    end_date = f"{year:04d}-{month:02d}-{last_day:02d}"
    excl_sql, excl_params = _exclusion_clause(excluded_categories, "t.category")
    excl_set = {c.strip() for c in excluded_categories if c and c.strip()}

    rows = conn.execute(
        f"""
        SELECT
            c.name AS category,
            c.monthly_budget,
            c.is_living_expense,
            c.color,
            COALESCE(SUM(t.amount), 0.0) AS actual,
            COUNT(t.id) AS tx_count
        FROM categories c
        LEFT JOIN transactions t
            ON t.category = c.name
            AND t.date BETWEEN ? AND ?
            {excl_sql}
        GROUP BY c.name, c.monthly_budget, c.is_living_expense, c.color
        """,
        [start_date, end_date, *excl_params],
    ).fetchall()

    categories_out: list[dict] = []
    total_actual = 0.0
    total_budget = 0.0
    living_actual = 0.0

    for r in rows:
        if r["category"] in excl_set:
            continue
        actual = round(float(r["actual"]), 2)
        budget = round(float(r["monthly_budget"]), 2)
        tx_count = int(r["tx_count"])
        total_actual += actual
        if budget > 0:
            total_budget += budget
        if bool(r["is_living_expense"]):
            living_actual += actual

        if actual != 0 or budget != 0:
            pct_used = round((actual / budget * 100.0), 1) if budget > 0 else None
            categories_out.append(
                {
                    "category": r["category"],
                    "budget": budget,
                    "actual": actual,
                    "remaining": round(budget - actual, 2),
                    "percent_used": pct_used,
                    "tx_count": tx_count,
                    "is_living_expense": bool(r["is_living_expense"]),
                    "color": r["color"],
                }
            )

    # Sort budgeted or active categories by highest spend/budget first
    categories_out.sort(key=lambda x: (x["budget"] > 0, x["actual"], x["budget"]), reverse=True)

    # Multi-month trend ending at (year, month)
    trend_keys: list[tuple[int, int, str]] = []
    y, m = year, month
    for _ in range(trend_months):
        trend_keys.append((y, m, f"{y:04d}-{m:02d}"))
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    trend_keys.reverse()

    first_ym = trend_keys[0][2]
    trend_start = f"{first_ym}-01"
    trend_rows = conn.execute(
        f"""
        SELECT
            SUBSTR(t.date, 1, 7) AS ym,
            COALESCE(SUM(t.amount), 0.0) AS total,
            COALESCE(SUM(CASE WHEN COALESCE(c.is_living_expense, 1) = 1 THEN t.amount ELSE 0 END), 0.0) AS living
        FROM transactions t
        LEFT JOIN categories c ON c.name = t.category
        WHERE t.date BETWEEN ? AND ?
          {excl_sql}
        GROUP BY ym
        """,
        [trend_start, end_date, *excl_params],
    ).fetchall()
    trend_lookup = {r["ym"]: (round(float(r["total"]), 2), round(float(r["living"]), 2)) for r in trend_rows}

    trend: list[dict] = []
    for ty, tm, ym in trend_keys:
        tot, liv = trend_lookup.get(ym, (0.0, 0.0))
        label = datetime(ty, tm, 1).strftime("%b %Y")
        trend.append(
            {
                "month": ym,
                "label": label,
                "total_spend": tot,
                "living_expenses": liv,
            }
        )

    monthly_income = float(get_setting(conn, "monthly_income", "0") or "0")

    return {
        "year": year,
        "month": month,
        "start_date": start_date,
        "end_date": end_date,
        "monthly_income": round(monthly_income, 2),
        "total_budget": round(total_budget, 2),
        "total_actual": round(total_actual, 2),
        "living_actual": round(living_actual, 2),
        "variance": round(total_budget - total_actual, 2),
        "categories": categories_out,
        "trend": trend,
    }


def export_sheets_csv(
    conn: sqlite3.Connection,
    mode: str = "unexported",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    excluded_categories: Optional[list[str]] = None,
    mark_exported: bool = True,
) -> tuple[str, int]:
    """Generate a Google-Sheets-compatible 5-column CSV export.

    Exact columns: Timestamp, Transaction Name, Date, Category, How much did it cost?
    """
    where_parts = ["1=1"]
    params: list = []

    if mode == "unexported":
        where_parts.append("exported_at IS NULL")
    elif mode == "range":
        if start_date:
            where_parts.append("date >= ?")
            params.append(start_date)
        if end_date:
            where_parts.append("date <= ?")
            params.append(end_date)

    excl_sql, excl_params = _exclusion_clause(excluded_categories or [], "category")
    sql = f"""
        SELECT id, timestamp, name, date, category, amount
        FROM transactions
        WHERE {" AND ".join(where_parts)}
        {excl_sql}
        ORDER BY date ASC, id ASC
    """
    rows = conn.execute(sql, [*params, *excl_params]).fetchall()

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["Timestamp", "Transaction Name", "Date", "Category", "How much did it cost?"])

    exported_ids: list[int] = []
    for r in rows:
        exported_ids.append(int(r["id"]))
        amt = float(r["amount"])
        # Format cleanly like the sheet: strip trailing .0 for whole numbers or keep 2 decimals
        amt_str = f"{amt:.2f}".rstrip("0").rstrip(".") if amt != 0 else "0"
        writer.writerow(
            [
                r["timestamp"],
                r["name"],
                format_sheets_date(r["date"]),
                r["category"],
                amt_str,
            ]
        )

    if mark_exported and exported_ids:
        now = utc_now_iso()
        # Update in chunks to stay comfortably below SQLite parameter limits
        for idx in range(0, len(exported_ids), 500):
            chunk = exported_ids[idx : idx + 500]
            placeholders = ",".join("?" for _ in chunk)
            conn.execute(
                f"UPDATE transactions SET exported_at = ? WHERE id IN ({placeholders})",
                [now, *chunk],
            )
        set_setting(conn, "last_sheets_export_at", now)

    return buf.getvalue(), len(rows)

"""Cashflow Analyzer and Monthly Spending analytics endpoints."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Optional

from fastapi import APIRouter, Query

from app.database import db_session
from app.services import get_cashflow_analysis, get_monthly_spending

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


def _parse_excluded(excluded_categories: Optional[str]) -> list[str]:
    if not excluded_categories:
        return []
    return [c.strip() for c in excluded_categories.split(",") if c.strip()]


@router.get("/date-bounds")
def get_date_bounds():
    with db_session() as conn:
        row = conn.execute("SELECT MIN(date) AS min_date, MAX(date) AS max_date, COUNT(*) AS total FROM transactions").fetchone()
        pending_row = conn.execute("SELECT COUNT(*) AS cnt FROM pending_transactions WHERE status = 'pending'").fetchone()
        latest_month_row = conn.execute("SELECT SUBSTR(date, 1, 7) AS ym FROM transactions ORDER BY date DESC LIMIT 1").fetchone()
        other_all_row = conn.execute("SELECT COUNT(*) AS cnt FROM transactions WHERE category = 'Other'").fetchone()
        hsa_row = conn.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0.0) AS total FROM transactions WHERE is_hsa_eligible = 1"
        ).fetchone()

        anchor_date_str = row["max_date"]
        if anchor_date_str:
            y, m, d = [int(x) for x in anchor_date_str.split("-")]
            cutoff_90 = (date(y, m, d) - timedelta(days=90)).strftime("%Y-%m-%d")
        else:
            cutoff_90 = (date.today() - timedelta(days=90)).strftime("%Y-%m-%d")

        other_recent_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM transactions WHERE category = 'Other' AND date >= ?",
            (cutoff_90,),
        ).fetchone()

    today = date.today()
    if latest_month_row and latest_month_row["ym"]:
        y_str, m_str = latest_month_row["ym"].split("-")
        latest_year, latest_month = int(y_str), int(m_str)
    else:
        latest_year, latest_month = today.year, today.month

    return {
        "min_date": row["min_date"],
        "max_date": row["max_date"],
        "total_transactions": int(row["total"]),
        "pending_count": int(pending_row["cnt"]),
        "other_count": int(other_all_row["cnt"]),
        "other_recent_count": int(other_recent_row["cnt"]),
        "hsa_count": int(hsa_row["cnt"]),
        "hsa_total": round(float(hsa_row["total"]), 2),
        "latest_year": latest_year,
        "latest_month": latest_month,
    }


@router.get("/cashflow")
def cashflow_analyzer(
    start_date: str = Query(pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: str = Query(pattern=r"^\d{4}-\d{2}-\d{2}$"),
    excluded_categories: Optional[str] = Query(default=None),
):
    with db_session() as conn:
        return get_cashflow_analysis(
            conn,
            start_date=start_date,
            end_date=end_date,
            excluded_categories=_parse_excluded(excluded_categories),
        )


@router.get("/monthly")
def monthly_spending(
    year: int = Query(ge=1990, le=2100),
    month: int = Query(ge=1, le=12),
    excluded_categories: Optional[str] = Query(default=None),
    trend_months: int = Query(default=12, ge=3, le=36),
):
    with db_session() as conn:
        return get_monthly_spending(
            conn,
            year=year,
            month=month,
            excluded_categories=_parse_excluded(excluded_categories),
            trend_months=trend_months,
        )

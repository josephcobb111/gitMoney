"""Cashflow Analyzer and Monthly Spending analytics endpoints."""

from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Query

from ..database import db_session
from ..services import get_cashflow_analysis, get_monthly_spending

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


def _parse_excluded(excluded_categories: Optional[str]) -> list[str]:
    if not excluded_categories:
        return []
    return [c.strip() for c in excluded_categories.split(",") if c.strip()]


@router.get("/date-bounds")
def get_date_bounds():
    with db_session() as conn:
        row = conn.execute(
            "SELECT MIN(date) AS min_date, MAX(date) AS max_date, COUNT(*) AS total FROM transactions"
        ).fetchone()
        pending_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM pending_transactions WHERE status = 'pending'"
        ).fetchone()
        # Latest month with at least 1 transaction
        latest_month_row = conn.execute(
            "SELECT SUBSTR(date, 1, 7) AS ym FROM transactions ORDER BY date DESC LIMIT 1"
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

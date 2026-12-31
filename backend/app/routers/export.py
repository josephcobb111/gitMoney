"""Backwards-compatible Google Sheets CSV export endpoints."""

from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Query
from fastapi.responses import Response

from app.database import db_session, format_sheets_date, utc_now_iso
from app.services import export_sheets_csv, set_setting

router = APIRouter(prefix="/api/export", tags=["export"])


@router.get("/hsa-csv")
def download_hsa_csv(
    start_date: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
):
    """Export all HSA-eligible transactions for future reimbursement tracking."""
    where = ["is_hsa_eligible = 1"]
    params: list[str] = []
    if start_date:
        where.append("date >= ?")
        params.append(start_date)
    if end_date:
        where.append("date <= ?")
        params.append(end_date)

    with db_session() as conn:
        rows = conn.execute(
            f"SELECT date, name, category, amount, account, notes FROM transactions WHERE {' AND '.join(where)} ORDER BY date ASC, id ASC",
            params,
        ).fetchall()

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["Date", "Transaction Name", "Category", "Amount", "Account", "Notes"])
    for r in rows:
        writer.writerow([format_sheets_date(r["date"]), r["name"], r["category"], f"{float(r['amount']):.2f}", r["account"], r["notes"]])

    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="gitmoney_hsa_eligible_{stamp}.csv"',
            "X-Export-Row-Count": str(len(rows)),
        },
    )


@router.get("/sheets-csv")
def download_sheets_csv(
    mode: str = Query(default="unexported", pattern="^(unexported|all|range)$"),
    start_date: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    excluded_categories: Optional[str] = Query(default=None),
    mark_exported: bool = Query(default=True),
):
    excl = [c.strip() for c in excluded_categories.split(",") if c.strip()] if excluded_categories else []
    with db_session() as conn:
        csv_text, count = export_sheets_csv(
            conn,
            mode=mode,
            start_date=start_date,
            end_date=end_date,
            excluded_categories=excl,
            mark_exported=mark_exported,
        )

    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    filename = f"gitmoney_sheets_export_{mode}_{stamp}.csv"
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Export-Row-Count": str(count),
        },
    )


@router.post("/mark-all-exported")
def mark_all_exported():
    """Mark all existing transactions as already synced to Sheets so future exports only include new rows."""
    now = utc_now_iso()
    with db_session() as conn:
        cur = conn.execute("UPDATE transactions SET exported_at = ? WHERE exported_at IS NULL", (now,))
        set_setting(conn, "last_sheets_export_at", now)
    return {"marked_count": cur.rowcount, "timestamp": now}

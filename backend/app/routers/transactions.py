"""Transactions ledger CRUD, quick manual entry, and splitting."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.categorizer import categorizer
from app.database import db_session, ensure_category_exists, format_sheets_timestamp, utc_now_iso
from app.models import SplitRequest, TransactionCreate, TransactionOut, TransactionUpdate

router = APIRouter(prefix="/api/transactions", tags=["transactions"])

SORT_COLUMNS = {
    "date": "date",
    "amount": "amount",
    "name": "name",
    "category": "category",
    "account": "account",
}


def _row_to_tx(r) -> TransactionOut:
    return TransactionOut(
        id=int(r["id"]),
        timestamp=r["timestamp"],
        name=r["name"],
        raw_description=r["raw_description"],
        date=r["date"],
        category=r["category"],
        amount=round(float(r["amount"]), 2),
        account=r["account"],
        account_number=r["account_number"] or "",
        source=r["source"],
        notes=r["notes"] or "",
        is_hsa_eligible=bool(r["is_hsa_eligible"]),
        exported_at=r["exported_at"],
    )


@router.get("")
def list_transactions(
    search: Optional[str] = None,
    category: Optional[str] = None,
    account: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    excluded_categories: Optional[str] = Query(default=None, description="Comma-separated categories to exclude"),
    unexported_only: bool = False,
    hsa_only: bool = False,
    sort_by: str = "date",
    sort_dir: str = "desc",
    limit: int = Query(default=100, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
):
    where = ["1=1"]
    params: list = []

    if search and search.strip():
        q = f"%{search.strip()}%"
        where.append("(name LIKE ? OR COALESCE(raw_description, '') LIKE ? OR category LIKE ? OR notes LIKE ?)")
        params.extend([q, q, q, q])

    if category and category.strip():
        where.append("category = ?")
        params.append(category.strip())

    if account and account.strip():
        where.append("account = ?")
        params.append(account.strip())

    if start_date:
        where.append("date >= ?")
        params.append(start_date)

    if end_date:
        where.append("date <= ?")
        params.append(end_date)

    if unexported_only:
        where.append("exported_at IS NULL")

    if hsa_only:
        where.append("is_hsa_eligible = 1")

    if excluded_categories:
        excl = [c.strip() for c in excluded_categories.split(",") if c.strip()]
        if excl:
            placeholders = ",".join("?" for _ in excl)
            where.append(f"category NOT IN ({placeholders})")
            params.extend(excl)

    where_sql = " AND ".join(where)
    order_col = SORT_COLUMNS.get(sort_by, "date")
    order_dir = "ASC" if sort_dir.lower() == "asc" else "DESC"

    with db_session() as conn:
        summary = conn.execute(
            f"SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0.0) AS total FROM transactions WHERE {where_sql}",
            params,
        ).fetchone()

        rows = conn.execute(
            f"""
            SELECT * FROM transactions
            WHERE {where_sql}
            ORDER BY {order_col} {order_dir}, id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()

        accounts_rows = conn.execute("SELECT DISTINCT account FROM transactions WHERE account != '' ORDER BY account ASC").fetchall()

    return {
        "items": [_row_to_tx(r) for r in rows],
        "total_count": int(summary["cnt"]),
        "total_amount": round(float(summary["total"]), 2),
        "accounts": [r["account"] for r in accounts_rows],
    }


@router.post("", response_model=TransactionOut, status_code=201)
def create_transaction(payload: TransactionCreate):
    with db_session() as conn:
        cat = ensure_category_exists(conn, payload.category)
        ts = format_sheets_timestamp()
        now = utc_now_iso()
        cur = conn.execute(
            """
            INSERT INTO transactions (
                timestamp, name, raw_description, date, category, amount, account, account_number,
                source, notes, is_hsa_eligible, exported_at, created_at
            )
            VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'manual', ?, ?, NULL, ?)
            """,
            (
                ts,
                payload.name.strip(),
                payload.date,
                cat,
                round(float(payload.amount), 2),
                payload.account.strip() or "Manual",
                payload.account_number.strip(),
                payload.notes.strip(),
                1 if payload.is_hsa_eligible else 0,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM transactions WHERE id = ?", (cur.lastrowid,)).fetchone()
    categorizer.invalidate()
    return _row_to_tx(row)


@router.patch("/{tx_id}", response_model=TransactionOut)
def update_transaction(tx_id: int, payload: TransactionUpdate):
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Transaction not found")

        updates: dict[str, object] = {}
        if payload.name is not None:
            updates["name"] = payload.name.strip()
        if payload.date is not None:
            updates["date"] = payload.date
        if payload.category is not None:
            updates["category"] = ensure_category_exists(conn, payload.category)
        if payload.amount is not None:
            updates["amount"] = round(float(payload.amount), 2)
        if payload.account is not None:
            updates["account"] = payload.account.strip() or "Manual"
        if payload.account_number is not None:
            updates["account_number"] = payload.account_number.strip()
        if payload.notes is not None:
            updates["notes"] = payload.notes.strip()
        if payload.is_hsa_eligible is not None:
            updates["is_hsa_eligible"] = 1 if payload.is_hsa_eligible else 0

        if updates:
            set_sql = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE transactions SET {set_sql} WHERE id = ?", [*updates.values(), tx_id])

        row = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
    categorizer.invalidate()
    return _row_to_tx(row)


@router.delete("/{tx_id}")
def delete_transaction(tx_id: int):
    with db_session() as conn:
        cur = conn.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Transaction not found")
    categorizer.invalidate()
    return {"deleted": tx_id}


@router.post("/{tx_id}/split", response_model=list[TransactionOut])
def split_transaction(tx_id: int, payload: SplitRequest):
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM transactions WHERE id = ?", (tx_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Transaction not found")

        parts_sum = round(sum(float(p.amount) for p in payload.parts), 2)
        orig_amt = round(float(existing["amount"]), 2)
        if abs(parts_sum - orig_amt) > 0.02:
            raise HTTPException(
                status_code=400,
                detail=f"Split amounts ({parts_sum:.2f}) must equal original amount ({orig_amt:.2f}).",
            )

        created: list[TransactionOut] = []
        now = utc_now_iso()
        for part in payload.parts:
            cat = ensure_category_exists(conn, part.category)
            cur = conn.execute(
                """
                INSERT INTO transactions (
                    timestamp, name, raw_description, date, category, amount, account, account_number,
                    source, import_batch_id, notes, is_hsa_eligible, exported_at, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
                """,
                (
                    existing["timestamp"],
                    part.name.strip(),
                    existing["raw_description"],
                    existing["date"],
                    cat,
                    round(float(part.amount), 2),
                    existing["account"],
                    existing["account_number"] or "",
                    existing["source"],
                    existing["import_batch_id"],
                    existing["notes"] or "",
                    1 if part.is_hsa_eligible else 0,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM transactions WHERE id = ?", (cur.lastrowid,)).fetchone()
            created.append(_row_to_tx(row))

        conn.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
    categorizer.invalidate()
    return created

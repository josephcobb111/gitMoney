"""Transactions ledger CRUD, quick manual entry, and splitting."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.categorizer import categorizer
from app.database import db_session, ensure_category_exists, format_sheets_timestamp, utc_now_iso
from app.models import SplitRequest, TransactionCreate, TransactionOut, TransactionUpdate
from app.parsers import _names_look_related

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


@router.get("/duplicates")
def scan_database_duplicates(
    max_days: int = Query(default=0, ge=0, le=7),
    start_date: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
):
    """Scan the transactions database for potential duplicate entries (exact date & amount by default)."""
    where = ["1=1"]
    params: list[str] = []
    if start_date:
        where.append("date >= ?")
        params.append(start_date)
    if end_date:
        where.append("date <= ?")
        params.append(end_date)

    with db_session() as conn:
        rows = conn.execute(
            f"SELECT * FROM transactions WHERE {' AND '.join(where)} ORDER BY date DESC, id DESC",
            params,
        ).fetchall()

    txs = [_row_to_tx(r) for r in rows]
    by_amount: dict[int, list[tuple[TransactionOut, datetime]]] = defaultdict(list)
    for tx in txs:
        if tx.amount == 0:
            continue
        try:
            dt = datetime.strptime(tx.date, "%Y-%m-%d")
        except ValueError:
            continue
        cents = int(round(tx.amount * 100))
        by_amount[cents].append((tx, dt))

    groups: list[dict] = []
    high_count = 0

    for cents, bucket in by_amount.items():
        if len(bucket) < 2:
            continue
        bucket.sort(key=lambda pair: (pair[1], pair[0].id))
        n = len(bucket)
        parent = list(range(n))
        pair_reasons: dict[tuple[int, int], tuple[str, str]] = {}

        def find(i: int) -> int:
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        def union(a: int, b: int) -> None:
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[rb] = ra

        for i in range(n):
            tx_i, dt_i = bucket[i]
            for j in range(i + 1, n):
                tx_j, dt_j = bucket[j]
                day_diff = abs((dt_j - dt_i).days)
                if day_diff > max_days:
                    break

                names_match = (
                    _names_look_related(tx_i.name, tx_j.name)
                    or (tx_i.raw_description is not None and _names_look_related(tx_i.raw_description, tx_j.name))
                    or (tx_j.raw_description is not None and _names_look_related(tx_i.name, tx_j.raw_description))
                )
                cross_source = tx_i.source != tx_j.source

                if names_match and day_diff == 0:
                    union(i, j)
                    pair_reasons[(i, j)] = ("high", "Same date, amount, and matching merchant")
                elif names_match and day_diff <= max_days:
                    union(i, j)
                    pair_reasons[(i, j)] = ("high", f"Matching merchant & amount within {day_diff} day(s)")
                elif day_diff == 0 and cross_source:
                    union(i, j)
                    pair_reasons[(i, j)] = ("high", "Same date & amount across different import sources")
                elif day_diff == 0:
                    union(i, j)
                    pair_reasons[(i, j)] = ("medium", "Exact same date and amount")

        comp_members: dict[int, list[int]] = defaultdict(list)
        for idx in range(n):
            comp_members[find(idx)].append(idx)

        for root, indices in comp_members.items():
            if len(indices) < 2:
                continue
            member_set = set(indices)
            best_conf = "medium"
            best_reason = "Exact same date and amount"
            for (a, b), (conf, reason) in pair_reasons.items():
                if a in member_set and b in member_set:
                    if conf == "high":
                        best_conf = "high"
                        best_reason = reason
                        break
                    best_reason = reason

            member_txs = [bucket[k][0] for k in indices]
            member_txs.sort(key=lambda t: (t.date, t.id), reverse=True)
            dates = sorted({t.date for t in member_txs})
            latest_date = dates[-1]
            date_span = dates[0] if len(dates) == 1 else f"{dates[0]} to {dates[-1]}"

            if best_conf == "high":
                high_count += 1

            groups.append(
                {
                    "group_id": f"{latest_date}_{cents}_{root}",
                    "confidence": best_conf,
                    "reason": best_reason,
                    "amount": round(cents / 100.0, 2),
                    "latest_date": latest_date,
                    "date_span": date_span,
                    "transactions": member_txs,
                }
            )

    groups.sort(key=lambda g: (g["latest_date"], g["confidence"] == "high", abs(g["amount"])), reverse=True)
    return {
        "total_scanned": len(txs),
        "total_groups": len(groups),
        "high_confidence_groups": high_count,
        "groups": groups,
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

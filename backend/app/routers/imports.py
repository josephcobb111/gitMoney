"""CSV statement import, preview, and Review & Approve Queue endpoints."""

from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile

from app.categorizer import categorizer
from app.database import db_session, ensure_category_exists, format_sheets_timestamp, utc_now_iso
from app.models import (
    BulkApproveRequest,
    ColumnMapping,
    CsvPreviewOut,
    ImportBatchOut,
    PendingApproveRequest,
    PendingTransactionOut,
    PendingUpdate,
    SplitRequest,
)
from app.parsers import (
    detect_transfer,
    find_duplicate_transaction,
    get_known_account_last4s,
    parse_csv_transactions,
    preview_csv,
)

router = APIRouter(prefix="/api/imports", tags=["imports"])


def _row_to_pending(r) -> PendingTransactionOut:
    keys = r.keys()
    return PendingTransactionOut(
        id=int(r["id"]),
        batch_id=int(r["batch_id"]),
        raw_description=r["raw_description"],
        proposed_name=r["proposed_name"],
        date=r["date"],
        amount=round(float(r["amount"]), 2),
        account=r["account"],
        account_number=r["account_number"] or "",
        proposed_category=r["proposed_category"],
        confidence=round(float(r["confidence"]), 3),
        confidence_level=r["confidence_level"],
        reason=r["reason"],
        is_duplicate=bool(r["is_duplicate"]),
        duplicate_of_id=int(r["duplicate_of_id"]) if r["duplicate_of_id"] is not None else None,
        duplicate_of_name=r["dup_name"] if "dup_name" in keys else None,
        duplicate_of_date=r["dup_date"] if "dup_date" in keys else None,
        duplicate_of_category=r["dup_category"] if "dup_category" in keys else None,
        is_likely_transfer=bool(r["is_likely_transfer"]),
        transfer_reason=r["transfer_reason"] or "",
        is_hsa_eligible=bool(r["is_hsa_eligible"]),
        status=r["status"],
    )


PENDING_SELECT_SQL = """
    SELECT
        p.*,
        t_dup.name AS dup_name,
        t_dup.date AS dup_date,
        t_dup.category AS dup_category
    FROM pending_transactions p
    LEFT JOIN transactions t_dup ON t_dup.id = p.duplicate_of_id
"""


@router.post("/preview", response_model=CsvPreviewOut)
async def preview_statement(file: UploadFile = File(...)):
    content = await file.read()
    try:
        return preview_csv(content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/upload")
async def upload_statement(
    file: UploadFile = File(...),
    account_label: str = Form(default=""),
    mapping_json: Optional[str] = Form(default=None),
):
    content = await file.read()
    mapping_override: Optional[ColumnMapping] = None
    if mapping_json and mapping_json.strip():
        try:
            mapping_override = ColumnMapping(**json.loads(mapping_json))
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid column mapping: {exc}") from exc

    try:
        institution, parsed_rows = parse_csv_transactions(
            content,
            account_label=account_label,
            mapping_override=mapping_override,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not parsed_rows:
        raise HTTPException(status_code=400, detail="No valid transaction rows could be parsed from this CSV.")

    now = utc_now_iso()
    filename = file.filename or "statement.csv"
    acct_display = account_label.strip() or parsed_rows[0].account

    with db_session() as conn:
        batch_cur = conn.execute(
            """
            INSERT INTO import_batches (filename, institution, account_label, row_count, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (filename, institution, acct_display, len(parsed_rows), now),
        )
        assert batch_cur.lastrowid is not None
        batch_id = int(batch_cur.lastrowid)

        inserted_rows: list[PendingTransactionOut] = []
        dup_count = 0
        transfer_count = 0
        high_conf_count = 0

        known_last4s = get_known_account_last4s(conn)
        for item in parsed_rows:
            digits = "".join(ch for ch in item.account_number if ch.isdigit())
            if len(digits) >= 4:
                known_last4s.add(digits[-4:])

        for item in parsed_rows:
            is_transfer = item.is_likely_transfer
            transfer_reason = item.transfer_reason
            if not is_transfer:
                is_transfer, transfer_reason = detect_transfer(
                    item.raw_description,
                    item.amount,
                    known_account_numbers=known_last4s,
                )

            dup_id = find_duplicate_transaction(
                conn,
                date_iso=item.date,
                raw_description=item.raw_description,
                amount=item.amount,
                external_hash=item.external_hash,
            )
            # Also check if an identical pending item is already sitting in the queue
            if dup_id is None:
                pend_dup = conn.execute(
                    "SELECT id FROM pending_transactions WHERE external_hash = ? AND status = 'pending' LIMIT 1",
                    (item.external_hash,),
                ).fetchone()
                is_dup = pend_dup is not None
            else:
                is_dup = True

            pred = categorizer.predict(
                conn,
                item.raw_description,
                item.amount,
                is_likely_transfer=is_transfer,
                account=item.account,
                account_number=item.account_number,
            )
            ensure_category_exists(conn, pred.category)

            if is_dup:
                dup_count += 1
            if is_transfer:
                transfer_count += 1
            if pred.confidence_level == "high" and not is_dup and not is_transfer:
                high_conf_count += 1

            cur = conn.execute(
                """
                INSERT INTO pending_transactions (
                    batch_id, raw_description, proposed_name, date, amount, account, account_number,
                    proposed_category, confidence, confidence_level, reason,
                    is_duplicate, duplicate_of_id, is_likely_transfer, transfer_reason,
                    is_hsa_eligible, status, external_hash, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
                """,
                (
                    batch_id,
                    item.raw_description,
                    pred.suggested_name,
                    item.date,
                    item.amount,
                    item.account,
                    item.account_number,
                    pred.category,
                    pred.confidence,
                    pred.confidence_level,
                    pred.reason,
                    1 if is_dup else 0,
                    dup_id,
                    1 if is_transfer else 0,
                    transfer_reason,
                    1 if pred.is_hsa_eligible else 0,
                    item.external_hash,
                    now,
                ),
            )
            row = conn.execute(f"{PENDING_SELECT_SQL} WHERE p.id = ?", (cur.lastrowid,)).fetchone()
            inserted_rows.append(_row_to_pending(row))

    return {
        "batch_id": batch_id,
        "filename": filename,
        "institution": institution,
        "account_label": acct_display,
        "total_imported": len(inserted_rows),
        "duplicate_flagged": dup_count,
        "transfer_flagged": transfer_count,
        "high_confidence_ready": high_conf_count,
        "items": inserted_rows,
    }


@router.get("/batches", response_model=list[ImportBatchOut])
def list_batches():
    with db_session() as conn:
        rows = conn.execute("""
            SELECT
                b.*,
                COALESCE(SUM(CASE WHEN p.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count,
                COALESCE(SUM(CASE WHEN p.status = 'approved' THEN 1 ELSE 0 END), 0) AS approved_count,
                COALESCE(SUM(CASE WHEN p.status = 'skipped' THEN 1 ELSE 0 END), 0) AS skipped_count
            FROM import_batches b
            LEFT JOIN pending_transactions p ON p.batch_id = b.id
            GROUP BY b.id
            ORDER BY b.id DESC
            LIMIT 50
            """).fetchall()
    return [
        ImportBatchOut(
            id=int(r["id"]),
            filename=r["filename"],
            institution=r["institution"],
            account_label=r["account_label"],
            row_count=int(r["row_count"]),
            pending_count=int(r["pending_count"]),
            approved_count=int(r["approved_count"]),
            skipped_count=int(r["skipped_count"]),
            created_at=r["created_at"],
        )
        for r in rows
    ]


@router.delete("/batches/{batch_id}")
def delete_batch(batch_id: int):
    with db_session() as conn:
        cur = conn.execute("DELETE FROM import_batches WHERE id = ?", (batch_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Import batch not found")
    return {"deleted_batch_id": batch_id}


@router.post("/batches/cancel-all")
def cancel_all_batches():
    """Cancel all in-progress imports by discarding all unapproved pending/skipped rows.

    Any batch with zero approved rows is removed completely; already-approved ledger
    transactions are never modified.
    """
    with db_session() as conn:
        removed_cur = conn.execute("DELETE FROM pending_transactions WHERE status != 'approved'")
        empty_batches = conn.execute("""
            SELECT b.id
            FROM import_batches b
            LEFT JOIN pending_transactions p ON p.batch_id = b.id AND p.status = 'approved'
            GROUP BY b.id
            HAVING COUNT(p.id) = 0
            """).fetchall()
        deleted_batch_ids = [int(r["id"]) for r in empty_batches]
        if deleted_batch_ids:
            placeholders = ",".join("?" for _ in deleted_batch_ids)
            conn.execute(f"DELETE FROM import_batches WHERE id IN ({placeholders})", deleted_batch_ids)

    return {
        "removed_count": removed_cur.rowcount,
        "deleted_batches": len(deleted_batch_ids),
    }


@router.post("/batches/{batch_id}/cancel")
def cancel_batch(batch_id: int):
    """Cancel an in-progress import by discarding its unapproved rows.

    If no rows from the batch were approved into the ledger, the batch record
    itself is also removed. Already-approved ledger transactions are never touched.
    """
    with db_session() as conn:
        batch = conn.execute("SELECT id FROM import_batches WHERE id = ?", (batch_id,)).fetchone()
        if not batch:
            raise HTTPException(status_code=404, detail="Import batch not found")

        removed_cur = conn.execute(
            "DELETE FROM pending_transactions WHERE batch_id = ? AND status != 'approved'",
            (batch_id,),
        )
        remaining_approved = int(
            conn.execute(
                "SELECT COUNT(*) AS cnt FROM pending_transactions WHERE batch_id = ? AND status = 'approved'",
                (batch_id,),
            ).fetchone()["cnt"]
        )
        batch_deleted = False
        if remaining_approved == 0:
            conn.execute("DELETE FROM import_batches WHERE id = ?", (batch_id,))
            batch_deleted = True

    return {
        "cancelled_batch_id": batch_id,
        "removed_count": removed_cur.rowcount,
        "batch_deleted": batch_deleted,
    }


@router.get("/pending")
def list_pending(
    batch_id: Optional[int] = None,
    status: str = Query(default="pending", pattern="^(pending|approved|skipped|all)$"),
    confidence_level: Optional[str] = Query(default=None, pattern="^(high|medium|low)$"),
    flagged_only: bool = False,
):
    where = ["1=1"]
    params: list = []

    if batch_id is not None:
        where.append("p.batch_id = ?")
        params.append(batch_id)
    if status != "all":
        where.append("p.status = ?")
        params.append(status)
    if confidence_level:
        where.append("p.confidence_level = ?")
        params.append(confidence_level)
    if flagged_only:
        where.append("(p.is_duplicate = 1 OR p.is_likely_transfer = 1)")

    with db_session() as conn:
        rows = conn.execute(
            f"""
            {PENDING_SELECT_SQL}
            WHERE {" AND ".join(where)}
            ORDER BY
                CASE WHEN p.is_duplicate = 1 OR p.is_likely_transfer = 1 THEN 1 ELSE 0 END ASC,
                p.date DESC,
                p.id ASC
            """,
            params,
        ).fetchall()

        counts = conn.execute("""
            SELECT
                COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
                COALESCE(SUM(
                    CASE WHEN status = 'pending' AND confidence_level = 'high'
                              AND is_duplicate = 0 AND is_likely_transfer = 0
                         THEN 1 ELSE 0 END
                ), 0) AS high_ready,
                COALESCE(SUM(
                    CASE WHEN status = 'pending' AND (is_duplicate = 1 OR is_likely_transfer = 1)
                         THEN 1 ELSE 0 END
                ), 0) AS flagged,
                COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
                COALESCE(SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END), 0) AS skipped
            FROM pending_transactions
            """).fetchone()

    return {
        "items": [_row_to_pending(r) for r in rows],
        "counts": {
            "pending": int(counts["pending"]),
            "high_ready": int(counts["high_ready"]),
            "flagged": int(counts["flagged"]),
            "approved": int(counts["approved"]),
            "skipped": int(counts["skipped"]),
        },
    }


@router.patch("/pending/{pending_id}", response_model=PendingTransactionOut)
def update_pending(pending_id: int, payload: PendingUpdate):
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM pending_transactions WHERE id = ?", (pending_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Pending transaction not found")

        updates: dict[str, object] = {}
        if payload.proposed_name is not None:
            updates["proposed_name"] = payload.proposed_name.strip()
        if payload.proposed_category is not None:
            updates["proposed_category"] = ensure_category_exists(conn, payload.proposed_category)
        if payload.date is not None:
            updates["date"] = payload.date
        if payload.amount is not None:
            updates["amount"] = round(float(payload.amount), 2)
        if payload.is_hsa_eligible is not None:
            updates["is_hsa_eligible"] = 1 if payload.is_hsa_eligible else 0

        if updates:
            set_sql = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE pending_transactions SET {set_sql} WHERE id = ?", [*updates.values(), pending_id])

        row = conn.execute(f"{PENDING_SELECT_SQL} WHERE p.id = ?", (pending_id,)).fetchone()
    return _row_to_pending(row)


def _approve_single(
    conn,
    pending_row,
    name: str,
    category: str,
    date_iso: str,
    amount: float,
    notes: str,
    learn_rule: bool,
    is_hsa_eligible: bool = False,
) -> int:
    cat = ensure_category_exists(conn, category)
    ts = format_sheets_timestamp()
    now = utc_now_iso()
    cur = conn.execute(
        """
        INSERT INTO transactions (
            timestamp, name, raw_description, date, category, amount, account, account_number,
            source, import_batch_id, external_hash, notes, is_hsa_eligible, exported_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'csv_import', ?, ?, ?, ?, NULL, ?)
        """,
        (
            ts,
            name.strip(),
            pending_row["raw_description"],
            date_iso,
            cat,
            round(float(amount), 2),
            pending_row["account"] or "Imported CSV",
            pending_row["account_number"] or "",
            int(pending_row["batch_id"]),
            pending_row["external_hash"],
            notes.strip(),
            1 if is_hsa_eligible else 0,
            now,
        ),
    )
    assert cur.lastrowid is not None
    tx_id = int(cur.lastrowid)
    conn.execute(
        """
        UPDATE pending_transactions
        SET status = 'approved', proposed_name = ?, proposed_category = ?, date = ?,
            amount = ?, is_hsa_eligible = ?, approved_transaction_id = ?
        WHERE id = ?
        """,
        (name.strip(), cat, date_iso, round(float(amount), 2), 1 if is_hsa_eligible else 0, tx_id, int(pending_row["id"])),
    )
    if learn_rule:
        categorizer.learn_from_approval(conn, pending_row["raw_description"], name.strip(), cat)
    else:
        categorizer.invalidate()
    return tx_id


@router.post("/pending/{pending_id}/approve")
def approve_pending(pending_id: int, payload: PendingApproveRequest):
    with db_session() as conn:
        pending = conn.execute("SELECT * FROM pending_transactions WHERE id = ?", (pending_id,)).fetchone()
        if not pending:
            raise HTTPException(status_code=404, detail="Pending transaction not found")
        if pending["status"] == "approved":
            raise HTTPException(status_code=400, detail="Pending transaction is already approved")

        hsa_val = payload.is_hsa_eligible if payload.is_hsa_eligible is not None else bool(pending["is_hsa_eligible"])
        tx_id = _approve_single(
            conn,
            pending,
            name=payload.name if payload.name is not None else pending["proposed_name"],
            category=payload.category if payload.category is not None else pending["proposed_category"],
            date_iso=payload.date if payload.date is not None else pending["date"],
            amount=payload.amount if payload.amount is not None else float(pending["amount"]),
            notes=payload.notes,
            learn_rule=payload.learn_rule,
            is_hsa_eligible=hsa_val,
        )
    return {"approved_pending_id": pending_id, "transaction_id": tx_id}


@router.post("/pending/{pending_id}/skip")
def skip_pending(pending_id: int):
    with db_session() as conn:
        cur = conn.execute(
            "UPDATE pending_transactions SET status = 'skipped' WHERE id = ? AND status = 'pending'",
            (pending_id,),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Pending transaction not found or not pending")
    return {"skipped_pending_id": pending_id}


@router.post("/pending/{pending_id}/restore")
def restore_pending(pending_id: int):
    with db_session() as conn:
        cur = conn.execute(
            "UPDATE pending_transactions SET status = 'pending' WHERE id = ? AND status = 'skipped'",
            (pending_id,),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Skipped transaction not found")
    return {"restored_pending_id": pending_id}


@router.post("/pending/{pending_id}/split")
def split_pending(pending_id: int, payload: SplitRequest):
    with db_session() as conn:
        pending = conn.execute("SELECT * FROM pending_transactions WHERE id = ?", (pending_id,)).fetchone()
        if not pending:
            raise HTTPException(status_code=404, detail="Pending transaction not found")
        if pending["status"] == "approved":
            raise HTTPException(status_code=400, detail="Pending transaction is already approved")

        parts_sum = round(sum(float(p.amount) for p in payload.parts), 2)
        orig_amt = round(float(pending["amount"]), 2)
        if abs(parts_sum - orig_amt) > 0.02:
            raise HTTPException(
                status_code=400,
                detail=f"Split amounts ({parts_sum:.2f}) must equal original amount ({orig_amt:.2f}).",
            )

        ts = format_sheets_timestamp()
        now = utc_now_iso()
        tx_ids: list[int] = []
        for part in payload.parts:
            cat = ensure_category_exists(conn, part.category)
            cur = conn.execute(
                """
                INSERT INTO transactions (
                    timestamp, name, raw_description, date, category, amount, account, account_number,
                    source, import_batch_id, external_hash, notes, is_hsa_eligible, exported_at, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'csv_import', ?, NULL, 'Split transaction', ?, NULL, ?)
                """,
                (
                    ts,
                    part.name.strip(),
                    pending["raw_description"],
                    pending["date"],
                    cat,
                    round(float(part.amount), 2),
                    pending["account"] or "Imported CSV",
                    pending["account_number"] or "",
                    int(pending["batch_id"]),
                    1 if part.is_hsa_eligible else 0,
                    now,
                ),
            )
            assert cur.lastrowid is not None
            tx_ids.append(int(cur.lastrowid))

        conn.execute(
            "UPDATE pending_transactions SET status = 'approved', approved_transaction_id = ? WHERE id = ?",
            (tx_ids[0], pending_id),
        )
    categorizer.invalidate()
    return {"approved_pending_id": pending_id, "transaction_ids": tx_ids}


@router.post("/pending/bulk-approve")
def bulk_approve_pending(payload: BulkApproveRequest):
    with db_session() as conn:
        if payload.pending_ids:
            placeholders = ",".join("?" for _ in payload.pending_ids)
            rows = conn.execute(
                f"SELECT * FROM pending_transactions WHERE id IN ({placeholders}) AND status = 'pending'",
                payload.pending_ids,
            ).fetchall()
        else:
            flag_clause = "AND is_duplicate = 0 AND is_likely_transfer = 0" if payload.exclude_flagged else ""
            rows = conn.execute(
                f"""
                SELECT * FROM pending_transactions
                WHERE status = 'pending' AND confidence >= ? {flag_clause}
                """,
                (payload.min_confidence,),
            ).fetchall()

        approved_ids: list[int] = []
        for r in rows:
            _approve_single(
                conn,
                r,
                name=r["proposed_name"],
                category=r["proposed_category"],
                date_iso=r["date"],
                amount=float(r["amount"]),
                notes="",
                learn_rule=payload.learn_rules,
                is_hsa_eligible=bool(r["is_hsa_eligible"]),
            )
            approved_ids.append(int(r["id"]))

    return {"approved_count": len(approved_ids), "approved_pending_ids": approved_ids}


@router.post("/pending/bulk-skip")
def bulk_skip_pending(
    batch_id: Optional[int] = Query(default=None),
    flagged_only: bool = Query(default=True),
):
    """Skip all remaining pending rows (defaults to flagged duplicate/transfer rows only)."""
    where = ["status = 'pending'"]
    params: list = []
    if batch_id is not None:
        where.append("batch_id = ?")
        params.append(batch_id)
    if flagged_only:
        where.append("(is_duplicate = 1 OR is_likely_transfer = 1)")

    with db_session() as conn:
        cur = conn.execute(
            f"UPDATE pending_transactions SET status = 'skipped' WHERE {' AND '.join(where)}",
            params,
        )
    return {"skipped_count": cur.rowcount}


@router.post("/pending/rescore")
def rescore_pending():
    """Re-run the offline categorizer, display-name cleaner, and transfer detector on pending rows."""
    categorizer.invalidate()
    updated = 0
    with db_session() as conn:
        known_last4s = get_known_account_last4s(conn)
        rows = conn.execute("SELECT * FROM pending_transactions WHERE status = 'pending'").fetchall()
        for r in rows:
            is_transfer, transfer_reason = detect_transfer(
                r["raw_description"],
                float(r["amount"]),
                known_account_numbers=known_last4s,
            )
            effective_transfer = is_transfer or bool(r["is_likely_transfer"])
            dup_id = find_duplicate_transaction(
                conn,
                date_iso=r["date"],
                raw_description=r["raw_description"],
                amount=float(r["amount"]),
                external_hash=r["external_hash"] or "",
            )
            is_dup = dup_id is not None or bool(r["is_duplicate"])
            pred = categorizer.predict(
                conn,
                r["raw_description"],
                float(r["amount"]),
                is_likely_transfer=effective_transfer,
                account=r["account"] or "",
                account_number=r["account_number"] or "",
            )
            ensure_category_exists(conn, pred.category)
            conn.execute(
                """
                UPDATE pending_transactions
                SET proposed_name = ?, proposed_category = ?, confidence = ?, confidence_level = ?,
                    reason = ?, is_duplicate = ?, duplicate_of_id = COALESCE(?, duplicate_of_id),
                    is_likely_transfer = ?, transfer_reason = ?, is_hsa_eligible = ?
                WHERE id = ?
                """,
                (
                    pred.suggested_name,
                    pred.category,
                    pred.confidence,
                    pred.confidence_level,
                    pred.reason,
                    1 if is_dup else 0,
                    dup_id,
                    1 if effective_transfer else 0,
                    transfer_reason or (r["transfer_reason"] or ""),
                    1 if (pred.is_hsa_eligible or bool(r["is_hsa_eligible"])) else 0,
                    int(r["id"]),
                ),
            )
            updated += 1
    return {"rescored": updated}

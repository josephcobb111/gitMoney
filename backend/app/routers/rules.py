"""Merchant categorization rules endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..database import db_session, ensure_category_exists, utc_now_iso
from ..models import RuleCreate, RuleOut, RuleUpdate

router = APIRouter(prefix="/api/rules", tags=["rules"])


def _row_to_rule(r) -> RuleOut:
    return RuleOut(
        id=int(r["id"]),
        pattern=r["pattern"],
        match_type=r["match_type"],
        category=r["category"],
        rename_to=r["rename_to"] or "",
        priority=int(r["priority"]),
        hit_count=int(r["hit_count"]),
        is_auto_learned=bool(r["is_auto_learned"]),
    )


@router.get("", response_model=list[RuleOut])
def list_rules():
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT * FROM categorization_rules
            ORDER BY is_auto_learned ASC, priority ASC, hit_count DESC, id DESC
            """
        ).fetchall()
    return [_row_to_rule(r) for r in rows]


@router.post("", response_model=RuleOut, status_code=201)
def create_rule(payload: RuleCreate):
    with db_session() as conn:
        cat = ensure_category_exists(conn, payload.category)
        cur = conn.execute(
            """
            INSERT INTO categorization_rules
                (pattern, match_type, category, rename_to, priority, hit_count, is_auto_learned, created_at)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
            """,
            (payload.pattern.strip(), payload.match_type, cat, payload.rename_to.strip(), payload.priority, utc_now_iso()),
        )
        row = conn.execute("SELECT * FROM categorization_rules WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _row_to_rule(row)


@router.patch("/{rule_id}", response_model=RuleOut)
def update_rule(rule_id: int, payload: RuleUpdate):
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM categorization_rules WHERE id = ?", (rule_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Rule not found")

        updates: dict[str, object] = {}
        if payload.pattern is not None:
            updates["pattern"] = payload.pattern.strip()
        if payload.match_type is not None:
            updates["match_type"] = payload.match_type
        if payload.category is not None:
            updates["category"] = ensure_category_exists(conn, payload.category)
        if payload.rename_to is not None:
            updates["rename_to"] = payload.rename_to.strip()
        if payload.priority is not None:
            updates["priority"] = payload.priority
        # Manually editing an auto-learned rule promotes it to explicit
        updates["is_auto_learned"] = 0

        set_sql = ", ".join(f"{k} = ?" for k in updates)
        conn.execute(f"UPDATE categorization_rules SET {set_sql} WHERE id = ?", [*updates.values(), rule_id])
        row = conn.execute("SELECT * FROM categorization_rules WHERE id = ?", (rule_id,)).fetchone()
    return _row_to_rule(row)


@router.delete("/{rule_id}")
def delete_rule(rule_id: int):
    with db_session() as conn:
        cur = conn.execute("DELETE FROM categorization_rules WHERE id = ?", (rule_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Rule not found")
    return {"deleted": rule_id}

"""Category listing (ranked by recency) and configuration endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.database import db_session, pick_category_color, utc_now_iso
from app.models import CategoryCreate, CategoryOut, CategoryUpdate
from app.services import get_categories_ranked

router = APIRouter(prefix="/api/categories", tags=["categories"])


@router.get("", response_model=list[CategoryOut])
def list_categories():
    with db_session() as conn:
        return get_categories_ranked(conn)


@router.post("", response_model=CategoryOut, status_code=201)
def create_category(payload: CategoryCreate):
    name = payload.name.strip()
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM categories WHERE LOWER(name) = LOWER(?)", (name,)).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="Category already exists")
        color = payload.color or pick_category_color(name)
        conn.execute(
            """
            INSERT INTO categories (name, is_living_expense, monthly_budget, color, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (name, 1 if payload.is_living_expense else 0, round(float(payload.monthly_budget), 2), color, utc_now_iso()),
        )
        ranked = get_categories_ranked(conn)
    for cat in ranked:
        if cat.name == name:
            return cat
    raise HTTPException(status_code=500, detail="Failed to load created category")


@router.patch("/{cat_id}", response_model=CategoryOut)
def update_category(cat_id: int, payload: CategoryUpdate):
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM categories WHERE id = ?", (cat_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Category not found")

        updates: dict[str, object] = {}
        if payload.is_living_expense is not None:
            updates["is_living_expense"] = 1 if payload.is_living_expense else 0
        if payload.monthly_budget is not None:
            updates["monthly_budget"] = round(float(payload.monthly_budget), 2)
        if payload.color is not None:
            updates["color"] = payload.color.strip()

        if updates:
            set_sql = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE categories SET {set_sql} WHERE id = ?", [*updates.values(), cat_id])

        ranked = get_categories_ranked(conn)
    for cat in ranked:
        if cat.id == cat_id:
            return cat
    raise HTTPException(status_code=404, detail="Category not found")

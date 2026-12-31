"""App settings and generalized Quick Exclusion Toggles."""

from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException

from app.categorizer import get_account_default_categories, get_defer_to_other_merchants
from app.database import db_session, ensure_category_exists, utc_now_iso
from app.models import (
    AppSettingsOut,
    AppSettingsUpdate,
    FilterToggleCreate,
    FilterToggleOut,
    FilterToggleUpdate,
)
from app.services import get_setting, set_setting

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _row_to_toggle(r) -> FilterToggleOut:
    return FilterToggleOut(
        id=int(r["id"]),
        label=r["label"],
        category_name=r["category_name"],
        default_included=bool(r["default_included"]),
        sort_order=int(r["sort_order"]),
    )


@router.get("", response_model=AppSettingsOut)
def get_app_settings():
    with db_session() as conn:
        unexported = int(conn.execute("SELECT COUNT(*) AS cnt FROM transactions WHERE exported_at IS NULL").fetchone()["cnt"])
        total_tx = int(conn.execute("SELECT COUNT(*) AS cnt FROM transactions").fetchone()["cnt"])
        return AppSettingsOut(
            recent_window_months=int(get_setting(conn, "recent_window_months", "18") or "18"),
            top_categories_limit=int(get_setting(conn, "top_categories_limit", "12") or "12"),
            monthly_income=round(float(get_setting(conn, "monthly_income", "0") or "0"), 2),
            last_sheets_export_at=get_setting(conn, "last_sheets_export_at", ""),
            unexported_count=unexported,
            total_transactions=total_tx,
            defer_to_other_merchants=get_defer_to_other_merchants(conn),
            account_default_categories=get_account_default_categories(conn),
        )


@router.patch("", response_model=AppSettingsOut)
def update_app_settings(payload: AppSettingsUpdate):
    with db_session() as conn:
        if payload.recent_window_months is not None:
            set_setting(conn, "recent_window_months", str(payload.recent_window_months))
        if payload.top_categories_limit is not None:
            set_setting(conn, "top_categories_limit", str(payload.top_categories_limit))
        if payload.monthly_income is not None:
            set_setting(conn, "monthly_income", f"{payload.monthly_income:.2f}")
        if payload.defer_to_other_merchants is not None:
            cleaned = [m.strip().lower() for m in payload.defer_to_other_merchants if m and m.strip()]
            set_setting(conn, "defer_to_other_merchants", json.dumps(cleaned))
        if payload.account_default_categories is not None:
            cleaned_map: dict[str, str] = {}
            for k, v in payload.account_default_categories.items():
                ck, cv = k.strip().lower(), v.strip()
                if ck and cv:
                    cleaned_map[ck] = ensure_category_exists(conn, cv)
            set_setting(conn, "account_default_categories", json.dumps(cleaned_map))
    return get_app_settings()


@router.get("/toggles", response_model=list[FilterToggleOut])
def list_toggles():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM saved_filter_toggles ORDER BY sort_order ASC, id ASC").fetchall()
    return [_row_to_toggle(r) for r in rows]


@router.post("/toggles", response_model=FilterToggleOut, status_code=201)
def create_toggle(payload: FilterToggleCreate):
    with db_session() as conn:
        cat = ensure_category_exists(conn, payload.category_name)
        existing = conn.execute(
            "SELECT id FROM saved_filter_toggles WHERE LOWER(category_name) = LOWER(?)",
            (cat,),
        ).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="A quick toggle for this category already exists")
        max_order = conn.execute("SELECT COALESCE(MAX(sort_order), 0) AS m FROM saved_filter_toggles").fetchone()["m"]
        cur = conn.execute(
            """
            INSERT INTO saved_filter_toggles (label, category_name, default_included, sort_order, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (payload.label.strip(), cat, 1 if payload.default_included else 0, int(max_order) + 1, utc_now_iso()),
        )
        row = conn.execute("SELECT * FROM saved_filter_toggles WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _row_to_toggle(row)


@router.patch("/toggles/{toggle_id}", response_model=FilterToggleOut)
def update_toggle(toggle_id: int, payload: FilterToggleUpdate):
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM saved_filter_toggles WHERE id = ?", (toggle_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Toggle not found")

        updates: dict[str, object] = {}
        if payload.label is not None:
            updates["label"] = payload.label.strip()
        if payload.default_included is not None:
            updates["default_included"] = 1 if payload.default_included else 0

        if updates:
            set_sql = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE saved_filter_toggles SET {set_sql} WHERE id = ?", [*updates.values(), toggle_id])
        row = conn.execute("SELECT * FROM saved_filter_toggles WHERE id = ?", (toggle_id,)).fetchone()
    return _row_to_toggle(row)


@router.delete("/toggles/{toggle_id}")
def delete_toggle(toggle_id: int):
    with db_session() as conn:
        cur = conn.execute("DELETE FROM saved_filter_toggles WHERE id = ?", (toggle_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Toggle not found")
    return {"deleted": toggle_id}

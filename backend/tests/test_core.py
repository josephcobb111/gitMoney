"""Unit and API tests for gitMoney using 100% synthetic data."""

from __future__ import annotations

import csv
import io
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_gitmoney.db"
    monkeypatch.setenv("GITMONEY_DB_PATH", str(db_file))

    from app.categorizer import categorizer
    from app.database import init_db
    from app.main import app

    categorizer.invalidate()
    init_db()
    with TestClient(app) as tc:
        yield tc


def _seed_synthetic_history(client: TestClient) -> None:
    samples = [
        ("Corner Market", "2026-01-05", "Food", 84.50),
        ("Corner Market", "2026-01-12", "Food", 62.10),
        ("Corner Market", "2026-01-19", "Food", 71.25),
        ("Metro Transit", "2026-01-08", "Transportation", 35.00),
        ("Metro Transit", "2026-01-22", "Transportation", 35.00),
        ("City Electric", "2026-01-10", "Housing", 145.00),
        ("City Electric", "2026-02-10", "Housing", 150.00),
        ("Index Fund Transfer", "2026-01-15", "Savings", 1000.00),
        ("Side Studio Expense", "2026-01-20", "SideBusiness", 220.00),
        ("Corner Market Refund", "2026-01-21", "Food", -12.50),
    ]
    for name, dt, cat, amt in samples:
        res = client.post(
            "/api/transactions",
            json={"name": name, "date": dt, "category": cat, "amount": amt, "account": "Manual"},
        )
        assert res.status_code == 201


def test_capital_one_card_import_and_review_workflow(client: TestClient):
    _seed_synthetic_history(client)

    csv_content = (
        "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n"
        "2026-02-01,2026-02-02,1234,CORNER MARKET #442,Dining,55.40,\n"
        "2026-02-03,2026-02-04,1234,CAPITAL ONE AUTOPAY PYMT,Payment/Credit,,450.00\n"
        "2026-02-05,2026-02-06,1234,AMZN MKTP US*AB12CD,Merchandise,39.99,\n"
        "2026-01-05,2026-01-06,1234,CORNER MARKET,Dining,84.50,\n"
    ).encode("utf-8")

    # Preview
    prev = client.post("/api/imports/preview", files={"file": ("capone.csv", csv_content, "text/csv")})
    assert prev.status_code == 200
    prev_data = prev.json()
    assert prev_data["detected_institution"] == "capital_one_card"
    assert prev_data["total_rows"] == 4

    # Upload
    up = client.post(
        "/api/imports/upload",
        files={"file": ("capone.csv", csv_content, "text/csv")},
        data={"account_label": "Capital One Card"},
    )
    assert up.status_code == 200
    up_data = up.json()
    assert up_data["total_imported"] == 4
    assert up_data["transfer_flagged"] == 1
    assert up_data["duplicate_flagged"] == 1

    items = {it["raw_description"]: it for it in up_data["items"]}
    # Corner Market should propose Food with high confidence
    assert items["CORNER MARKET #442"]["proposed_category"] == "Food"
    assert items["CORNER MARKET #442"]["amount"] == 55.40
    # Autopay should be flagged as likely transfer and negative credit
    assert items["CAPITAL ONE AUTOPAY PYMT"]["is_likely_transfer"] is True
    assert items["CAPITAL ONE AUTOPAY PYMT"]["amount"] == -450.00
    # Duplicate row should be flagged
    assert items["CORNER MARKET"]["is_duplicate"] is True
    # Amazon should stay non-high confidence so user reviews/annotates it
    assert items["AMZN MKTP US*AB12CD"]["confidence"] < 0.80

    # Approve Corner Market with edit + rule learning
    cm_id = items["CORNER MARKET #442"]["id"]
    app_res = client.post(
        f"/api/imports/pending/{cm_id}/approve",
        json={"name": "Corner Market Groceries", "category": "Food", "learn_rule": True},
    )
    assert app_res.status_code == 200

    # Split Amazon transaction across two categories
    amzn_id = items["AMZN MKTP US*AB12CD"]["id"]
    split_res = client.post(
        f"/api/imports/pending/{amzn_id}/split",
        json={
            "parts": [
                {"name": "Amazon - Lamp", "category": "Housing", "amount": 25.00},
                {"name": "Amazon - Snacks", "category": "Food", "amount": 14.99},
            ]
        },
    )
    assert split_res.status_code == 200
    assert len(split_res.json()["transaction_ids"]) == 2

    # Skip transfer row
    pay_id = items["CAPITAL ONE AUTOPAY PYMT"]["id"]
    skip_res = client.post(f"/api/imports/pending/{pay_id}/skip")
    assert skip_res.status_code == 200


def test_relay_csv_sign_inversion(client: TestClient):
    csv_content = (
        "Date,Description,Amount,Type,Reference,Account,Status\n"
        "2026-02-10,OFFICE SUPPLIES CO,-75.25,Debit,REF1,Operating,Settled\n"
        "2026-02-11,CLIENT ACH DEPOSIT,2500.00,Credit,REF2,Operating,Settled\n"
    ).encode("utf-8")

    up = client.post(
        "/api/imports/upload",
        files={"file": ("relay.csv", csv_content, "text/csv")},
        data={"account_label": "Relay Checking"},
    )
    assert up.status_code == 200
    items = {it["raw_description"]: it for it in up.json()["items"]}
    # Outflow becomes positive expense
    assert items["OFFICE SUPPLIES CO"]["amount"] == 75.25
    # Deposit becomes negative & flagged as transfer/deposit
    assert items["CLIENT ACH DEPOSIT"]["amount"] == -2500.00
    assert items["CLIENT ACH DEPOSIT"]["is_likely_transfer"] is True


def test_cashflow_living_expenses_and_generalized_toggle(client: TestClient):
    _seed_synthetic_history(client)

    # Mark Savings & SideBusiness as non-living expenses via Categories API
    cats = {c["name"]: c for c in client.get("/api/categories").json()}
    client.patch(f"/api/categories/{cats['Savings']['id']}", json={"is_living_expense": False})
    client.patch(f"/api/categories/{cats['SideBusiness']['id']}", json={"is_living_expense": False})

    # Create a generalized quick exclusion toggle
    tog = client.post(
        "/api/settings/toggles",
        json={"label": "SideBusiness", "category_name": "SideBusiness", "default_included": True},
    )
    assert tog.status_code == 201

    # Full range with everything included
    cf_all = client.get("/api/analytics/cashflow?start_date=2026-01-01&end_date=2026-01-31").json()
    # Living: Food (84.5+62.1+71.25-12.5 = 205.35) + Transportation (70) + Housing (145) = 420.35
    assert cf_all["living_expenses_actual"] == pytest.approx(420.35, abs=0.01)
    # Annualized: 420.35 / 30 * 365 = 5114.26
    assert cf_all["living_expenses_annualized"] == pytest.approx(420.35 / 30 * 365, abs=0.02)
    assert cf_all["total_spend"] == pytest.approx(420.35 + 1000.00 + 220.00, abs=0.01)

    # With SideBusiness toggled off
    cf_excl = client.get(
        "/api/analytics/cashflow?start_date=2026-01-01&end_date=2026-01-31&excluded_categories=SideBusiness"
    ).json()
    assert cf_excl["total_spend"] == pytest.approx(420.35 + 1000.00, abs=0.01)


def test_backwards_compatible_sheets_csv_export(client: TestClient):
    _seed_synthetic_history(client)

    res = client.get("/api/export/sheets-csv?mode=unexported&mark_exported=true")
    assert res.status_code == 200
    assert int(res.headers["X-Export-Row-Count"]) == 10

    rows = list(csv.reader(io.StringIO(res.text)))
    assert rows[0] == ["Timestamp", "Transaction Name", "Date", "Category", "How much did it cost?"]
    assert len(rows) == 11
    # Check M/D/YYYY date format
    assert rows[1][2] == "1/5/2026"

    # Subsequent unexported export should have 0 rows until a new transaction is added
    res2 = client.get("/api/export/sheets-csv?mode=unexported&mark_exported=true")
    assert int(res2.headers["X-Export-Row-Count"]) == 0

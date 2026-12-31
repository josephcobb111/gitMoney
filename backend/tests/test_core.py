"""Unit and API tests for gitMoney using 100% synthetic data."""

from __future__ import annotations

import csv
import io
import json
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


def test_health_and_date_bounds(client: TestClient):
    assert client.get("/api/health").json()["status"] == "ok"
    empty_bounds = client.get("/api/analytics/date-bounds").json()
    assert empty_bounds["total_transactions"] == 0

    _seed_synthetic_history(client)
    bounds = client.get("/api/analytics/date-bounds").json()
    assert bounds["total_transactions"] == 10
    assert bounds["min_date"] == "2026-01-05"
    assert bounds["max_date"] == "2026-02-10"
    assert bounds["latest_year"] == 2026
    assert bounds["latest_month"] == 2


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
    assert items["CORNER MARKET #442"]["proposed_category"] == "Food"
    assert items["CORNER MARKET #442"]["amount"] == 55.40
    assert items["CORNER MARKET #442"]["account_number"] == "1234"
    assert items["CAPITAL ONE AUTOPAY PYMT"]["is_likely_transfer"] is True
    assert items["CAPITAL ONE AUTOPAY PYMT"]["amount"] == -450.00
    assert items["CORNER MARKET"]["is_duplicate"] is True
    assert items["AMZN MKTP US*AB12CD"]["proposed_category"] == "Other"

    # List batches & pending queue
    batches = client.get("/api/imports/batches").json()
    assert len(batches) == 1
    assert batches[0]["pending_count"] == 4

    pending_res = client.get("/api/imports/pending?status=pending").json()
    assert pending_res["counts"]["pending"] == 4
    # Regular non-skip items must appear before flagged (duplicate/transfer) items
    pending_flags = [it["is_duplicate"] or it["is_likely_transfer"] for it in pending_res["items"]]
    assert pending_flags == [False, False, True, True]

    # Edit pending row inline
    cm_id = items["CORNER MARKET #442"]["id"]
    upd = client.patch(f"/api/imports/pending/{cm_id}", json={"proposed_name": "Corner Market Fresh"})
    assert upd.status_code == 200
    assert upd.json()["proposed_name"] == "Corner Market Fresh"

    # Approve Corner Market with rule learning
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

    # Skip and restore transfer row
    pay_id = items["CAPITAL ONE AUTOPAY PYMT"]["id"]
    assert client.post(f"/api/imports/pending/{pay_id}/skip").status_code == 200
    assert client.post(f"/api/imports/pending/{pay_id}/restore").status_code == 200
    assert client.post(f"/api/imports/pending/{pay_id}/skip").status_code == 200

    # Rescore remaining pending rows
    rescore = client.post("/api/imports/pending/rescore")
    assert rescore.status_code == 200
    assert rescore.json()["rescored"] >= 1

    # Cancel remaining in-progress rows from partially approved batch (keeps approved ledger rows)
    cancel_partial = client.post(f"/api/imports/batches/{up_data['batch_id']}/cancel")
    assert cancel_partial.status_code == 200
    assert cancel_partial.json()["batch_deleted"] is False
    assert cancel_partial.json()["removed_count"] >= 1

    # Upload a brand-new batch and cancel it completely before approving anything
    up2 = client.post(
        "/api/imports/upload",
        files={"file": ("capone_cancel.csv", csv_content, "text/csv")},
        data={"account_label": "Capital One Card"},
    )
    assert up2.status_code == 200
    cancel_full = client.post(f"/api/imports/batches/{up2.json()['batch_id']}/cancel")
    assert cancel_full.status_code == 200
    assert cancel_full.json()["batch_deleted"] is True
    assert cancel_full.json()["removed_count"] == 4

    # Also verify concatenated bank string matches manually named historical entry as duplicate
    client.post(
        "/api/transactions",
        json={"name": "City of Metro Water", "date": "2026-04-19", "category": "Housing", "amount": 87.26, "account": "Historical Import"},
    )
    dup_csv = (
        "Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance\n"
        "4321,Withdrawal from CITYOFMETROUTIL WEBPAYMENT,04/19/26,Debit,87.26,4000.00\n"
    ).encode("utf-8")
    up_dup = client.post("/api/imports/upload", files={"file": ("dup_util.csv", dup_csv, "text/csv")})
    assert up_dup.status_code == 200
    dup_item = up_dup.json()["items"][0]
    assert dup_item["is_duplicate"] is True
    assert dup_item["duplicate_of_name"] == "City of Metro Water"

    # Bulk-skip all remaining flagged items
    bskip = client.post("/api/imports/pending/bulk-skip?flagged_only=true")
    assert bskip.status_code == 200
    assert bskip.json()["skipped_count"] >= 1

    # Delete original batch record cleanly
    del_batch = client.delete(f"/api/imports/batches/{up_data['batch_id']}")
    assert del_batch.status_code == 200


def test_capital_one_bank_relay_and_generic_parsers(client: TestClient):
    _seed_synthetic_history(client)

    # Capital One Bank (Checking/Savings) with account-number default configured
    client.patch("/api/settings", json={"account_default_categories": {"9999": "Miscellaneous"}})
    cap_bank = (
        "Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance\n"
        "9999,CITY ELECTRIC AUTOPAY,02/15/26,Debit,148.00,5000.00\n"
        "9999,DIRECT DEPOSIT PAYROLL,02/14/26,Credit,3000.00,5148.00\n"
    ).encode("utf-8")
    up_bank = client.post("/api/imports/upload", files={"file": ("capbank.csv", cap_bank, "text/csv")})
    assert up_bank.status_code == 200
    assert up_bank.json()["institution"] == "capital_one_bank"
    bank_items = {it["raw_description"]: it for it in up_bank.json()["items"]}
    assert bank_items["CITY ELECTRIC AUTOPAY"]["amount"] == 148.00
    assert bank_items["CITY ELECTRIC AUTOPAY"]["account_number"] == "9999"
    assert bank_items["CITY ELECTRIC AUTOPAY"]["proposed_category"] == "Miscellaneous"
    assert bank_items["DIRECT DEPOSIT PAYROLL"]["amount"] == -3000.00
    assert bank_items["DIRECT DEPOSIT PAYROLL"]["is_likely_transfer"] is True

    # Relay Business Checking with account-level default category configured
    client.patch("/api/settings", json={"account_default_categories": {"relay": "SideBusiness"}})
    relay_csv = (
        "Date,Description,Amount,Type,Reference,Account,Status\n"
        "2026-02-10,OFFICE SUPPLIES CO,-75.25,Debit,REF1,Operating,Settled\n"
        "2026-02-11,CLIENT ACH DEPOSIT,2500.00,Credit,REF2,Operating,Settled\n"
    ).encode("utf-8")
    up_relay = client.post(
        "/api/imports/upload",
        files={"file": ("relay.csv", relay_csv, "text/csv")},
        data={"account_label": "Relay Checking"},
    )
    assert up_relay.status_code == 200
    relay_items = {it["raw_description"]: it for it in up_relay.json()["items"]}
    assert relay_items["OFFICE SUPPLIES CO"]["amount"] == 75.25
    assert relay_items["OFFICE SUPPLIES CO"]["account_number"] == "Operating"
    assert relay_items["OFFICE SUPPLIES CO"]["proposed_category"] == "SideBusiness"
    assert relay_items["OFFICE SUPPLIES CO"]["confidence"] >= 0.90
    assert relay_items["CLIENT ACH DEPOSIT"]["amount"] == -2500.00
    assert relay_items["CLIENT ACH DEPOSIT"]["is_likely_transfer"] is True

    # Generic CSV with explicit column mapping override
    generic_csv = ("Posted,MerchantName,TotalVal\n02/20/2026,Corner Market,(15.00)\n02/21/2026,Corner Market,42.50\n").encode("utf-8")
    mapping = {
        "date_col": "Posted",
        "description_col": "MerchantName",
        "amount_col": "TotalVal",
        "invert_sign": False,
    }
    up_gen = client.post(
        "/api/imports/upload",
        files={"file": ("generic.csv", generic_csv, "text/csv")},
        data={"account_label": "Other Card", "mapping_json": json.dumps(mapping)},
    )
    assert up_gen.status_code == 200
    gen_items = up_gen.json()["items"]
    assert len(gen_items) == 2
    assert sorted(i["amount"] for i in gen_items) == [-15.00, 42.50]

    # Bulk approve high confidence non-flagged items
    bulk = client.post(
        "/api/imports/pending/bulk-approve",
        json={"min_confidence": 0.80, "exclude_flagged": True, "learn_rules": True},
    )
    assert bulk.status_code == 200
    assert bulk.json()["approved_count"] >= 1


def test_ledger_crud_and_split(client: TestClient):
    _seed_synthetic_history(client)

    listed = client.get("/api/transactions?search=Corner&sort_by=amount&sort_dir=desc").json()
    assert listed["total_count"] == 4
    first_id = listed["items"][0]["id"]

    # Update
    patched = client.patch(f"/api/transactions/{first_id}", json={"name": "Corner Market Updated", "notes": "Weekly groceries"})
    assert patched.status_code == 200
    assert patched.json()["name"] == "Corner Market Updated"

    # Split existing ledger transaction
    split = client.post(
        f"/api/transactions/{first_id}/split",
        json={
            "parts": [
                {"name": "Groceries part", "category": "Food", "amount": 50.00},
                {"name": "Household part", "category": "Housing", "amount": 34.50},
            ]
        },
    )
    assert split.status_code == 200
    new_ids = [tx["id"] for tx in split.json()]
    assert len(new_ids) == 2

    # Delete one split piece
    assert client.delete(f"/api/transactions/{new_ids[0]}").status_code == 200

    # Database duplicate scanner catches same-day concatenated bank duplicate
    client.post(
        "/api/transactions",
        json={"name": "City of Metro Water", "date": "2026-05-10", "category": "Housing", "amount": 87.26, "account": "Manual"},
    )
    client.post(
        "/api/transactions",
        json={"name": "CITYOFMETROUTIL WEBPAYMENT", "date": "2026-05-10", "category": "Housing", "amount": 87.26, "account": "Capital One"},
    )
    scan = client.get("/api/transactions/duplicates").json()
    assert scan["total_groups"] >= 1
    assert any(g["amount"] == 87.26 and g["confidence"] == "high" for g in scan["groups"])


def test_rules_categories_and_settings_crud(client: TestClient):
    _seed_synthetic_history(client)

    # Create category
    cat = client.post("/api/categories", json={"name": "Travel", "is_living_expense": True, "monthly_budget": 300.0})
    assert cat.status_code == 201
    cat_id = cat.json()["id"]
    assert client.patch(f"/api/categories/{cat_id}", json={"monthly_budget": 350.0, "color": "#2563EB"}).status_code == 200

    # Rules CRUD (contains, exact, startswith, regex)
    r = client.post(
        "/api/rules",
        json={"pattern": "local cafe", "match_type": "contains", "category": "Food", "rename_to": "Local Cafe", "priority": 10},
    )
    assert r.status_code == 201
    rule_id = r.json()["id"]
    assert len(client.get("/api/rules").json()) == 1
    assert client.patch(f"/api/rules/{rule_id}", json={"priority": 5}).status_code == 200

    # Rule should take priority when predicting
    csv_bytes = b"Date,Description,Amount\n2026-03-01,LOCAL CAFE DOWNTOWN,8.75\n"
    up = client.post("/api/imports/upload", files={"file": ("cafe.csv", csv_bytes, "text/csv")})
    assert up.status_code == 200
    item = up.json()["items"][0]
    assert item["proposed_category"] == "Food"
    assert item["proposed_name"] == "Local Cafe"
    assert item["confidence"] >= 0.95

    assert client.delete(f"/api/rules/{rule_id}").status_code == 200

    # Settings & Quick Toggles CRUD
    s = client.patch("/api/settings", json={"monthly_income": 8000.0, "top_categories_limit": 10, "recent_window_months": 12})
    assert s.status_code == 200
    assert s.json()["monthly_income"] == 8000.0

    tog = client.post("/api/settings/toggles", json={"label": "SideBusiness", "category_name": "SideBusiness", "default_included": True})
    assert tog.status_code == 201
    tog_id = tog.json()["id"]
    assert client.patch(f"/api/settings/toggles/{tog_id}", json={"default_included": False}).status_code == 200
    assert len(client.get("/api/settings/toggles").json()) == 1
    assert client.delete(f"/api/settings/toggles/{tog_id}").status_code == 200


def test_cashflow_monthly_spending_and_generalized_toggle(client: TestClient):
    _seed_synthetic_history(client)

    cats = {c["name"]: c for c in client.get("/api/categories").json()}
    client.patch(f"/api/categories/{cats['Savings']['id']}", json={"is_living_expense": False})
    client.patch(f"/api/categories/{cats['SideBusiness']['id']}", json={"is_living_expense": False})
    client.patch(f"/api/categories/{cats['Food']['id']}", json={"monthly_budget": 300.0})

    # Full range with everything included
    cf_all = client.get("/api/analytics/cashflow?start_date=2026-01-01&end_date=2026-01-31").json()
    assert cf_all["living_expenses_actual"] == pytest.approx(420.35, abs=0.01)
    assert cf_all["living_expenses_annualized"] == pytest.approx(420.35 / 30 * 365, abs=0.02)
    assert cf_all["total_spend"] == pytest.approx(420.35 + 1000.00 + 220.00, abs=0.01)

    # With SideBusiness toggled off
    cf_excl = client.get("/api/analytics/cashflow?start_date=2026-01-01&end_date=2026-01-31&excluded_categories=SideBusiness").json()
    assert cf_excl["total_spend"] == pytest.approx(420.35 + 1000.00, abs=0.01)

    # Monthly Spending vs Budget
    monthly = client.get("/api/analytics/monthly?year=2026&month=1&excluded_categories=SideBusiness").json()
    assert monthly["total_budget"] == 300.0
    assert monthly["living_actual"] == pytest.approx(420.35, abs=0.01)
    assert len(monthly["trend"]) == 12


def test_backwards_compatible_sheets_csv_export(client: TestClient):
    _seed_synthetic_history(client)

    res = client.get("/api/export/sheets-csv?mode=unexported&mark_exported=true")
    assert res.status_code == 200
    assert int(res.headers["X-Export-Row-Count"]) == 10

    rows = list(csv.reader(io.StringIO(res.text)))
    assert rows[0] == ["Timestamp", "Transaction Name", "Date", "Category", "How much did it cost?"]
    assert len(rows) == 11
    assert rows[1][2] == "1/5/2026"

    # Subsequent unexported export should have 0 rows until a new transaction is added
    res2 = client.get("/api/export/sheets-csv?mode=unexported&mark_exported=true")
    assert int(res2.headers["X-Export-Row-Count"]) == 0

    # Add a new tx and test mark-all-exported
    client.post(
        "/api/transactions",
        json={"name": "Cash Coffee", "date": "2026-03-01", "category": "Food", "amount": 5.25, "account": "Cash"},
    )
    marked = client.post("/api/export/mark-all-exported")
    assert marked.status_code == 200
    assert marked.json()["marked_count"] == 1


def test_simplified_display_names_and_transfer_detection():
    from app.categorizer import clean_display_name
    from app.parsers import detect_transfer

    assert clean_display_name("Withdrawal from Metro Gas QGC") == "Metro Gas QGC"
    assert clean_display_name("Debit Card Purchase - CORNER MARKET #442") == "Corner Market"
    assert clean_display_name("AMZN MKTP US*AB12CD") == "Amazon"
    assert clean_display_name("Zelle payment to Alex Smith") == "Zelle - Alex Smith"
    assert clean_display_name("ACH Withdrawal - CITY ELECTRIC") == "City Electric"

    is_t1, _ = detect_transfer("Withdrawal from CHASE CREDIT CRD EPAY", 400.0)
    assert is_t1 is True
    is_t2, _ = detect_transfer("CAPITAL ONE MOBILE PMT", 250.0)
    assert is_t2 is True
    is_t3, _ = detect_transfer("Withdrawal from Metro Gas QGC", 42.10)
    assert is_t3 is False
    is_t4, _ = detect_transfer("Savings Vault - Withdrawal to Household Checking XXXXXXX4321", 500.0)
    assert is_t4 is True
    is_t5, _ = detect_transfer("Move funds to Main Acct ****8765", 300.0, known_account_numbers={"8765"})
    assert is_t5 is True
    is_t6, _ = detect_transfer("CREDIT-CASH BACK XW9-0AA", -25.00)
    assert is_t6 is True


def test_hsa_eligibility_and_defer_to_other_workflow(client: TestClient):
    _seed_synthetic_history(client)

    # Amazon, Instacart, and Venmo default to Other on first pass
    csv_bytes = (
        "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n"
        "2026-03-02,2026-03-03,1234,INSTACART GROCERY,Groceries,88.40,\n"
        "2026-03-04,2026-03-05,1234,AMZN MKTP US*9988,Merchandise,45.00,\n"
        "2026-03-04,2026-03-05,1234,VENMO PAYMENT,Transfers,60.00,\n"
        "2026-03-05,2026-03-06,1234,CITY PHARMACY,Health,32.50,\n"
    ).encode("utf-8")
    up = client.post("/api/imports/upload", files={"file": ("march.csv", csv_bytes, "text/csv")})
    assert up.status_code == 200
    by_raw = {it["raw_description"]: it for it in up.json()["items"]}
    assert by_raw["INSTACART GROCERY"]["proposed_category"] == "Other"
    assert by_raw["AMZN MKTP US*9988"]["proposed_category"] == "Other"
    assert by_raw["VENMO PAYMENT"]["proposed_category"] == "Other"

    # Approve Instacart as Other, approve Pharmacy as Health + HSA Eligible
    assert (
        client.post(
            f"/api/imports/pending/{by_raw['INSTACART GROCERY']['id']}/approve",
            json={"category": "Other"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/imports/pending/{by_raw['CITY PHARMACY']['id']}/approve",
            json={"category": "Health", "is_hsa_eligible": True},
        ).status_code
        == 200
    )

    # Date bounds reports both Other and HSA counts
    bounds = client.get("/api/analytics/date-bounds").json()
    assert bounds["other_count"] == 1
    assert bounds["hsa_count"] == 1
    assert bounds["hsa_total"] == pytest.approx(32.50, abs=0.01)

    # Filter HSA-only in ledger & export HSA CSV
    hsa_list = client.get("/api/transactions?hsa_only=true").json()
    assert hsa_list["total_count"] == 1
    assert hsa_list["items"][0]["is_hsa_eligible"] is True

    hsa_csv = client.get("/api/export/hsa-csv")
    assert hsa_csv.status_code == 200
    assert int(hsa_csv.headers["X-Export-Row-Count"]) == 1
    assert "City Pharmacy" in hsa_csv.text

    # Resolve Other: re-categorize Instacart from Other -> Food
    other_list = client.get("/api/transactions?category=Other").json()
    assert other_list["total_count"] == 1
    instacart_tx_id = other_list["items"][0]["id"]
    upd = client.patch(
        f"/api/transactions/{instacart_tx_id}",
        json={"name": "Instacart - Groceries", "category": "Food", "is_hsa_eligible": False},
    )
    assert upd.status_code == 200
    assert client.get("/api/analytics/date-bounds").json()["other_count"] == 0

    # Update deferred merchants setting
    s_upd = client.patch("/api/settings", json={"defer_to_other_merchants": ["amazon", "instacart", "target"]})
    assert s_upd.status_code == 200
    assert "target" in s_upd.json()["defer_to_other_merchants"]

    # Verify automatic offline HSA prediction & Cancel All Imports across multiple files
    hsa_csv_1 = (
        "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n"
        "2026-03-10,2026-03-11,1234,CVS PHARMACY #102,Health,24.99,\n"
        "2026-03-11,2026-03-12,1234,ANTHEM HEALTH INSURANCE,Insurance,320.00,\n"
    ).encode("utf-8")
    hsa_csv_2 = (
        "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n"
        "2026-03-12,2026-03-13,1234,METRO DENTAL CLINIC,Health,185.00,\n"
        "2026-03-13,2026-03-14,1234,CITY FITNESS GYM,Health,50.00,\n"
    ).encode("utf-8")

    u1 = client.post("/api/imports/upload", files={"file": ("batch1.csv", hsa_csv_1, "text/csv")})
    u2 = client.post("/api/imports/upload", files={"file": ("batch2.csv", hsa_csv_2, "text/csv")})
    assert u1.status_code == 200 and u2.status_code == 200

    p1 = {it["raw_description"]: it for it in u1.json()["items"]}
    p2 = {it["raw_description"]: it for it in u2.json()["items"]}
    assert p1["CVS PHARMACY #102"]["is_hsa_eligible"] is True
    assert p1["ANTHEM HEALTH INSURANCE"]["is_hsa_eligible"] is False
    assert p2["METRO DENTAL CLINIC"]["is_hsa_eligible"] is True
    assert p2["CITY FITNESS GYM"]["is_hsa_eligible"] is False

    # Cancel all in-progress imports at once (2 unapproved from march.csv + 4 from batch1/batch2 = 6)
    cancel_all = client.post("/api/imports/batches/cancel-all")
    assert cancel_all.status_code == 200
    assert cancel_all.json()["removed_count"] == 6
    assert client.get("/api/imports/pending?status=pending").json()["counts"]["pending"] == 0
    # Already-approved ledger transactions remain untouched
    assert client.get("/api/transactions?hsa_only=true").json()["total_count"] == 1

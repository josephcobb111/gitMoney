"""Bank statement CSV parsers, duplicate detection, and transfer flagging.

Supports:
- Capital One Credit Card CSV
- Capital One Checking/Savings CSV
- Relay Business Checking CSV
- Generic CSV with auto-detection and user-configurable column mapping
"""

from __future__ import annotations

import csv
import hashlib
import io
import re
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Optional

from app.categorizer import normalize_merchant
from app.models import ColumnMapping, CsvPreviewOut

DATE_FORMATS = (
    "%Y-%m-%d",
    "%m/%d/%Y",
    "%m/%d/%y",
    "%Y/%m/%d",
    "%m-%d-%Y",
    "%b %d, %Y",
    "%B %d, %Y",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
)

TRANSFER_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(
            r"\b(capital one|chase|fidelity|amex|american express|citi|discover|barclays|elan|synchrony|apple card)\b"
            r".*\b(autopay|payment|pymt|pmt|epay|crcardpmt|credit\s*crd|card\s*services|bill\s*pay|card)\b",
            re.I,
        ),
        "Likely credit card payment",
    ),
    (
        re.compile(
            r"\b(autopay|online payment|mobile pmt|payment\s*[-–]?\s*thank you|"
            r"credit\s*crd|crcardpmt|card payment|epayment|cc\s+payment)\b",
            re.I,
        ),
        "Likely credit card payment",
    ),
    (
        re.compile(
            r"\b(internal transfer|account transfer|online transfer|monthly transfer|scheduled transfer|"
            r"transfer (to|from) (checking|savings|360|money market|account))\b",
            re.I,
        ),
        "Likely internal bank transfer",
    ),
    (
        re.compile(
            r"\b(?:withdrawal|deposit|transfer)\s+(?:to|from)\b.*?(?:x{3,}|\*{3,})\d{3,4}\b",
            re.I,
        ),
        "Likely internal bank transfer",
    ),
    (
        re.compile(
            r"\b(?:withdrawal|deposit)\s+(?:to|from)\s+.*?\b(?:checking|savings|360|money\s+market)\b",
            re.I,
        ),
        "Likely internal bank transfer",
    ),
    (
        re.compile(
            r"\b(?:credit[-\s]*cash\s*back|cash\s*back(?:\s*(?:credit|redemption|bonus|reward))?|"
            r"cashback(?:\s*(?:credit|bonus|reward))?|rewards?\s+(?:credit|redemption)|statement\s+credit)\b",
            re.I,
        ),
        "Likely cash back / rewards credit",
    ),
    (
        re.compile(r"\b(direct deposit|payroll|salary|interest paid|monthly interest|dividend|tax refund)\b", re.I),
        "Likely income / deposit",
    ),
]

MASKED_ACCT_RE = re.compile(r"(?:x{2,}|\*{2,}|ending\s+in\s+|acct\s*#?\s*)(\d{4})\b", re.IGNORECASE)


@dataclass
class ParsedRow:
    date: str
    raw_description: str
    amount: float
    account: str
    account_number: str
    external_hash: str
    is_likely_transfer: bool
    transfer_reason: str


def parse_date_iso(raw: str) -> Optional[str]:
    val = (raw or "").strip()
    if not val:
        return None
    # Strip trailing timezone or fractional seconds if ISO-like
    cleaned = val.split("Z")[0].split(".")[0].strip()
    for fmt in DATE_FORMATS:
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.strftime("%Y-%m-%d")
        except ValueError:
            continue
    # Handle single-digit month/day with timestamps like "10/31/2026 20:45:06"
    first_part = cleaned.split(" ")[0]
    for fmt in ("%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(first_part, fmt)
            return dt.strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def parse_amount(raw: str) -> Optional[float]:
    val = (raw or "").strip()
    if not val or val in ("-", "--", "N/A"):
        return None
    negative = False
    if val.startswith("(") and val.endswith(")"):
        negative = True
        val = val[1:-1]
    val = val.replace("$", "").replace(",", "").replace(" ", "")
    try:
        num = float(val)
        return -abs(num) if negative else num
    except ValueError:
        return None


def detect_transfer(
    raw_description: str,
    amount: float,
    tx_type: str = "",
    known_account_numbers: Optional[set[str]] = None,
) -> tuple[bool, str]:
    text = f"{raw_description} {tx_type}".strip()
    for rx, reason in TRANSFER_PATTERNS:
        if rx.search(text):
            return True, reason

    # Check if the description references one of the user's own known 4-digit account numbers
    if known_account_numbers:
        for match in MASKED_ACCT_RE.finditer(text):
            last4 = match.group(1)
            if last4 in known_account_numbers:
                return True, f"Likely internal transfer (linked account ····{last4})"

    return False, ""


def get_known_account_last4s(conn: sqlite3.Connection) -> set[str]:
    """Collect 4-digit account numbers seen across imported accounts for self-transfer detection."""
    last4s: set[str] = set()
    for table in ("transactions", "pending_transactions"):
        rows = conn.execute(f"SELECT DISTINCT account_number FROM {table} WHERE account_number != ''").fetchall()
        for r in rows:
            digits = re.sub(r"\D", "", str(r["account_number"] or ""))
            if len(digits) >= 4:
                last4s.add(digits[-4:])
    return last4s


def _decode_csv(content: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return content.decode(enc)
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="replace")


def _read_csv_rows(content: bytes) -> tuple[list[str], list[dict[str, str]]]:
    text = _decode_csv(content)
    # Strip leading blank lines
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        return [], []
    reader = csv.DictReader(io.StringIO("\n".join(lines)))
    headers = [h.strip() for h in (reader.fieldnames or []) if h is not None]
    rows: list[dict[str, str]] = []
    for raw_row in reader:
        cleaned_row = {(k.strip() if k else ""): (v.strip() if v else "") for k, v in raw_row.items()}
        if any(cleaned_row.values()):
            rows.append(cleaned_row)
    return headers, rows


def detect_institution_and_mapping(headers: list[str], rows: list[dict[str, str]]) -> tuple[str, ColumnMapping]:
    """Identify Capital One (card/bank), Relay, or Generic CSV format."""
    lower_map = {h.lower(): h for h in headers}

    # 1. Capital One Credit Card: Transaction Date, Posted Date, Card No., Description, Category, Debit, Credit
    if "transaction date" in lower_map and "debit" in lower_map and "credit" in lower_map and "description" in lower_map:
        return (
            "capital_one_card",
            ColumnMapping(
                date_col=lower_map["transaction date"],
                description_col=lower_map["description"],
                debit_col=lower_map["debit"],
                credit_col=lower_map["credit"],
                account_number_col=lower_map.get("card no.") or lower_map.get("card no") or lower_map.get("card number"),
                invert_sign=False,
            ),
        )

    # 2. Capital One Checking/Savings:
    # Account Number, Transaction Description, Transaction Date, Transaction Type, Transaction Amount, Balance
    if "transaction description" in lower_map and "transaction amount" in lower_map and "transaction type" in lower_map:
        return (
            "capital_one_bank",
            ColumnMapping(
                date_col=lower_map.get("transaction date") or headers[0],
                description_col=lower_map["transaction description"],
                amount_col=lower_map["transaction amount"],
                type_col=lower_map["transaction type"],
                account_number_col=lower_map.get("account number") or lower_map.get("account no.") or lower_map.get("account no"),
                invert_sign=False,
            ),
        )

    # 3. Relay Business Checking: Date, Description, Amount, (Type / Reference / Account / Status)
    if (
        "date" in lower_map
        and "description" in lower_map
        and "amount" in lower_map
        and ("reference" in lower_map or "account" in lower_map or "status" in lower_map or "payment method" in lower_map)
    ):
        # Relay exports outflows as negative numbers; invert so expenses are positive
        invert = _infer_should_invert(rows, lower_map["amount"])
        return (
            "relay",
            ColumnMapping(
                date_col=lower_map["date"],
                description_col=lower_map["description"],
                amount_col=lower_map["amount"],
                type_col=lower_map.get("type"),
                account_number_col=lower_map.get("account number") or lower_map.get("account"),
                invert_sign=invert,
            ),
        )

    # 4. Generic fallback
    date_col = _find_header(headers, ("transaction date", "date", "posted date", "posting date")) or headers[0]
    desc_col = _find_header(
        headers, ("description", "transaction description", "merchant", "name", "transaction name", "memo", "payee")
    ) or (headers[1] if len(headers) > 1 else headers[0])
    debit_col = _find_header(headers, ("debit", "outflow", "withdrawal"))
    credit_col = _find_header(headers, ("credit", "inflow", "deposit"))
    amount_col = _find_header(headers, ("amount", "transaction amount", "how much did it cost?", "value", "total"))
    type_col = _find_header(headers, ("transaction type", "type", "dr/cr"))
    acct_num_col = _find_header(headers, ("account number", "account no", "card no.", "card no", "card number", "account"))

    if debit_col and credit_col and not amount_col:
        return (
            "generic",
            ColumnMapping(
                date_col=date_col,
                description_col=desc_col,
                debit_col=debit_col,
                credit_col=credit_col,
                account_number_col=acct_num_col,
                invert_sign=False,
            ),
        )

    amt_target = amount_col or (headers[-1] if headers else "")
    invert = _infer_should_invert(rows, amt_target) if (amt_target and not type_col) else False
    return (
        "generic",
        ColumnMapping(
            date_col=date_col,
            description_col=desc_col,
            amount_col=amt_target,
            type_col=type_col,
            account_number_col=acct_num_col,
            invert_sign=invert,
        ),
    )


def _find_header(headers: list[str], candidates: tuple[str, ...]) -> Optional[str]:
    lower_map = {h.lower(): h for h in headers}
    for cand in candidates:
        if cand in lower_map:
            return lower_map[cand]
    for h in headers:
        hl = h.lower()
        if any(cand in hl for cand in candidates):
            return h
    return None


def _infer_should_invert(rows: list[dict[str, str]], amount_col: str) -> bool:
    """If the majority of non-zero amounts in a bank CSV are negative, outflows are negative so invert them."""
    neg = 0
    pos = 0
    for r in rows[:50]:
        val = parse_amount(r.get(amount_col, ""))
        if val is None or val == 0:
            continue
        if val < 0:
            neg += 1
        else:
            pos += 1
    return neg > pos


def preview_csv(content: bytes) -> CsvPreviewOut:
    headers, rows = _read_csv_rows(content)
    if not headers:
        raise ValueError("CSV file appears empty or has no header row.")
    institution, mapping = detect_institution_and_mapping(headers, rows)
    return CsvPreviewOut(
        headers=headers,
        detected_institution=institution,
        suggested_mapping=mapping,
        sample_rows=rows[:8],
        total_rows=len(rows),
    )


def compute_external_hash(date: str, raw_description: str, amount: float, account: str, occurrence: int = 0) -> str:
    payload = f"{date}|{raw_description.strip().lower()}|{amount:.2f}|{account.strip().lower()}|{occurrence}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def parse_csv_transactions(
    content: bytes,
    account_label: str = "",
    mapping_override: Optional[ColumnMapping] = None,
) -> tuple[str, list[ParsedRow]]:
    """Parse bank CSV bytes into normalized ParsedRow records."""
    headers, rows = _read_csv_rows(content)
    if not headers:
        raise ValueError("CSV file appears empty or has no header row.")

    institution, detected_mapping = detect_institution_and_mapping(headers, rows)
    mapping = mapping_override or detected_mapping
    effective_account = account_label.strip() or _default_account_name(institution)

    parsed: list[ParsedRow] = []
    seen_in_file: dict[tuple[str, str, float], int] = {}

    for row in rows:
        iso_date = parse_date_iso(row.get(mapping.date_col, ""))
        raw_desc = (row.get(mapping.description_col, "") or "").strip()
        if not iso_date or not raw_desc:
            continue

        tx_type = (row.get(mapping.type_col, "") or "").strip() if mapping.type_col else ""
        amount: Optional[float] = None

        if mapping.debit_col or mapping.credit_col:
            debit_val = parse_amount(row.get(mapping.debit_col or "", "")) if mapping.debit_col else None
            credit_val = parse_amount(row.get(mapping.credit_col or "", "")) if mapping.credit_col else None
            if debit_val is not None and debit_val != 0:
                amount = abs(debit_val)
            elif credit_val is not None and credit_val != 0:
                amount = -abs(credit_val)
            elif debit_val == 0 or credit_val == 0:
                amount = 0.0
        elif mapping.amount_col:
            raw_amt = parse_amount(row.get(mapping.amount_col, ""))
            if raw_amt is not None:
                if mapping.type_col and tx_type:
                    tl = tx_type.lower()
                    if "debit" in tl or "withdrawal" in tl or "out" in tl or tl == "dr":
                        amount = abs(raw_amt)
                    elif "credit" in tl or "deposit" in tl or "in" in tl or tl == "cr":
                        amount = -abs(raw_amt)
                    else:
                        amount = -raw_amt if mapping.invert_sign else raw_amt
                else:
                    amount = -raw_amt if mapping.invert_sign else raw_amt

        if amount is None:
            continue

        amount = round(amount, 2)
        key = (iso_date, raw_desc.lower(), amount)
        occ = seen_in_file.get(key, 0)
        seen_in_file[key] = occ + 1

        ext_hash = compute_external_hash(iso_date, raw_desc, amount, effective_account, occ)
        is_transfer, transfer_reason = detect_transfer(raw_desc, amount, tx_type)

        # For Relay or Checking, positive deposits (negative in our expense convention) are often income/transfers
        if not is_transfer and amount < 0 and institution in ("capital_one_bank", "relay"):
            if any(kw in raw_desc.lower() for kw in ("deposit", "transfer", "wire", "ach credit", "payout", "stripe")):
                is_transfer = True
                transfer_reason = "Likely deposit or incoming transfer"

        acct_num = (row.get(mapping.account_number_col, "") or "").strip() if mapping.account_number_col else ""

        parsed.append(
            ParsedRow(
                date=iso_date,
                raw_description=raw_desc,
                amount=amount,
                account=effective_account,
                account_number=acct_num,
                external_hash=ext_hash,
                is_likely_transfer=is_transfer,
                transfer_reason=transfer_reason,
            )
        )

    return institution, parsed


def _default_account_name(institution: str) -> str:
    return {
        "capital_one_card": "Capital One Card",
        "capital_one_bank": "Capital One Bank",
        "relay": "Relay",
        "generic": "Imported CSV",
    }.get(institution, "Imported CSV")


def _names_look_related(raw_a: str, raw_b: str) -> bool:
    """Return True if two merchant names share words or space-stripped substrings."""
    norm_a = normalize_merchant(raw_a)
    norm_b = normalize_merchant(raw_b)
    if not norm_a or not norm_b:
        return False

    tokens_a = set(norm_a.split())
    tokens_b = set(norm_b.split())
    if tokens_a & tokens_b:
        return True

    # Handle concatenated bank descriptions like "CITYOFMETROUTIL" vs "City of Metro Water"
    compact_a = norm_a.replace(" ", "")
    compact_b = norm_b.replace(" ", "")
    if compact_a in compact_b or compact_b in compact_a:
        return True
    if any(len(tok) >= 4 and tok in compact_b for tok in tokens_a):
        return True
    if any(len(tok) >= 4 and tok in compact_a for tok in tokens_b):
        return True
    return False


def find_duplicate_transaction(
    conn: sqlite3.Connection,
    date_iso: str,
    raw_description: str,
    amount: float,
    external_hash: str,
) -> Optional[int]:
    """Return existing transaction ID if this row is likely a duplicate."""
    # 1. Exact hash match against approved transactions
    exact = conn.execute(
        "SELECT id FROM transactions WHERE external_hash = ? LIMIT 1",
        (external_hash,),
    ).fetchone()
    if exact:
        return int(exact["id"])

    # 2. Match within +/- 2 days with identical amount
    try:
        dt = datetime.strptime(date_iso, "%Y-%m-%d")
    except ValueError:
        return None
    d_min = (dt - timedelta(days=2)).strftime("%Y-%m-%d")
    d_max = (dt + timedelta(days=2)).strftime("%Y-%m-%d")

    candidates = conn.execute(
        """
        SELECT id, name, raw_description, date
        FROM transactions
        WHERE date BETWEEN ? AND ?
          AND ABS(amount - ?) < 0.005
        ORDER BY ABS(JULIANDAY(date) - JULIANDAY(?)) ASC, id DESC
        """,
        (d_min, d_max, amount, date_iso),
    ).fetchall()

    if not candidates:
        return None

    # Prefer a candidate whose name/description is related (including concatenated bank strings)
    for cand in candidates:
        if _names_look_related(raw_description, cand["name"] or "") or _names_look_related(raw_description, cand["raw_description"] or ""):
            return int(cand["id"])

    # Fallback: exact same date + exact same penny amount (common when manually entered under a custom name)
    for cand in candidates:
        if cand["date"] == date_iso:
            return int(cand["id"])

    return None

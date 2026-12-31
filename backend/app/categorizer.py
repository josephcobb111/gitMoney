"""Strictly offline hybrid transaction categorization engine.

Layers:
1. User-defined & auto-learned merchant rules (exact, startswith, contains, regex)
2. Normalized merchant historical consensus from SQLite ledger
3. Local scikit-learn TF-IDF (word + character n-grams) + ComplementNB classifier
"""

from __future__ import annotations

import json
import re
import sqlite3
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Optional

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.naive_bayes import ComplementNB
from sklearn.pipeline import FeatureUnion, Pipeline

from app.database import utc_now_iso

# Multi-purpose retailers & P2P platforms where purchases span many categories.
# We still propose categories for them, but we avoid creating rigid auto-learned rules
# so the user gets a quick reminder to review/annotate them.
AMBIGUOUS_MERCHANTS = {
    "amazon",
    "amzn",
    "amzn mktp",
    "amazon.com",
    "instacart",
    "target",
    "walmart",
    "costco",
    "zelle",
    "venmo",
    "cash app",
    "cashapp",
    "paypal",
    "apple.com",
    "apple",
    "check",
    "atm",
}

NOISE_TOKENS_RE = re.compile(
    r"\b(?:pos|debit|credit|purchase|card|ach|withdrawal|deposit|payment|from|to|sq|tst|sp|pp|www|"
    r"inc|llc|corp|co|store|mktp|us|usa|online|autopay|recurring|bill|external|electronic)\b",
    re.IGNORECASE,
)

BANK_PREFIX_PATTERNS: list[re.Pattern[str]] = [
    re.compile(
        r"^(?:External|Electronic|ACH|Online|Recurring|Automated|Mobile|Debit\s+Card|Check\s+Card|POS)?\s*"
        r"(?:Withdrawal|Debit|Deposit|Credit|Payment|Purchase)\s+(?:from|to|at)\s+",
        re.IGNORECASE,
    ),
    re.compile(
        r"^(?:POS\s+Debit|POS\s+Purchase|Debit\s+Card\s+Purchase|Check\s+Card\s+Purchase|Card\s+Purchase|"
        r"ACH\s+(?:Debit|Credit|Withdrawal|Deposit)|Recurring\s+Payment|Online\s+Payment|Electronic\s+Payment|"
        r"External\s+(?:Withdrawal|Deposit)|Withdrawal|Deposit|Purchase|Debit)\s*[-:]\s*",
        re.IGNORECASE,
    ),
    re.compile(r"^(?:Visa|Mastercard|Debit)\s+(?:Check\s+)?Card\s+\d+\s*[-:]\s*", re.IGNORECASE),
    re.compile(r"^(?:SQ\s*\*|TST\*\s*|SP\s+|PP\*|PAYPAL\s*\*)", re.IGNORECASE),
]

ZELLE_PREFIX_RE = re.compile(
    r"^zelle\s+(?:(?:instant\s+)?(?:payment|money|transfer)\s+)?(?:sent\s+|received\s+)?(?:to|from)\s+",
    re.IGNORECASE,
)


@dataclass
class Prediction:
    category: str
    confidence: float
    confidence_level: str
    reason: str
    suggested_name: str
    is_hsa_eligible: bool = False


DEFAULT_DEFER_TO_OTHER = ["amazon", "amzn", "instacart", "venmo"]

HSA_KEYWORD_RE = re.compile(
    r"\b(?:pharmacy|cvs|walgreens|rite\s*aid|dental|dentist|orthodont\w*|optometr\w*|optician|"
    r"eyecare|eye\s*care|lenscrafters|warby\s*parker|urgent\s*care|hospital|clinic|medical|"
    r"physical\s*therapy|chiropract\w*|pediatr\w*|dermatol\w*|labcorp|quest\s*diag\w*|"
    r"radiolog\w*|anesthes\w*|prescription|mychart|copay|co-pay|fsa|hsa|doctor|dds|dmd)\b",
    re.IGNORECASE,
)

HSA_EXCLUSION_RE = re.compile(
    r"\b(?:insurance|premium|anthem|blue\s*cross|bcbs|unitedhealth|aetna|cigna|humana|"
    r"delta\s*dental|gym|fitness|peloton|ymca|orangetheory|crossfit|spa|salon)\b",
    re.IGNORECASE,
)

HSA_ELIGIBLE_CATEGORIES = {"health", "medical", "healthcare", "dental", "vision"}


def get_defer_to_other_merchants(conn: sqlite3.Connection) -> list[str]:
    """Return lowercase merchant substrings that default to 'Other' on first pass."""
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'defer_to_other_merchants'").fetchone()
    if not row or not row["value"]:
        return list(DEFAULT_DEFER_TO_OTHER)
    try:
        parsed = json.loads(row["value"])
        if isinstance(parsed, list):
            return [str(x).strip().lower() for x in parsed if str(x).strip()]
    except (ValueError, TypeError):
        pass
    return list(DEFAULT_DEFER_TO_OTHER)


def get_account_default_categories(conn: sqlite3.Connection) -> dict[str, str]:
    """Return mapping of lowercase account substrings to their default category."""
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'account_default_categories'").fetchone()
    if not row or not row["value"]:
        return {}
    try:
        parsed = json.loads(row["value"])
        if isinstance(parsed, dict):
            return {str(k).strip().lower(): str(v).strip() for k, v in parsed.items() if str(k).strip() and str(v).strip()}
    except (ValueError, TypeError):
        pass
    return {}


def _match_account_default(account: str, account_number: str, defaults: dict[str, str]) -> Optional[tuple[str, str]]:
    haystack = f"{account or ''} {account_number or ''}".strip().lower()
    if not haystack or not defaults:
        return None
    # Prefer more specific (longer) keys first
    for key, cat in sorted(defaults.items(), key=lambda kv: len(kv[0]), reverse=True):
        if key in haystack:
            return key, cat
    return None


def _matches_deferred_merchant(raw_description: str, clean_name: str, deferred: list[str]) -> bool:
    haystacks = [raw_description.lower(), normalize_merchant(raw_description), clean_name.lower()]
    for token in deferred:
        if token and any(token in h for h in haystacks):
            return True
    return False


def _strip_bank_prefixes(text: str) -> str:
    s = text.strip()
    for _ in range(3):
        prev = s
        for rx in BANK_PREFIX_PATTERNS:
            s = rx.sub("", s).strip()
        if s == prev:
            break
    return s


def normalize_merchant(text: str) -> str:
    """Normalize a raw bank description or transaction name for matching."""
    if not text:
        return ""
    s = _strip_bank_prefixes(text).lower().strip()
    # Strip trailing store numbers, order IDs, asterisk codes (e.g. AMZN MKTP US*2R4X9)
    s = re.sub(r"\*[a-z0-9]+", " ", s)
    s = re.sub(r"#\s*\d+", " ", s)
    s = re.sub(r"\b\d{2,}\b", " ", s)
    s = re.sub(r"[^a-z\s&'-]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def extract_rule_pattern(raw_description: str, clean_name: str) -> Optional[str]:
    """Derive a sensible substring rule pattern from a merchant description."""
    norm_raw = normalize_merchant(raw_description)
    # Remove very generic banking prefixes
    cleaned = NOISE_TOKENS_RE.sub(" ", norm_raw)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    candidate = cleaned if len(cleaned) >= 4 else normalize_merchant(clean_name)
    if len(candidate) < 4:
        return None
    # Keep first 3 significant tokens so location suffixes don't overfit
    tokens = candidate.split()[:3]
    pattern = " ".join(tokens).strip()
    if len(pattern) < 4:
        return None
    if any(pattern == amb or pattern.startswith(amb + " ") for amb in AMBIGUOUS_MERCHANTS):
        return None
    return pattern


def clean_display_name(raw_description: str) -> str:
    """Produce a simpler, readable Transaction Name from a raw bank string."""
    if not raw_description:
        return "Unnamed Transaction"
    s = _strip_bank_prefixes(raw_description)

    if ZELLE_PREFIX_RE.match(s):
        s = "Zelle - " + ZELLE_PREFIX_RE.sub("", s).strip()

    # Strip order IDs, store numbers, and trailing US/USA boilerplate
    s = re.sub(r"\*[A-Z0-9]{2,}", "", s, flags=re.IGNORECASE)
    s = re.sub(r"#\s*\d+[A-Z0-9-]*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\b(?:AMZN\s+MKTP(?:\s+US)?|AMAZON\s+MKTPL(?:ACE)?|AMAZON\.COM)\b", "Amazon", s, flags=re.IGNORECASE)
    s = re.sub(r"\s{2,}", " ", s).strip(" -*#")

    if not s:
        s = raw_description.strip()

    # Title-case ALL-CAPS bank descriptions while preserving short acronyms (e.g., BP, CVS, QGC)
    if s.isupper() and len(s) > 3:
        words = s.split()
        formatted: list[str] = []
        for w in words:
            if len(w) <= 3 and w.isalpha() and w not in {"THE", "AND", "FOR", "GAS", "BAR", "PUB", "GYM", "PET", "CAR"}:
                formatted.append(w)
            else:
                formatted.append(w.title())
        s = " ".join(formatted)

    return s[:120]


def confidence_tier(score: float) -> str:
    if score >= 0.80:
        return "high"
    if score >= 0.55:
        return "medium"
    return "low"


class OfflineCategorizer:
    """In-memory cached offline categorizer backed by SQLite history and rules."""

    def __init__(self) -> None:
        self._cache_signature: Optional[tuple[str, int, int]] = None
        self._pipeline: Optional[Pipeline] = None
        self._history_map: dict[str, Counter[str]] = {}
        self._name_pref_map: dict[str, Counter[str]] = {}
        self._hsa_merchants: set[str] = set()
        self._fallback_category: str = "Miscellaneous"

    def invalidate(self) -> None:
        self._cache_signature = None

    def _get_signature(self, conn: sqlite3.Connection) -> tuple[str, int, int]:
        db_file = conn.execute("PRAGMA database_list").fetchone()["file"]
        row = conn.execute("SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS max_id FROM transactions").fetchone()
        return (str(db_file), int(row["cnt"]), int(row["max_id"]))

    def _ensure_trained(self, conn: sqlite3.Connection) -> None:
        sig = self._get_signature(conn)
        if sig == self._cache_signature:
            return

        rows = conn.execute("""
            SELECT name, raw_description, category, is_hsa_eligible
            FROM transactions
            WHERE category IS NOT NULL AND TRIM(category) != ''
            ORDER BY date ASC
            """).fetchall()

        history_map: dict[str, Counter[str]] = defaultdict(Counter)
        name_pref_map: dict[str, Counter[str]] = defaultdict(Counter)
        hsa_merchants: set[str] = set()
        cat_counts: Counter[str] = Counter()
        texts: list[str] = []
        labels: list[str] = []

        for r in rows:
            cat = r["category"].strip()
            name = (r["name"] or "").strip()
            raw = (r["raw_description"] or "").strip()
            is_hsa = bool(r["is_hsa_eligible"])
            cat_counts[cat] += 1

            for src in (name, raw):
                if not src:
                    continue
                norm = normalize_merchant(src)
                if len(norm) >= 3:
                    history_map[norm][cat] += 1
                    if name:
                        name_pref_map[norm][name] += 1
                    if is_hsa:
                        hsa_merchants.add(norm)

            combined = f"{name} {raw}".strip()
            if combined:
                texts.append(combined)
                labels.append(cat)

        self._history_map = dict(history_map)
        self._name_pref_map = dict(name_pref_map)
        self._hsa_merchants = hsa_merchants
        if cat_counts:
            self._fallback_category = cat_counts.most_common(1)[0][0]
        else:
            first_cat = conn.execute("SELECT name FROM categories ORDER BY id ASC LIMIT 1").fetchone()
            self._fallback_category = first_cat["name"] if first_cat else "Other"

        # Train local TF-IDF + ComplementNB when there are at least 2 distinct categories and >= 6 rows
        distinct_labels = set(labels)
        if len(texts) >= 6 and len(distinct_labels) >= 2:
            features = FeatureUnion(
                [
                    ("word", TfidfVectorizer(analyzer="word", ngram_range=(1, 2), sublinear_tf=True, min_df=1)),
                    (
                        "char",
                        TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True, min_df=2 if len(texts) > 25 else 1),
                    ),
                ]
            )
            pipe = Pipeline(
                [
                    ("tfidf", features),
                    ("clf", ComplementNB(alpha=0.5)),
                ]
            )
            pipe.fit(texts, labels)
            self._pipeline = pipe
        else:
            self._pipeline = None

        self._cache_signature = sig

    def _match_rule(
        self,
        conn: sqlite3.Connection,
        raw_description: str,
        clean_name: str,
        auto_learned_only: Optional[bool] = None,
    ) -> Optional[sqlite3.Row]:
        filter_sql = ""
        if auto_learned_only is False:
            filter_sql = "WHERE is_auto_learned = 0"
        elif auto_learned_only is True:
            filter_sql = "WHERE is_auto_learned = 1"

        rules = conn.execute(f"""
            SELECT * FROM categorization_rules
            {filter_sql}
            ORDER BY priority ASC, is_auto_learned ASC, hit_count DESC, id ASC
            """).fetchall()

        haystacks = [
            raw_description.lower().strip(),
            normalize_merchant(raw_description),
            clean_name.lower().strip(),
            normalize_merchant(clean_name),
        ]

        for rule in rules:
            pat = rule["pattern"].strip()
            if not pat:
                continue
            pat_low = pat.lower()
            mtype = rule["match_type"]

            matched = False
            if mtype == "exact":
                matched = any(h == pat_low for h in haystacks if h)
            elif mtype == "startswith":
                matched = any(h.startswith(pat_low) for h in haystacks if h)
            elif mtype == "regex":
                try:
                    rx = re.compile(pat, re.IGNORECASE)
                    matched = any(bool(rx.search(h)) for h in (raw_description, clean_name) if h)
                except re.error:
                    matched = False
            else:  # contains
                matched = any(pat_low in h for h in haystacks if h)

            if matched:
                return rule
        return None

    def predict_hsa_eligible(
        self,
        raw_description: str,
        clean_name: str,
        predicted_category: str,
        is_likely_transfer: bool = False,
    ) -> bool:
        """Predict whether a transaction is likely HSA-eligible based on history, category, and medical keywords."""
        if is_likely_transfer:
            return False

        combined = f"{raw_description} {clean_name}"
        if HSA_EXCLUSION_RE.search(combined):
            return False

        norm = normalize_merchant(raw_description)
        if norm and norm in self._hsa_merchants:
            return True

        if predicted_category.strip().lower() in HSA_ELIGIBLE_CATEGORIES:
            return True

        if HSA_KEYWORD_RE.search(combined):
            return True

        return False

    def predict(
        self,
        conn: sqlite3.Connection,
        raw_description: str,
        amount: float = 0.0,
        is_likely_transfer: bool = False,
        account: str = "",
        account_number: str = "",
    ) -> Prediction:
        pred = self._predict_category(conn, raw_description, amount, account=account, account_number=account_number)
        pred.is_hsa_eligible = self.predict_hsa_eligible(
            raw_description,
            pred.suggested_name,
            pred.category,
            is_likely_transfer=is_likely_transfer,
        )
        return pred

    def _predict_category(
        self,
        conn: sqlite3.Connection,
        raw_description: str,
        amount: float = 0.0,
        account: str = "",
        account_number: str = "",
    ) -> Prediction:
        self._ensure_trained(conn)
        default_name = clean_display_name(raw_description)
        norm = normalize_merchant(raw_description)

        # 1. Explicit user-created rules take highest priority
        manual_rule = self._match_rule(conn, raw_description, default_name, auto_learned_only=False)
        if manual_rule is not None:
            suggested_name = manual_rule["rename_to"].strip() or default_name
            return Prediction(
                category=manual_rule["category"],
                confidence=0.97,
                confidence_level="high",
                reason=f"Rule: {manual_rule['pattern']}",
                suggested_name=suggested_name,
            )

        # 2. Account-level default category (matches bank/account name or account number)
        acct_defaults = get_account_default_categories(conn)
        acct_match = _match_account_default(account, account_number, acct_defaults)
        if acct_match is not None:
            _, default_cat = acct_match
            acct_label = f"{account.strip()} · {account_number.strip()}" if account_number.strip() else account.strip()
            return Prediction(
                category=default_cat,
                confidence=0.93,
                confidence_level="high",
                reason=f"Account default ({acct_label})",
                suggested_name=default_name,
            )

        # 3. Merchants configured to default to 'Other' on first pass (e.g., Amazon, Instacart, Venmo)
        deferred = get_defer_to_other_merchants(conn)
        if _matches_deferred_merchant(raw_description, default_name, deferred):
            return Prediction(
                category="Other",
                confidence=0.85,
                confidence_level="high",
                reason="Defaults to Other — revise later in Resolve Other",
                suggested_name=default_name,
            )

        # 3. Auto-learned rules
        auto_rule = self._match_rule(conn, raw_description, default_name, auto_learned_only=True)
        if auto_rule is not None:
            suggested_name = auto_rule["rename_to"].strip() or default_name
            return Prediction(
                category=auto_rule["category"],
                confidence=0.90,
                confidence_level="high",
                reason=f"Learned rule: {auto_rule['pattern']}",
                suggested_name=suggested_name,
            )

        # 2. Ambiguous multi-category merchants (Amazon, Zelle, Venmo, etc.)
        # Still provide a helpful suggestion, but cap confidence so user reviews/annotates it
        is_ambiguous = any(norm == amb or norm.startswith(amb + " ") for amb in AMBIGUOUS_MERCHANTS)

        # 3. Exact normalized historical lookup
        if norm and norm in self._history_map:
            counts = self._history_map[norm]
            total = sum(counts.values())
            top_cat, top_cnt = counts.most_common(1)[0]
            ratio = top_cnt / total
            preferred_name = self._name_pref_map.get(norm, Counter()).most_common(1)
            suggested_name = preferred_name[0][0] if preferred_name and not is_ambiguous else default_name

            if total >= 2 and ratio >= 0.70:
                score = min(0.95, 0.78 + 0.17 * ratio * min(1.0, total / 5.0))
                if is_ambiguous:
                    score = min(score, 0.58)
                return Prediction(
                    category=top_cat,
                    confidence=round(score, 3),
                    confidence_level=confidence_tier(score),
                    reason=f"Matched {total} past transactions ({int(ratio * 100)}% {top_cat})",
                    suggested_name=suggested_name,
                )
            elif total >= 1:
                score = 0.65 * ratio if not is_ambiguous else min(0.50, 0.65 * ratio)
                return Prediction(
                    category=top_cat,
                    confidence=round(score, 3),
                    confidence_level=confidence_tier(score),
                    reason=f"Seen {total}x before ({int(ratio * 100)}% {top_cat})",
                    suggested_name=suggested_name,
                )

        # 4. Partial token overlap against historical keys (fast substring boost)
        if norm and len(norm) >= 5:
            best_counts: Counter[str] = Counter()
            matched_keys = 0
            for hist_key, counts in self._history_map.items():
                if len(hist_key) >= 4 and (hist_key in norm or norm in hist_key):
                    best_counts.update(counts)
                    matched_keys += 1
            if best_counts:
                total = sum(best_counts.values())
                top_cat, top_cnt = best_counts.most_common(1)[0]
                ratio = top_cnt / total
                if total >= 2 and ratio >= 0.75:
                    score = min(0.88, 0.68 + 0.20 * ratio)
                    if is_ambiguous:
                        score = min(score, 0.52)
                    return Prediction(
                        category=top_cat,
                        confidence=round(score, 3),
                        confidence_level=confidence_tier(score),
                        reason=f"Similar to {total} past transactions ({int(ratio * 100)}% {top_cat})",
                        suggested_name=default_name,
                    )

        # 5. Local TF-IDF + ComplementNB ML classifier
        if self._pipeline is not None:
            text_input = f"{raw_description} {norm}".strip()
            probs = self._pipeline.predict_proba([text_input])[0]
            classes = self._pipeline.classes_
            best_idx = int(probs.argmax())
            top_cat = str(classes[best_idx])
            raw_prob = float(probs[best_idx])
            # Margin between #1 and #2 helps calibrate confidence
            sorted_probs = sorted(probs, reverse=True)
            margin = float(sorted_probs[0] - sorted_probs[1]) if len(sorted_probs) > 1 else raw_prob
            score = min(0.89, max(0.25, 0.45 * raw_prob + 0.55 * min(1.0, raw_prob + margin * 0.5)))
            if is_ambiguous:
                score = min(score, 0.48)
            return Prediction(
                category=top_cat,
                confidence=round(score, 3),
                confidence_level=confidence_tier(score),
                reason=f"Local model suggestion ({int(score * 100)}%)",
                suggested_name=default_name,
            )

        return Prediction(
            category=self._fallback_category,
            confidence=0.25,
            confidence_level="low",
            reason="Default fallback (add history or rules to improve)",
            suggested_name=default_name,
        )

    def learn_from_approval(
        self,
        conn: sqlite3.Connection,
        raw_description: str,
        clean_name: str,
        category: str,
    ) -> None:
        """Create or reinforce an auto-learned merchant rule after user approval."""
        deferred = get_defer_to_other_merchants(conn)
        if category == "Other" or _matches_deferred_merchant(raw_description, clean_name, deferred):
            self.invalidate()
            return

        pattern = extract_rule_pattern(raw_description, clean_name)
        if not pattern:
            self.invalidate()
            return

        existing = conn.execute(
            """
            SELECT id, category, is_auto_learned, hit_count
            FROM categorization_rules
            WHERE LOWER(pattern) = LOWER(?) AND match_type = 'contains'
            LIMIT 1
            """,
            (pattern,),
        ).fetchone()

        if existing is None:
            rename_to = clean_name.strip() if clean_name.strip().lower() != raw_description.strip().lower() else ""
            conn.execute(
                """
                INSERT INTO categorization_rules
                    (pattern, match_type, category, rename_to, priority, hit_count, is_auto_learned, created_at)
                VALUES (?, 'contains', ?, ?, 150, 1, 1, ?)
                """,
                (pattern, category, rename_to, utc_now_iso()),
            )
        elif existing["is_auto_learned"]:
            # Update auto-learned rule to reflect user's latest choice
            new_hits = existing["hit_count"] + 1 if existing["category"] == category else 1
            conn.execute(
                """
                UPDATE categorization_rules
                SET category = ?, hit_count = ?
                WHERE id = ?
                """,
                (category, new_hits, existing["id"]),
            )
        else:
            # Explicit rule — just increment hit count if matching
            if existing["category"] == category:
                conn.execute(
                    "UPDATE categorization_rules SET hit_count = hit_count + 1 WHERE id = ?",
                    (existing["id"],),
                )

        self.invalidate()


categorizer = OfflineCategorizer()

"""Pydantic schemas for gitMoney API."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


class CategoryOut(BaseModel):
    id: int
    name: str
    is_living_expense: bool
    monthly_budget: float
    color: str
    recent_count: int = 0
    total_count: int = 0
    is_top: bool = False


class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    is_living_expense: bool = True
    monthly_budget: float = 0.0
    color: Optional[str] = None


class CategoryUpdate(BaseModel):
    is_living_expense: Optional[bool] = None
    monthly_budget: Optional[float] = None
    color: Optional[str] = None


class TransactionOut(BaseModel):
    id: int
    timestamp: str
    name: str
    raw_description: Optional[str] = None
    date: str
    category: str
    amount: float
    account: str
    account_number: str = ""
    source: str
    notes: str = ""
    is_hsa_eligible: bool = False
    exported_at: Optional[str] = None


class TransactionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    category: str = Field(min_length=1, max_length=100)
    amount: float
    account: str = "Manual"
    account_number: str = ""
    notes: str = ""
    is_hsa_eligible: bool = False


class TransactionUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    category: Optional[str] = Field(default=None, min_length=1, max_length=100)
    amount: Optional[float] = None
    account: Optional[str] = None
    account_number: Optional[str] = None
    notes: Optional[str] = None
    is_hsa_eligible: Optional[bool] = None


class SplitPart(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    category: str = Field(min_length=1, max_length=100)
    amount: float
    is_hsa_eligible: bool = False


class SplitRequest(BaseModel):
    parts: list[SplitPart] = Field(min_length=2)


class ColumnMapping(BaseModel):
    date_col: str
    description_col: str
    amount_col: Optional[str] = None
    debit_col: Optional[str] = None
    credit_col: Optional[str] = None
    type_col: Optional[str] = None
    account_number_col: Optional[str] = None
    invert_sign: bool = False


class CsvPreviewOut(BaseModel):
    headers: list[str]
    detected_institution: str
    suggested_mapping: ColumnMapping
    sample_rows: list[dict[str, str]]
    total_rows: int


class PendingTransactionOut(BaseModel):
    id: int
    batch_id: int
    raw_description: str
    proposed_name: str
    date: str
    amount: float
    account: str
    account_number: str = ""
    proposed_category: str
    confidence: float
    confidence_level: Literal["high", "medium", "low"]
    reason: str
    is_duplicate: bool
    duplicate_of_id: Optional[int] = None
    duplicate_of_name: Optional[str] = None
    duplicate_of_date: Optional[str] = None
    duplicate_of_category: Optional[str] = None
    is_likely_transfer: bool
    transfer_reason: str
    is_hsa_eligible: bool = False
    status: Literal["pending", "approved", "skipped"]


class PendingUpdate(BaseModel):
    proposed_name: Optional[str] = None
    proposed_category: Optional[str] = None
    date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    amount: Optional[float] = None
    is_hsa_eligible: Optional[bool] = None


class PendingApproveRequest(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    amount: Optional[float] = None
    learn_rule: bool = True
    notes: str = ""
    is_hsa_eligible: Optional[bool] = None


class BulkApproveRequest(BaseModel):
    pending_ids: Optional[list[int]] = None
    min_confidence: float = 0.80
    exclude_flagged: bool = True
    learn_rules: bool = True


class ImportBatchOut(BaseModel):
    id: int
    filename: str
    institution: str
    account_label: str
    row_count: int
    pending_count: int
    approved_count: int
    skipped_count: int
    created_at: str


class RuleOut(BaseModel):
    id: int
    pattern: str
    match_type: Literal["contains", "exact", "startswith", "regex"]
    category: str
    rename_to: str = ""
    priority: int
    hit_count: int
    is_auto_learned: bool


class RuleCreate(BaseModel):
    pattern: str = Field(min_length=1, max_length=200)
    match_type: Literal["contains", "exact", "startswith", "regex"] = "contains"
    category: str = Field(min_length=1, max_length=100)
    rename_to: str = ""
    priority: int = 100


class RuleUpdate(BaseModel):
    pattern: Optional[str] = Field(default=None, min_length=1, max_length=200)
    match_type: Optional[Literal["contains", "exact", "startswith", "regex"]] = None
    category: Optional[str] = Field(default=None, min_length=1, max_length=100)
    rename_to: Optional[str] = None
    priority: Optional[int] = None


class FilterToggleOut(BaseModel):
    id: int
    label: str
    category_name: str
    default_included: bool
    sort_order: int


class FilterToggleCreate(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    category_name: str = Field(min_length=1, max_length=100)
    default_included: bool = True


class FilterToggleUpdate(BaseModel):
    label: Optional[str] = Field(default=None, min_length=1, max_length=80)
    default_included: Optional[bool] = None


class AppSettingsOut(BaseModel):
    recent_window_months: int
    top_categories_limit: int
    monthly_income: float
    last_sheets_export_at: str
    unexported_count: int
    total_transactions: int
    defer_to_other_merchants: list[str] = Field(default_factory=list)
    account_default_categories: dict[str, str] = Field(default_factory=dict)


class AppSettingsUpdate(BaseModel):
    recent_window_months: Optional[int] = Field(default=None, ge=1, le=120)
    top_categories_limit: Optional[int] = Field(default=None, ge=3, le=50)
    monthly_income: Optional[float] = Field(default=None, ge=0)
    defer_to_other_merchants: Optional[list[str]] = None
    account_default_categories: Optional[dict[str, str]] = None

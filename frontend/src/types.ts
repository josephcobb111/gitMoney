export interface Category {
  id: number
  name: string
  is_living_expense: boolean
  monthly_budget: number
  color: string
  recent_count: number
  total_count: number
  is_top: boolean
}

export interface Transaction {
  id: number
  timestamp: string
  name: string
  raw_description: string | null
  date: string
  category: string
  amount: number
  account: string
  account_number: string
  source: string
  notes: string
  is_hsa_eligible: boolean
  exported_at: string | null
}

export interface TransactionsResponse {
  items: Transaction[]
  total_count: number
  total_amount: number
  accounts: string[]
}

export interface DuplicateGroup {
  group_id: string
  confidence: 'high' | 'medium'
  reason: string
  amount: number
  latest_date: string
  date_span: string
  transactions: Transaction[]
}

export interface DuplicateScanResponse {
  total_scanned: number
  total_groups: number
  high_confidence_groups: number
  groups: DuplicateGroup[]
}

export interface ColumnMapping {
  date_col: string
  description_col: string
  amount_col: string | null
  debit_col: string | null
  credit_col: string | null
  type_col: string | null
  account_number_col?: string | null
  invert_sign: boolean
}

export interface CsvPreview {
  headers: string[]
  detected_institution: string
  suggested_mapping: ColumnMapping
  sample_rows: Record<string, string>[]
  total_rows: number
}

export interface PendingTransaction {
  id: number
  batch_id: number
  raw_description: string
  proposed_name: string
  date: string
  amount: number
  account: string
  account_number: string
  proposed_category: string
  confidence: number
  confidence_level: 'high' | 'medium' | 'low'
  reason: string
  is_duplicate: boolean
  duplicate_of_id: number | null
  duplicate_of_name?: string | null
  duplicate_of_date?: string | null
  duplicate_of_category?: string | null
  is_likely_transfer: boolean
  transfer_reason: string
  is_hsa_eligible: boolean
  status: 'pending' | 'approved' | 'skipped'
}

export interface PendingResponse {
  items: PendingTransaction[]
  counts: {
    pending: number
    high_ready: number
    flagged: number
    approved: number
    skipped: number
  }
}

export interface ImportBatch {
  id: number
  filename: string
  institution: string
  account_label: string
  row_count: number
  pending_count: number
  approved_count: number
  skipped_count: number
  created_at: string
}

export interface Rule {
  id: number
  pattern: string
  match_type: 'contains' | 'exact' | 'startswith' | 'regex'
  category: string
  rename_to: string
  priority: number
  hit_count: number
  is_auto_learned: boolean
}

export interface FilterToggle {
  id: number
  label: string
  category_name: string
  default_included: boolean
  sort_order: number
}

export interface AppSettings {
  recent_window_months: number
  top_categories_limit: number
  monthly_income: number
  last_sheets_export_at: string
  unexported_count: number
  total_transactions: number
  defer_to_other_merchants: string[]
  account_default_categories: Record<string, string>
}

export interface DateBounds {
  min_date: string | null
  max_date: string | null
  total_transactions: number
  pending_count: number
  other_count: number
  other_recent_count: number
  hsa_count: number
  hsa_total: number
  latest_year: number
  latest_month: number
}

export interface CashflowCategory {
  category: string
  amount: number
  tx_count: number
  is_living_expense: boolean
  color: string
  percent_of_spend: number
}

export interface CashflowResponse {
  start_date: string
  end_date: string
  span_days: number
  total_spend: number
  living_expenses_actual: number
  living_expenses_annualized: number
  monthly_average: number
  transaction_count: number
  categories: CashflowCategory[]
}

export interface MonthlyCategory {
  category: string
  budget: number
  actual: number
  remaining: number
  percent_used: number | null
  tx_count: number
  is_living_expense: boolean
  color: string
}

export interface MonthlyTrendPoint {
  month: string
  label: string
  total_spend: number
  living_expenses: number
}

export interface MonthlySpendingResponse {
  year: number
  month: number
  start_date: string
  end_date: string
  monthly_income: number
  total_budget: number
  total_actual: number
  living_actual: number
  variance: number
  categories: MonthlyCategory[]
  trend: MonthlyTrendPoint[]
}

export type PageKey = 'monthly' | 'cashflow' | 'review' | 'ledger' | 'rules' | 'settings'

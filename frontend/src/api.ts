import type {
  AppSettings,
  CashflowResponse,
  Category,
  ColumnMapping,
  CsvPreview,
  DateBounds,
  DuplicateScanResponse,
  FilterToggle,
  ImportBatch,
  MonthlySpendingResponse,
  PendingResponse,
  PendingTransaction,
  Rule,
  Transaction,
  TransactionsResponse,
} from './types'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.detail) {
        msg = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v))
    }
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

export const api = {
  // Analytics
  getDateBounds: () => request<DateBounds>('/api/analytics/date-bounds'),

  getCashflow: (startDate: string, endDate: string, excluded: string[]) =>
    request<CashflowResponse>(
      `/api/analytics/cashflow${qs({
        start_date: startDate,
        end_date: endDate,
        excluded_categories: excluded.join(','),
      })}`,
    ),

  getMonthlySpending: (year: number, month: number, excluded: string[], trendMonths = 12) =>
    request<MonthlySpendingResponse>(
      `/api/analytics/monthly${qs({
        year,
        month,
        excluded_categories: excluded.join(','),
        trend_months: trendMonths,
      })}`,
    ),

  // Categories
  getCategories: () => request<Category[]>('/api/categories'),

  createCategory: (payload: { name: string; is_living_expense: boolean; monthly_budget: number }) =>
    request<Category>('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateCategory: (id: number, payload: Partial<Pick<Category, 'is_living_expense' | 'monthly_budget' | 'color'>>) =>
    request<Category>(`/api/categories/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Transactions
  getTransactions: (params: {
    search?: string
    category?: string
    account?: string
    start_date?: string
    end_date?: string
    excluded_categories?: string[]
    unexported_only?: boolean
    hsa_only?: boolean
    sort_by?: string
    sort_dir?: string
    limit?: number
    offset?: number
  }) =>
    request<TransactionsResponse>(
      `/api/transactions${qs({
        ...params,
        excluded_categories: params.excluded_categories?.join(','),
      })}`,
    ),

  createTransaction: (payload: {
    name: string
    date: string
    category: string
    amount: number
    account: string
    notes?: string
    is_hsa_eligible?: boolean
  }) =>
    request<Transaction>('/api/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateTransaction: (
    id: number,
    payload: Partial<Pick<Transaction, 'name' | 'date' | 'category' | 'amount' | 'account' | 'notes' | 'is_hsa_eligible'>>,
  ) =>
    request<Transaction>(`/api/transactions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteTransaction: (id: number) =>
    request<{ deleted: number }>(`/api/transactions/${id}`, { method: 'DELETE' }),

  splitTransaction: (id: number, parts: { name: string; category: string; amount: number; is_hsa_eligible?: boolean }[]) =>
    request<Transaction[]>(`/api/transactions/${id}/split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parts }),
    }),

  scanDuplicates: (params?: { max_days?: number; start_date?: string; end_date?: string }) =>
    request<DuplicateScanResponse>(`/api/transactions/duplicates${qs(params || {})}`),

  // Imports & Review Queue
  previewCsv: async (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<CsvPreview>('/api/imports/preview', { method: 'POST', body: fd })
  },

  uploadCsv: async (file: File, accountLabel: string, mapping?: ColumnMapping) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('account_label', accountLabel)
    if (mapping) {
      fd.append('mapping_json', JSON.stringify(mapping))
    }
    return request<{
      batch_id: number
      filename: string
      institution: string
      account_label: string
      total_imported: number
      duplicate_flagged: number
      transfer_flagged: number
      high_confidence_ready: number
      items: PendingTransaction[]
    }>('/api/imports/upload', { method: 'POST', body: fd })
  },

  getBatches: () => request<ImportBatch[]>('/api/imports/batches'),

  deleteBatch: (batchId: number) =>
    request<{ deleted_batch_id: number }>(`/api/imports/batches/${batchId}`, { method: 'DELETE' }),

  cancelBatch: (batchId: number) =>
    request<{ cancelled_batch_id: number; removed_count: number; batch_deleted: boolean }>(
      `/api/imports/batches/${batchId}/cancel`,
      { method: 'POST' },
    ),

  cancelAllBatches: () =>
    request<{ removed_count: number; deleted_batches: number }>('/api/imports/batches/cancel-all', { method: 'POST' }),

  getPending: (params?: {
    batch_id?: number
    status?: string
    confidence_level?: string
    flagged_only?: boolean
  }) => request<PendingResponse>(`/api/imports/pending${qs(params || {})}`),

  updatePending: (
    id: number,
    payload: Partial<Pick<PendingTransaction, 'proposed_name' | 'proposed_category' | 'date' | 'amount'>>,
  ) =>
    request<PendingTransaction>(`/api/imports/pending/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  approvePending: (
    id: number,
    payload: {
      name?: string
      category?: string
      date?: string
      amount?: number
      learn_rule?: boolean
      notes?: string
      is_hsa_eligible?: boolean
    },
  ) =>
    request<{ approved_pending_id: number; transaction_id: number }>(`/api/imports/pending/${id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  skipPending: (id: number) =>
    request<{ skipped_pending_id: number }>(`/api/imports/pending/${id}/skip`, { method: 'POST' }),

  restorePending: (id: number) =>
    request<{ restored_pending_id: number }>(`/api/imports/pending/${id}/restore`, { method: 'POST' }),

  splitPending: (id: number, parts: { name: string; category: string; amount: number; is_hsa_eligible?: boolean }[]) =>
    request<{ approved_pending_id: number; transaction_ids: number[] }>(`/api/imports/pending/${id}/split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parts }),
    }),

  bulkApprove: (payload: {
    pending_ids?: number[]
    min_confidence?: number
    exclude_flagged?: boolean
    learn_rules?: boolean
  }) =>
    request<{ approved_count: number }>('/api/imports/pending/bulk-approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  bulkSkip: (params?: { batch_id?: number; flagged_only?: boolean }) =>
    request<{ skipped_count: number }>(`/api/imports/pending/bulk-skip${qs(params || {})}`, { method: 'POST' }),

  rescorePending: () => request<{ rescored: number }>('/api/imports/pending/rescore', { method: 'POST' }),

  // Rules
  getRules: () => request<Rule[]>('/api/rules'),

  createRule: (payload: {
    pattern: string
    match_type: Rule['match_type']
    category: string
    rename_to: string
    priority: number
  }) =>
    request<Rule>('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateRule: (id: number, payload: Partial<Omit<Rule, 'id' | 'hit_count' | 'is_auto_learned'>>) =>
    request<Rule>(`/api/rules/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteRule: (id: number) => request<{ deleted: number }>(`/api/rules/${id}`, { method: 'DELETE' }),

  // Settings & Quick Exclusion Toggles
  getSettings: () => request<AppSettings>('/api/settings'),

  updateSettings: (
    payload: Partial<
      Pick<
        AppSettings,
        'recent_window_months' | 'top_categories_limit' | 'monthly_income' | 'defer_to_other_merchants' | 'account_default_categories'
      >
    >,
  ) =>
    request<AppSettings>('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getToggles: () => request<FilterToggle[]>('/api/settings/toggles'),

  createToggle: (payload: { label: string; category_name: string; default_included: boolean }) =>
    request<FilterToggle>('/api/settings/toggles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateToggle: (id: number, payload: Partial<Pick<FilterToggle, 'label' | 'default_included'>>) =>
    request<FilterToggle>(`/api/settings/toggles/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteToggle: (id: number) => request<{ deleted: number }>(`/api/settings/toggles/${id}`, { method: 'DELETE' }),

  // Export
  exportSheetsCsvUrl: (params: {
    mode: 'unexported' | 'all' | 'range'
    start_date?: string
    end_date?: string
    excluded_categories?: string[]
    mark_exported?: boolean
  }) =>
    `/api/export/sheets-csv${qs({
      mode: params.mode,
      start_date: params.start_date,
      end_date: params.end_date,
      excluded_categories: params.excluded_categories?.join(','),
      mark_exported: params.mark_exported ?? true,
    })}`,

  exportHsaCsvUrl: (params?: { start_date?: string; end_date?: string }) =>
    `/api/export/hsa-csv${qs({
      start_date: params?.start_date,
      end_date: params?.end_date,
    })}`,

  markAllExported: () => request<{ marked_count: number }>('/api/export/mark-all-exported', { method: 'POST' }),
}

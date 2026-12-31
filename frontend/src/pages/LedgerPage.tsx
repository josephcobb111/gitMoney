import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Pencil,
  Scissors,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { api } from '../api'
import { CategoryPicker } from '../components/CategoryPicker'
import { SplitModal } from '../components/SplitModal'
import type { Category, Transaction, TransactionsResponse } from '../types'
import { formatCurrency, formatShortDate } from '../utils'

export interface LedgerInitialFilter {
  category?: string
  startDate?: string
  endDate?: string
}

interface LedgerPageProps {
  categories: Category[]
  excludedCategories: string[]
  initialFilter: LedgerInitialFilter | null
  onClearInitialFilter: () => void
  refreshKey: number
  onDataChanged: () => void
}

const PAGE_SIZE = 75

export function LedgerPage({
  categories,
  excludedCategories,
  initialFilter,
  onClearInitialFilter,
  refreshKey,
  onDataChanged,
}: LedgerPageProps) {
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [category, setCategory] = useState('')
  const [account, setAccount] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [sortBy, setSortBy] = useState<'date' | 'amount' | 'name' | 'category'>('date')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(0)

  const [data, setData] = useState<TransactionsResponse | null>(null)
  const [loading, setLoading] = useState(true)

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState<{
    name: string
    date: string
    category: string
    amount: string
    account: string
  } | null>(null)
  const [splittingTx, setSplittingTx] = useState<Transaction | null>(null)

  useEffect(() => {
    if (initialFilter) {
      setCategory(initialFilter.category || '')
      setStartDate(initialFilter.startDate || '')
      setEndDate(initialFilter.endDate || '')
      setPage(0)
      onClearInitialFilter()
    }
  }, [initialFilter, onClearInitialFilter])

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search)
      setPage(0)
    }, 220)
    return () => clearTimeout(t)
  }, [search])

  const loadLedger = async () => {
    setLoading(true)
    try {
      const res = await api.getTransactions({
        search: debouncedSearch || undefined,
        category: category || undefined,
        account: account || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        excluded_categories: excludedCategories,
        sort_by: sortBy,
        sort_dir: sortDir,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      })
      setData(res)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadLedger()
  }, [debouncedSearch, category, account, startDate, endDate, excludedCategories.join(','), sortBy, sortDir, page, refreshKey])

  const toggleSort = (col: 'date' | 'amount' | 'name' | 'category') => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortBy(col)
      setSortDir(col === 'date' || col === 'amount' ? 'desc' : 'asc')
    }
    setPage(0)
  }

  const startEdit = (tx: Transaction) => {
    setEditingId(tx.id)
    setEditDraft({
      name: tx.name,
      date: tx.date,
      category: tx.category,
      amount: String(tx.amount),
      account: tx.account,
    })
  }

  const saveEdit = async () => {
    if (!editingId || !editDraft) return
    const amt = parseFloat(editDraft.amount)
    if (Number.isNaN(amt)) return
    await api.updateTransaction(editingId, {
      name: editDraft.name,
      date: editDraft.date,
      category: editDraft.category,
      amount: amt,
      account: editDraft.account,
    })
    setEditingId(null)
    setEditDraft(null)
    await loadLedger()
    onDataChanged()
  }

  const handleDelete = async (tx: Transaction) => {
    if (!confirm(`Delete "${tx.name}" (${formatCurrency(tx.amount)})?`)) return
    await api.deleteTransaction(tx.id)
    await loadLedger()
    onDataChanged()
  }

  const catColorMap = new Map(categories.map((c) => [c.name, c.color]))
  const totalPages = data ? Math.max(1, Math.ceil(data.total_count / PAGE_SIZE)) : 1
  const hasActiveFilters = Boolean(search || category || account || startDate || endDate)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Transactions</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {data
              ? `${data.total_count.toLocaleString()} matching transactions totaling ${formatCurrency(data.total_amount)}`
              : 'Loading ledger...'}
          </p>
        </div>

        <a
          href={api.exportSheetsCsvUrl({
            mode: startDate || endDate ? 'range' : 'all',
            start_date: startDate || undefined,
            end_date: endDate || undefined,
            excluded_categories: excludedCategories,
            mark_exported: false,
          })}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5 text-teal-700" />
          Export View (Sheets CSV)
        </a>
      </div>

      {/* Filters Bar */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs md:grid-cols-12">
        <div className="relative md:col-span-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search merchant, description, or notes..."
            className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          />
        </div>

        <div className="md:col-span-3">
          <CategoryPicker
            categories={categories}
            value={category}
            onChange={(c) => {
              setCategory(c)
              setPage(0)
            }}
            allowAllOption
          />
        </div>

        <div className="md:col-span-2">
          <select
            value={account}
            onChange={(e) => {
              setAccount(e.target.value)
              setPage(0)
            }}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-teal-600 focus:outline-none"
          >
            <option value="">All Accounts</option>
            {(data?.accounts || []).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 md:col-span-3">
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value)
              setPage(0)
            }}
            className="w-full rounded-lg border border-slate-200 px-2 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          />
          <span className="text-xs text-slate-400">–</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value)
              setPage(0)
            }}
            className="w-full rounded-lg border border-slate-200 px-2 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          />
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('')
                setCategory('')
                setAccount('')
                setStartDate('')
                setEndDate('')
                setPage(0)
              }}
              title="Clear filters"
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <SortableTh label="Date" active={sortBy === 'date'} dir={sortDir} onClick={() => toggleSort('date')} className="pl-6" />
                <SortableTh label="Transaction" active={sortBy === 'name'} dir={sortDir} onClick={() => toggleSort('name')} />
                <SortableTh label="Category" active={sortBy === 'category'} dir={sortDir} onClick={() => toggleSort('category')} />
                <th className="px-3 py-3">Account</th>
                <SortableTh
                  label="Amount"
                  active={sortBy === 'amount'}
                  dir={sortDir}
                  onClick={() => toggleSort('amount')}
                  align="right"
                />
                <th className="px-6 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data && data.items.length > 0 ? (
                data.items.map((tx) => {
                  const isEditing = editingId === tx.id && editDraft !== null
                  return (
                    <tr key={tx.id} className="group transition hover:bg-slate-50/70">
                      {isEditing ? (
                        <>
                          <td className="py-2.5 pl-6 pr-2">
                            <input
                              type="date"
                              value={editDraft.date}
                              onChange={(e) => setEditDraft({ ...editDraft, date: e.target.value })}
                              className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-2.5">
                            <input
                              type="text"
                              value={editDraft.name}
                              onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                              className="w-full rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium"
                            />
                          </td>
                          <td className="px-2 py-2.5">
                            <CategoryPicker
                              categories={categories}
                              value={editDraft.category}
                              onChange={(c) => setEditDraft({ ...editDraft, category: c })}
                              compact
                            />
                          </td>
                          <td className="px-2 py-2.5">
                            <input
                              type="text"
                              value={editDraft.account}
                              onChange={(e) => setEditDraft({ ...editDraft, account: e.target.value })}
                              className="w-28 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={editDraft.amount}
                              onChange={(e) => setEditDraft({ ...editDraft, amount: e.target.value })}
                              className="tabular-nums w-24 rounded-lg border border-slate-200 px-2 py-1 text-right text-xs"
                            />
                          </td>
                          <td className="py-2.5 pl-2 pr-6 text-right">
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                onClick={saveEdit}
                                className="rounded-lg bg-teal-700 p-1.5 text-white hover:bg-teal-800"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null)
                                  setEditDraft(null)
                                }}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="tabular-nums whitespace-nowrap py-3 pl-6 pr-3 text-xs text-slate-500">
                            {formatShortDate(tx.date)}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-900">{tx.name}</div>
                            {tx.raw_description && tx.raw_description.toLowerCase() !== tx.name.toLowerCase() && (
                              <div className="max-w-xs truncate font-mono text-[10px] text-slate-400">
                                {tx.raw_description}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100/90 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: catColorMap.get(tx.category) || '#64748B' }}
                              />
                              {tx.category}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-500">
                            <span>{tx.account}</span>
                            {!tx.exported_at && (
                              <span
                                title="Not yet exported to Google Sheets CSV"
                                className="ml-1.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                              >
                                New
                              </span>
                            )}
                          </td>
                          <td
                            className={`tabular-nums whitespace-nowrap px-3 py-3 text-right font-semibold ${
                              tx.amount < 0 ? 'text-emerald-600' : 'text-slate-900'
                            }`}
                          >
                            {formatCurrency(tx.amount)}
                          </td>
                          <td className="whitespace-nowrap py-3 pl-3 pr-6 text-right">
                            <div className="inline-flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={() => startEdit(tx)}
                                title="Edit"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setSplittingTx(tx)}
                                title="Split"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              >
                                <Scissors className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(tx)}
                                title="Delete"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-sm text-slate-400">
                    {loading ? 'Loading transactions...' : 'No transactions match your current filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.total_count > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-slate-100 px-6 py-3 text-xs text-slate-500">
            <span>
              Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, data.total_count)} of{' '}
              {data.total_count.toLocaleString()}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded-lg border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="tabular-nums">
                Page {page + 1} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-slate-200 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {splittingTx && (
        <SplitModal
          title="Split Transaction"
          originalName={splittingTx.name}
          originalCategory={splittingTx.category}
          originalAmount={splittingTx.amount}
          categories={categories}
          onClose={() => setSplittingTx(null)}
          onConfirm={async (parts) => {
            await api.splitTransaction(splittingTx.id, parts)
            await loadLedger()
            onDataChanged()
          }}
        />
      )}
    </div>
  )
}

function SortableTh({
  label,
  active,
  dir,
  onClick,
  align = 'left',
  className = '',
}: {
  label: string
  active: boolean
  dir: 'asc' | 'desc'
  onClick: () => void
  align?: 'left' | 'right'
  className?: string
}) {
  return (
    <th className={`px-3 py-3 ${align === 'right' ? 'text-right' : 'text-left'} ${className}`}>
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 uppercase transition hover:text-slate-800 ${
          active ? 'text-slate-900' : ''
        }`}
      >
        <span>{label}</span>
        {active && (dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </th>
  )
}

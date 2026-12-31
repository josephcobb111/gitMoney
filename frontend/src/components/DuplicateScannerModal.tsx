import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCheck, HeartPulse, RefreshCw, ScanSearch, Trash2, X } from 'lucide-react'
import { api } from '../api'
import type { DuplicateGroup, DuplicateScanResponse } from '../types'
import { formatCurrency, formatShortDate } from '../utils'

interface DuplicateScannerModalProps {
  onClose: () => void
  onDataChanged: () => void
}

type ConfidenceFilter = 'all' | 'high'
type ScopeFilter = 'all' | 'year' | 'recent'

export function DuplicateScannerModal({ onClose, onDataChanged }: DuplicateScannerModalProps) {
  const [scan, setScan] = useState<DuplicateScanResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [confidenceFilter, setConfidenceFilter] = useState<ConfidenceFilter>('all')
  const [scope, setScope] = useState<ScopeFilter>('all')
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set())
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [deletedCount, setDeletedCount] = useState(0)

  const computeStartDate = (selectedScope: ScopeFilter): string | undefined => {
    if (selectedScope === 'all') return undefined
    const now = new Date()
    if (selectedScope === 'year') {
      return `${now.getFullYear()}-01-01`
    }
    const d = new Date(now)
    d.setDate(d.getDate() - 90)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  const runScan = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.scanDuplicates({
        max_days: 0,
        start_date: computeStartDate(scope),
      })
      setScan(res)
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => {
    void runScan()
  }, [runScan])

  const visibleGroups = useMemo(() => {
    if (!scan) return []
    return scan.groups.filter((g) => {
      if (dismissedIds.has(g.group_id)) return false
      if (confidenceFilter === 'high' && g.confidence !== 'high') return false
      return g.transactions.length >= 2
    })
  }, [scan, dismissedIds, confidenceFilter])

  const handleDeleteTx = async (group: DuplicateGroup, txId: number) => {
    setDeletingId(txId)
    try {
      await api.deleteTransaction(txId)
      setDeletedCount((c) => c + 1)
      setScan((prev) => {
        if (!prev) return prev
        const nextGroups = prev.groups
          .map((g) =>
            g.group_id === group.group_id
              ? { ...g, transactions: g.transactions.filter((t) => t.id !== txId) }
              : g,
          )
          .filter((g) => g.transactions.length >= 2)
        return {
          ...prev,
          total_groups: nextGroups.length,
          high_confidence_groups: nextGroups.filter((g) => g.confidence === 'high').length,
          groups: nextGroups,
        }
      })
      onDataChanged()
    } finally {
      setDeletingId(null)
    }
  }

  const sourceLabel = (source: string) => {
    if (source === 'historical_import') return 'Historical Import'
    if (source === 'csv_import') return 'CSV Import'
    return 'Manual'
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[3px]">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-2xl">
        {/* Header */}
        <div className="border-b border-slate-100 bg-slate-50/90 px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-rose-600 text-white">
                <ScanSearch className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Database Duplicate Scanner</h2>
                <p className="tabular-nums text-xs text-slate-500">
                  {loading
                    ? 'Scanning entire database...'
                    : scan
                      ? `Scanned ${scan.total_scanned.toLocaleString()} transactions · ${visibleGroups.length} potential duplicate group${visibleGroups.length === 1 ? '' : 's'}`
                      : ''}
                  {deletedCount > 0 && ` · ${deletedCount} removed`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => void runScan()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Re-scan
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Filter controls */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              {(
                [
                  { key: 'all', label: 'All Time' },
                  { key: 'year', label: 'This Year' },
                  { key: 'recent', label: 'Last 90 Days' },
                ] as { key: ScopeFilter; label: string }[]
              ).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setScope(s.key)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    scope === s.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setConfidenceFilter('all')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  confidenceFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                All ({scan?.total_groups ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setConfidenceFilter('high')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  confidenceFilter === 'high' ? 'bg-rose-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                High Confidence ({scan?.high_confidence_groups ?? 0})
              </button>
            </div>
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400">Scanning transactions for duplicates...</div>
          ) : visibleGroups.length > 0 ? (
            <div className="space-y-4">
              {visibleGroups.map((group) => (
                <div
                  key={group.group_id}
                  className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums text-sm font-bold text-slate-900">
                        {formatCurrency(group.amount)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          group.confidence === 'high'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        <AlertTriangle className="h-2.5 w-2.5" />
                        {group.confidence === 'high' ? 'High' : 'Medium'}
                      </span>
                      <span className="text-xs text-slate-500">{group.reason}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setDismissedIds((prev) => new Set(prev).add(group.group_id))}
                      className="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800"
                    >
                      Keep All (Not Duplicate)
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.transactions.map((tx) => (
                      <div key={tx.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="tabular-nums text-xs font-medium text-slate-500">
                              {formatShortDate(tx.date)}
                            </span>
                            <span className="text-sm font-semibold text-slate-900">{tx.name}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                              {tx.category}
                            </span>
                            {tx.is_hsa_eligible && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200">
                                <HeartPulse className="h-2.5 w-2.5" />
                                HSA
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                            <span>
                              {tx.account}
                              {tx.account_number ? ` · ${tx.account_number}` : ''}
                            </span>
                            <span>&bull;</span>
                            <span>{sourceLabel(tx.source)}</span>
                            {tx.raw_description && (
                              <>
                                <span>&bull;</span>
                                <span className="max-w-xs truncate font-mono text-[10px]">{tx.raw_description}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={deletingId === tx.id}
                          onClick={() => void handleDeleteTx(group, tx.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {deletingId === tx.id ? 'Deleting...' : 'Delete'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-16 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <CheckCheck className="h-6 w-6" />
              </div>
              <h3 className="mt-3 text-base font-bold text-slate-900">No potential duplicates found!</h3>
              <p className="mt-1 text-xs text-slate-500">
                {deletedCount > 0
                  ? `Cleaned up ${deletedCount} duplicate transaction${deletedCount === 1 ? '' : 's'} in this session.`
                  : 'Your ledger looks clean in this timeframe.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

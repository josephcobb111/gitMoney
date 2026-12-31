import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, HeartPulse, Scissors, Tag, X } from 'lucide-react'
import { api } from '../api'
import type { Category, DateBounds, Transaction } from '../types'
import { formatCurrency, formatShortDate } from '../utils'
import { SplitModal } from './SplitModal'

interface ResolveOtherModalProps {
  categories: Category[]
  bounds: DateBounds | null
  onClose: () => void
  onDataChanged: () => void
}

type OtherScope = 'recent' | 'year' | 'all'

export function ResolveOtherModal({ categories, bounds, onClose, onDataChanged }: ResolveOtherModalProps) {
  const defaultScope: OtherScope = (bounds?.other_recent_count ?? 0) > 0 ? 'recent' : 'all'
  const [scope, setScope] = useState<OtherScope>(defaultScope)
  const [items, setItems] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [index, setIndex] = useState(0)
  const [resolvedCount, setResolvedCount] = useState(0)
  const [showAllCats, setShowAllCats] = useState(false)
  const [saving, setSaving] = useState(false)
  const [splittingTx, setSplittingTx] = useState<Transaction | null>(null)

  const [draftName, setDraftName] = useState('')
  const [draftCategory, setDraftCategory] = useState('')
  const [draftNotes, setDraftNotes] = useState('')
  const [draftHsa, setDraftHsa] = useState(false)

  const computeStartDate = useCallback(
    (selectedScope: OtherScope): string | undefined => {
      if (selectedScope === 'all') return undefined
      const anchorStr = bounds?.max_date || new Date().toISOString().slice(0, 10)
      const [ay, am, ad] = anchorStr.split('-').map(Number)
      if (selectedScope === 'year') {
        return `${ay}-01-01`
      }
      const d = new Date(ay, am - 1, ad)
      d.setDate(d.getDate() - 90)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    },
    [bounds?.max_date],
  )

  const loadOtherTransactions = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.getTransactions({
        category: 'Other',
        start_date: computeStartDate(scope),
        sort_by: 'date',
        sort_dir: 'desc',
        limit: 500,
      })
      setItems(res.items)
      setIndex(0)
    } finally {
      setLoading(false)
    }
  }, [scope, computeStartDate])

  useEffect(() => {
    void loadOtherTransactions()
  }, [loadOtherTransactions])

  const safeIndex = items.length > 0 ? Math.min(index, items.length - 1) : 0
  const current = items[safeIndex] ?? null

  useEffect(() => {
    if (current) {
      setDraftName(current.name)
      setDraftCategory(current.category)
      setDraftNotes(current.notes || '')
      setDraftHsa(current.is_hsa_eligible)
      setShowAllCats(false)
    }
  }, [current?.id])

  const nonOtherAll = useMemo(() => categories.filter((c) => c.name !== 'Other'), [categories])
  const topNonOther = useMemo(() => nonOtherAll.filter((c) => c.is_top), [nonOtherAll])
  const extraNonOther = useMemo(() => nonOtherAll.filter((c) => !c.is_top), [nonOtherAll])
  const displayedCats = showAllCats ? nonOtherAll : topNonOther
  const catLookup = useMemo(() => new Map(categories.map((c) => [c.name, c])), [categories])
  const canSave = Boolean(current && draftCategory && draftCategory !== 'Other')

  const handleSaveAndNext = async () => {
    if (!current || !canSave || saving) return
    setSaving(true)
    try {
      await api.updateTransaction(current.id, {
        name: draftName.trim() || current.name,
        category: draftCategory,
        notes: draftNotes.trim(),
        is_hsa_eligible: draftHsa,
      })
      setResolvedCount((c) => c + 1)
      setItems((prev) => prev.filter((it) => it.id !== current.id))
      onDataChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleSkipForNow = () => {
    if (items.length <= 1) return
    setIndex((i) => (i + 1) % items.length)
  }

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (splittingTx) return
      const target = e.target as HTMLElement | null
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')

      if (e.key === 'Escape') {
        if (inInput) {
          target.blur()
        } else {
          onClose()
        }
        return
      }

      if (inInput || !current || saving) return

      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setIndex((i) => Math.max(0, i - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setIndex((i) => Math.min(items.length - 1, i + 1))
      } else if (e.key === 'Enter' && canSave) {
        e.preventDefault()
        void handleSaveAndNext()
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault()
        setDraftHsa((v) => !v)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [current, saving, canSave, items.length, splittingTx, onClose])

  const selectedCatObj = catLookup.get(draftCategory)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[3px]">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-200/90 bg-white shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 rounded-t-3xl border-b border-slate-100 bg-slate-50/95 px-6 py-3.5 backdrop-blur-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-amber-600 text-white">
                <Tag className="h-3.5 w-3.5" />
              </span>
              <div>
                <div className="text-xs font-semibold text-slate-900">Resolve &ldquo;Other&rdquo; Transactions</div>
                <div className="tabular-nums text-[11px] text-slate-500">
                  {loading
                    ? 'Loading...'
                    : current
                      ? `${safeIndex + 1} of ${items.length} in Other`
                      : 'All clear in this range'}
                  {resolvedCount > 0 && ` · ${resolvedCount} resolved`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                {(
                  [
                    { key: 'recent', label: 'Last 90D' },
                    { key: 'year', label: `${bounds?.latest_year || new Date().getFullYear()}` },
                    { key: 'all', label: 'All Time' },
                  ] as { key: OtherScope; label: string }[]
                ).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setScope(s.key)}
                    className={`rounded-md px-2 py-1 font-medium transition ${
                      scope === s.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {items.length > 1 && (
                <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    disabled={safeIndex === 0}
                    onClick={() => setIndex((i) => Math.max(0, i - 1))}
                    className="rounded-md p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={safeIndex >= items.length - 1}
                    onClick={() => setIndex((i) => Math.min(items.length - 1, i + 1))}
                    className="rounded-md p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Body */}
        {loading ? (
          <div className="px-6 py-16 text-center text-sm text-slate-400">Loading &ldquo;Other&rdquo; transactions...</div>
        ) : current ? (
          <div className="space-y-5 px-6 py-5">
            {/* Hero Date / Account + Amount */}
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="tabular-nums text-sm font-semibold text-slate-800">
                  {formatShortDate(current.date)}
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                  {current.account}
                </span>
                {current.account_number && (
                  <span className="tabular-nums rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                    {current.account_number}
                  </span>
                )}
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                  Currently: Other
                </span>
              </div>

              <div className="shrink-0 text-right">
                <div
                  className={`tabular-nums text-3xl font-bold tracking-tight ${
                    current.amount < 0 ? 'text-emerald-600' : 'text-slate-900'
                  }`}
                >
                  {formatCurrency(current.amount)}
                </div>
                {current.amount < 0 && <span className="text-[11px] font-medium text-emerald-600">Refund / Credit</span>}
              </div>
            </div>

            {/* Editable Name */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Transaction Name <span className="font-normal text-slate-400">(add item details if helpful)</span>
              </label>
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canSave) {
                    e.preventDefault()
                    void handleSaveAndNext()
                  }
                }}
                placeholder="e.g., Amazon - Pillows"
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm font-medium text-slate-900 transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            {/* Prominent Selected Category + All Categories Below */}
            <div className="space-y-3">
              <div
                className={`rounded-xl border px-3.5 py-2.5 ${
                  canSave ? 'border-teal-200/80 bg-teal-50/45' : 'border-amber-200/80 bg-amber-50/40'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full ring-2 ring-white"
                    style={{ backgroundColor: canSave ? selectedCatObj?.color || '#0F766E' : '#D97706' }}
                  />
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {canSave ? 'New Category' : 'Choose a Category Below'}
                    </div>
                    <div className="text-sm font-semibold text-slate-900">
                      {canSave ? draftCategory : 'Not selected yet'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {displayedCats.map((cat) => {
                  const selected = draftCategory === cat.name
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setDraftCategory(cat.name)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                        selected
                          ? 'border-teal-700 bg-teal-700 text-white shadow-xs'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: selected ? '#FFFFFF' : cat.color }}
                      />
                      <span>{cat.name}</span>
                    </button>
                  )
                })}

                {extraNonOther.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCats((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-teal-300 bg-teal-50/40 px-2.5 py-1 text-xs font-semibold text-teal-800 transition hover:bg-teal-50"
                  >
                    {showAllCats ? (
                      <>
                        <ChevronUp className="h-3 w-3" />
                        Hide extra
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3 w-3" />
                        Show all ({extraNonOther.length} more)
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* HSA Toggle + Notes */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setDraftHsa((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  draftHsa
                    ? 'border-sky-300 bg-sky-50 text-sky-800 ring-1 ring-sky-200'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <HeartPulse className={`h-3.5 w-3.5 ${draftHsa ? 'text-sky-600' : 'text-slate-400'}`} />
                <span>{draftHsa ? 'HSA Eligible' : 'Mark HSA Eligible'}</span>
              </button>

              <input
                type="text"
                value={draftNotes}
                onChange={(e) => setDraftNotes(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canSave) {
                    e.preventDefault()
                    void handleSaveAndNext()
                  }
                }}
                placeholder="Add optional note..."
                className="min-w-[180px] flex-1 rounded-xl border border-slate-200/80 px-3.5 py-2 text-xs text-slate-700 placeholder-slate-400 focus:border-teal-600 focus:outline-none"
              />
            </div>

            {/* Footer Controls */}
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setSplittingTx(current)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    Split Order
                  </button>

                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={handleSkipForNow}
                      className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-50 hover:text-slate-800"
                    >
                      Skip for now
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!canSave || saving}
                  onClick={handleSaveAndNext}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Check className="h-4 w-4" />
                  {saving ? 'Saving...' : canSave ? 'Save & Next' : 'Pick a Category'}
                </button>
              </div>

              <div className="text-right text-[11px] text-slate-400">
                <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Enter</kbd> Save ·{' '}
                <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">H</kbd> HSA ·{' '}
                <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">←/→</kbd> Browse
              </div>

              {current.raw_description && (
                <div className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-400">Raw statement: </span>
                  <span className="break-all font-mono text-slate-600">{current.raw_description}</span>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="px-6 py-14 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <CheckCheck className="h-7 w-7" />
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900">Zero &ldquo;Other&rdquo; transactions left!</h3>
            <p className="mt-1 text-sm text-slate-500">
              {resolvedCount > 0
                ? `You recategorized ${resolvedCount} transaction${resolvedCount === 1 ? '' : 's'} in this session.`
                : 'No transactions are categorized as "Other" in this timeframe.'}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Done
            </button>
          </div>
        )}
      </div>

      {splittingTx && (
        <SplitModal
          title="Split Transaction"
          originalName={draftName || splittingTx.name}
          originalCategory={draftCategory !== 'Other' ? draftCategory : nonOtherAll[0]?.name || 'Food'}
          originalAmount={splittingTx.amount}
          categories={categories}
          onClose={() => setSplittingTx(null)}
          onConfirm={async (parts) => {
            await api.splitTransaction(splittingTx.id, parts)
            setResolvedCount((c) => c + 1)
            setItems((prev) => prev.filter((it) => it.id !== splittingTx.id))
            onDataChanged()
          }}
        />
      )}
    </div>
  )
}

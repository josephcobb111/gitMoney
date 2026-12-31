import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Layers,
  Scissors,
  SkipForward,
  X,
} from 'lucide-react'
import type { Category, PendingTransaction } from '../types'
import { formatCurrency, formatShortDate } from '../utils'
import { CategoryPicker } from './CategoryPicker'

interface ReviewCardModalProps {
  items: PendingTransaction[]
  initialIndex: number
  categories: Category[]
  learnRules: boolean
  onToggleLearnRules: (val: boolean) => void
  getDraft: (item: PendingTransaction) => { name: string; category: string; notes: string }
  setDraft: (item: PendingTransaction, patch: Partial<{ name: string; category: string; notes: string }>) => void
  onApprove: (item: PendingTransaction) => Promise<void>
  onSkip: (item: PendingTransaction) => Promise<void>
  onSplit: (item: PendingTransaction) => void
  onClose: () => void
  busyId: number | null
}

export function ReviewCardModal({
  items,
  initialIndex,
  categories,
  learnRules,
  onToggleLearnRules,
  getDraft,
  setDraft,
  onApprove,
  onSkip,
  onSplit,
  onClose,
  busyId,
}: ReviewCardModalProps) {
  const [index, setIndex] = useState(initialIndex)
  const [sessionTotal] = useState(Math.max(items.length, 1))
  const [reviewedCount, setReviewedCount] = useState(0)
  const nameInputRef = useRef<HTMLInputElement>(null)

  const safeIndex = items.length > 0 ? Math.min(index, items.length - 1) : 0
  const current = items[safeIndex] ?? null
  const recommendSkip = Boolean(current && (current.is_duplicate || current.is_likely_transfer))

  useEffect(() => {
    if (index !== safeIndex) {
      setIndex(safeIndex)
    }
  }, [index, safeIndex])

  const topCategories = useMemo(() => categories.filter((c) => c.is_top).slice(0, 12), [categories])

  const handleApproveCurrent = async () => {
    if (!current || busyId !== null) return
    await onApprove(current)
    setReviewedCount((c) => c + 1)
  }

  const handleSkipCurrent = async () => {
    if (!current || busyId !== null) return
    await onSkip(current)
    setReviewedCount((c) => c + 1)
  }

  const handlePrimaryAction = async () => {
    if (recommendSkip) {
      await handleSkipCurrent()
    } else {
      await handleApproveCurrent()
    }
  }

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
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

      if (inInput || !current || busyId !== null) return

      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setIndex((i) => Math.max(0, i - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setIndex((i) => Math.min(items.length - 1, i + 1))
      } else if (e.key === 'Enter') {
        e.preventDefault()
        void handlePrimaryAction()
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault()
        void handleApproveCurrent()
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault()
        void handleSkipCurrent()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [current, busyId, items.length, recommendSkip, onClose, onApprove, onSkip])

  const progressPct = Math.min(100, Math.round((reviewedCount / sessionTotal) * 100))

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[3px]">
      <div className="w-full max-w-xl rounded-3xl border border-slate-200/90 bg-white shadow-2xl">
        {/* Top Bar + Progress */}
        <div className="rounded-t-3xl border-b border-slate-100 bg-slate-50/70 px-6 py-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-teal-700 text-white">
                <Layers className="h-3.5 w-3.5" />
              </span>
              <div>
                <div className="text-xs font-semibold text-slate-900">Card Review</div>
                <div className="tabular-nums text-[11px] text-slate-500">
                  {current ? `${safeIndex + 1} of ${items.length} remaining` : 'Queue complete'}
                  {reviewedCount > 0 && ` · ${reviewedCount} reviewed this session`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {items.length > 1 && (
                <div className="mr-1 flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    disabled={safeIndex === 0}
                    onClick={() => setIndex((i) => Math.max(0, i - 1))}
                    title="Previous card (←)"
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={safeIndex >= items.length - 1}
                    onClick={() => setIndex((i) => Math.min(items.length - 1, i + 1))}
                    title="Next card (→)"
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={onClose}
                title="Back to list (Esc)"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
            <div
              className="h-full rounded-full bg-teal-600 transition-all duration-300"
              style={{ width: `${current ? Math.max(4, progressPct) : 100}%` }}
            />
          </div>
        </div>

        {/* Card Body */}
        {current ? (
          (() => {
            const draft = getDraft(current)
            const isBusy = busyId === current.id
            const confStyles = {
              high: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
              medium: 'bg-amber-50 text-amber-700 ring-amber-200',
              low: 'bg-slate-100 text-slate-600 ring-slate-200',
            }[current.confidence_level]

            return (
              <div className="space-y-5 px-6 py-6">
                {/* Recommended Skip Banner */}
                {recommendSkip && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                        {current.is_duplicate ? (
                          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                        ) : (
                          <ArrowLeftRight className="h-4 w-4 shrink-0 text-amber-700" />
                        )}
                        <span>Recommended: Skip this transaction</span>
                      </div>
                      <span className="rounded-full bg-amber-200/70 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        Press Enter to Skip
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-amber-800/90">
                      {current.is_duplicate
                        ? 'A matching transaction already exists in your ledger.'
                        : current.transfer_reason || 'This looks like a credit card payment, transfer, or deposit.'}
                    </p>
                  </div>
                )}

                {/* Hero Header: Date / Account + Big Amount */}
                <div className="flex items-start justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="tabular-nums text-sm font-semibold text-slate-800">
                      {formatShortDate(current.date)}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                      {current.account}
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
                    {current.amount < 0 && (
                      <span className="text-[11px] font-medium text-emerald-600">Refund / Credit</span>
                    )}
                  </div>
                </div>

                {/* Transaction Name */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">Transaction Name</label>
                  <input
                    ref={nameInputRef}
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft(current, { name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handlePrimaryAction()
                      }
                    }}
                    placeholder="Clean merchant or description..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm font-medium text-slate-900 transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                </div>

                {/* Category Selection */}
                <div className={`space-y-2.5 ${recommendSkip ? 'opacity-75' : ''}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      {recommendSkip ? 'Category (only needed if approving)' : 'Category'}
                    </label>
                    {!recommendSkip && (
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`tabular-nums inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${confStyles}`}
                        >
                          {Math.round(current.confidence * 100)}% {current.confidence_level}
                        </span>
                        <span className="max-w-[260px] truncate text-[11px] text-slate-400" title={current.reason}>
                          {current.reason}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Quick-click top categories */}
                  {topCategories.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {topCategories.map((cat) => {
                        const selected = draft.category === cat.name
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setDraft(current, { category: cat.name })}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                              selected
                                ? 'border-teal-600 bg-teal-50 text-teal-900 ring-1 ring-teal-600/20'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: cat.color }} />
                            <span>{cat.name}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {/* Full searchable picker (with Show all) */}
                  <CategoryPicker
                    categories={categories}
                    value={draft.category}
                    onChange={(cat) => setDraft(current, { category: cat })}
                  />
                </div>

                {/* Optional Note */}
                <div>
                  <input
                    type="text"
                    value={draft.notes}
                    onChange={(e) => setDraft(current, { notes: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handlePrimaryAction()
                      }
                    }}
                    placeholder="Add optional note..."
                    className="w-full rounded-xl border border-slate-200/80 px-3.5 py-2 text-xs text-slate-700 placeholder-slate-400 focus:border-teal-600 focus:outline-none"
                  />
                </div>

                {/* Footer Controls */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {!recommendSkip ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleSkipCurrent}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                        >
                          <SkipForward className="h-3.5 w-3.5" />
                          Skip
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleApproveCurrent}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-teal-200 hover:bg-teal-50 hover:text-teal-800 disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve Anyway
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onSplit(current)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        Split
                      </button>
                    </div>

                    {recommendSkip ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleSkipCurrent}
                        className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-700 disabled:opacity-40"
                      >
                        <SkipForward className="h-4 w-4" />
                        {isBusy ? 'Skipping...' : 'Skip & Next'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleApproveCurrent}
                        className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-40"
                      >
                        <Check className="h-4 w-4" />
                        {isBusy ? 'Saving...' : 'Approve & Next'}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <label className="flex cursor-pointer items-center gap-1.5 text-slate-500">
                      <input
                        type="checkbox"
                        checked={learnRules}
                        onChange={(e) => onToggleLearnRules(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      Auto-learn rule on approve
                    </label>
                    {recommendSkip ? (
                      <span>
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Enter</kbd> Skip ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">A</kbd> Approve anyway ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">←/→</kbd> Browse
                      </span>
                    ) : (
                      <span>
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Enter</kbd> Approve ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">S</kbd> Skip ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">←/→</kbd> Browse
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )
          })()
        ) : (
          <div className="px-6 py-14 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <CheckCheck className="h-7 w-7" />
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900">All caught up!</h3>
            <p className="mt-1 text-sm text-slate-500">
              You reviewed {reviewedCount} transaction{reviewedCount === 1 ? '' : 's'} in this session.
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
    </div>
  )
}

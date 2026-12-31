import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  HeartPulse,
  Layers,
  Scissors,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react'
import type { Category, PendingTransaction } from '../types'
import { formatCurrency, formatShortDate } from '../utils'

export interface PendingDraft {
  name: string
  category: string
  notes: string
  is_hsa_eligible: boolean
}

interface ReviewCardModalProps {
  items: PendingTransaction[]
  initialIndex: number
  categories: Category[]
  learnRules: boolean
  onToggleLearnRules: (val: boolean) => void
  getDraft: (item: PendingTransaction) => PendingDraft
  setDraft: (item: PendingTransaction, patch: Partial<PendingDraft>) => void
  onApprove: (item: PendingTransaction) => Promise<void>
  onSkip: (item: PendingTransaction) => Promise<void>
  onBulkSkipFlagged: () => Promise<number>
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
  onBulkSkipFlagged,
  onSplit,
  onClose,
  busyId,
}: ReviewCardModalProps) {
  const [index, setIndex] = useState(initialIndex)
  const [sessionTotal] = useState(Math.max(items.length, 1))
  const [reviewedCount, setReviewedCount] = useState(0)
  const [showAllCats, setShowAllCats] = useState(false)
  const [inspectingFlagged, setInspectingFlagged] = useState(false)
  const [bulkSkipping, setBulkSkipping] = useState(false)
  const nameInputRef = useRef<HTMLInputElement>(null)

  const { orderedItems, regularItems, flaggedItems } = useMemo(() => {
    const regular = items.filter((it) => !it.is_duplicate && !it.is_likely_transfer)
    const flagged = items.filter((it) => it.is_duplicate || it.is_likely_transfer)
    return {
      orderedItems: [...regular, ...flagged],
      regularItems: regular,
      flaggedItems: flagged,
    }
  }, [items])

  const showSkipCheckpoint = regularItems.length === 0 && flaggedItems.length > 0 && !inspectingFlagged
  const activeList = regularItems.length > 0 ? regularItems : flaggedItems
  const safeIndex = activeList.length > 0 ? Math.min(index, activeList.length - 1) : 0
  const current = showSkipCheckpoint ? null : (activeList[safeIndex] ?? null)
  const recommendSkip = Boolean(current && (current.is_duplicate || current.is_likely_transfer))

  useEffect(() => {
    if (index !== safeIndex) {
      setIndex(safeIndex)
    }
  }, [index, safeIndex])

  useEffect(() => {
    setShowAllCats(false)
  }, [current?.id])

  // If user clicked a specific flagged row from the list, allow viewing it immediately
  useEffect(() => {
    if (initialIndex > 0 && orderedItems[initialIndex]) {
      const target = orderedItems[initialIndex]
      if (target.is_duplicate || target.is_likely_transfer) {
        setInspectingFlagged(true)
        const fIdx = flaggedItems.findIndex((f) => f.id === target.id)
        if (fIdx >= 0) setIndex(fIdx)
      }
    }
  }, [])

  const catLookup = useMemo(() => new Map(categories.map((c) => [c.name, c])), [categories])
  const { topCategories, extraCategories } = useMemo(
    () => ({
      topCategories: categories.filter((c) => c.is_top),
      extraCategories: categories.filter((c) => !c.is_top),
    }),
    [categories],
  )
  const displayedCategories = showAllCats ? categories : topCategories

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

  const handleBulkSkipAll = async () => {
    if (bulkSkipping) return
    setBulkSkipping(true)
    try {
      const skipped = await onBulkSkipFlagged()
      setReviewedCount((c) => c + skipped)
    } finally {
      setBulkSkipping(false)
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

      if (showSkipCheckpoint && !inInput && e.key === 'Enter') {
        e.preventDefault()
        void handleBulkSkipAll()
        return
      }

      if (inInput || !current || busyId !== null) return

      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setIndex((i) => Math.max(0, i - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setIndex((i) => Math.min(activeList.length - 1, i + 1))
      } else if (e.key === 'Enter') {
        e.preventDefault()
        void handlePrimaryAction()
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault()
        void handleApproveCurrent()
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault()
        void handleSkipCurrent()
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault()
        const curDraft = getDraft(current)
        setDraft(current, { is_hsa_eligible: !curDraft.is_hsa_eligible })
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault()
        setDraft(current, { category: 'Other' })
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    current,
    busyId,
    activeList.length,
    recommendSkip,
    showSkipCheckpoint,
    bulkSkipping,
    onClose,
    onApprove,
    onSkip,
    getDraft,
    setDraft,
  ])

  const progressPct = Math.min(100, Math.round((reviewedCount / sessionTotal) * 100))

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[3px]">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-200/90 bg-white shadow-2xl">
        {/* Top Bar + Progress */}
        <div className="sticky top-0 z-10 rounded-t-3xl border-b border-slate-100 bg-slate-50/95 px-6 py-3.5 backdrop-blur-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-teal-700 text-white">
                <Layers className="h-3.5 w-3.5" />
              </span>
              <div>
                <div className="text-xs font-semibold text-slate-900">Card Review</div>
                <div className="tabular-nums text-[11px] text-slate-500">
                  {showSkipCheckpoint
                    ? `${flaggedItems.length} remaining (all recommended to skip)`
                    : current
                      ? regularItems.length > 0
                        ? `${safeIndex + 1} of ${regularItems.length} to review${flaggedItems.length > 0 ? ` · ${flaggedItems.length} flagged to skip after` : ''}`
                        : `${safeIndex + 1} of ${flaggedItems.length} flagged to skip`
                      : 'Queue complete'}
                  {reviewedCount > 0 && ` · ${reviewedCount} done`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {!showSkipCheckpoint && activeList.length > 1 && (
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
                    disabled={safeIndex >= activeList.length - 1}
                    onClick={() => setIndex((i) => Math.min(activeList.length - 1, i + 1))}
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
        {showSkipCheckpoint ? (
          (() => {
            const dupCnt = flaggedItems.filter((f) => f.is_duplicate).length
            const transferCnt = flaggedItems.filter((f) => !f.is_duplicate && f.is_likely_transfer).length
            return (
              <div className="space-y-5 px-6 py-7">
                <div className="text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-1 ring-amber-200">
                    <SkipForward className="h-6 w-6" />
                  </div>
                  <h3 className="mt-3 text-lg font-bold text-slate-900">
                    {reviewedCount > 0
                      ? 'All regular transactions reviewed!'
                      : 'All imported transactions are recommended to skip'}
                  </h3>
                  <p className="mt-1 text-sm text-slate-500">
                    The remaining{' '}
                    <span className="tabular-nums font-semibold text-slate-800">{flaggedItems.length}</span>{' '}
                    transaction{flaggedItems.length === 1 ? '' : 's'} are flagged as recommended to skip
                    {dupCnt > 0 || transferCnt > 0
                      ? ` (${[dupCnt > 0 ? `${dupCnt} duplicate${dupCnt === 1 ? '' : 's'}` : '', transferCnt > 0 ? `${transferCnt} transfer/credit${transferCnt === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')})`
                      : ''}
                    .
                  </p>
                </div>

                {/* Quick preview of flagged rows */}
                <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-50/50">
                  {flaggedItems.slice(0, 8).map((f) => (
                    <div key={f.id} className="flex items-center justify-between gap-3 px-4 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-800">{f.proposed_name}</div>
                        <div className="text-[11px] text-slate-400">
                          {formatShortDate(f.date)} ·{' '}
                          {f.is_duplicate ? 'Duplicate' : f.transfer_reason || 'Likely transfer'}
                        </div>
                      </div>
                      <span className="tabular-nums shrink-0 font-semibold text-slate-700">
                        {formatCurrency(f.amount)}
                      </span>
                    </div>
                  ))}
                  {flaggedItems.length > 8 && (
                    <div className="px-4 py-2 text-center text-[11px] text-slate-400">
                      + {flaggedItems.length - 8} more flagged item{flaggedItems.length - 8 === 1 ? '' : 's'}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIndex(0)
                      setInspectingFlagged(true)
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    Review Individually
                  </button>

                  <button
                    type="button"
                    disabled={bulkSkipping}
                    onClick={() => void handleBulkSkipAll()}
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-700 disabled:opacity-50"
                  >
                    <SkipForward className="h-4 w-4" />
                    {bulkSkipping ? 'Skipping...' : `Skip All Remaining (${flaggedItems.length})`}
                  </button>
                </div>

                <div className="text-right text-[11px] text-slate-400">
                  Press <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Enter</kbd> to skip all remaining
                </div>
              </div>
            )
          })()
        ) : current ? (
          (() => {
            const draft = getDraft(current)
            const isBusy = busyId === current.id
            const selectedCatObj = catLookup.get(draft.category)
            const isOverridden = draft.category !== current.proposed_category
            const confStyles = {
              high: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
              medium: 'bg-amber-50 text-amber-700 ring-amber-200',
              low: 'bg-slate-100 text-slate-600 ring-slate-200',
            }[current.confidence_level]

            return (
              <div className="space-y-5 px-6 py-5">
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
                        ? current.duplicate_of_name
                          ? `Matches existing ledger entry: "${current.duplicate_of_name}" (${formatShortDate(current.duplicate_of_date || current.date)} · ${current.duplicate_of_category || 'Uncategorized'}).`
                          : 'A matching transaction already exists in your ledger.'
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
                    {current.account_number && (
                      <span className="tabular-nums rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                        {current.account_number}
                      </span>
                    )}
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

                {/* Prominent Recommended / Selected Category + All Category Buttons Below */}
                <div className={`space-y-3 ${recommendSkip ? 'opacity-70' : ''}`}>
                  <div className="rounded-xl border border-teal-200/80 bg-teal-50/45 px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full ring-2 ring-white"
                          style={{ backgroundColor: selectedCatObj?.color || '#0F766E' }}
                        />
                        <div>
                          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-teal-800/80">
                            <Sparkles className="h-3 w-3 text-teal-700" />
                            <span>{isOverridden ? 'Selected Category' : 'Recommended Category'}</span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900">{draft.category}</div>
                        </div>
                      </div>

                      {!recommendSkip && (
                        <div className="text-right">
                          {isOverridden ? (
                            <span className="text-[11px] font-medium text-slate-500">
                              Suggested: <strong className="text-slate-700">{current.proposed_category}</strong>
                            </span>
                          ) : (
                            <div className="flex flex-col items-end gap-0.5">
                              <span
                                className={`tabular-nums inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ${confStyles}`}
                              >
                                {Math.round(current.confidence * 100)}% {current.confidence_level}
                              </span>
                              <span className="max-w-[260px] truncate text-[11px] text-slate-500" title={current.reason}>
                                {current.reason}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Top Categories (most common -> least common) + Show All / Hide Extra toggle */}
                  <div className="flex flex-wrap gap-1.5">
                    {displayedCategories.map((cat) => {
                      const selected = draft.category === cat.name
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setDraft(current, { category: cat.name })}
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

                    {extraCategories.length > 0 && (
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
                            Show all ({extraCategories.length} more)
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* HSA Eligible Toggle + Optional Note */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDraft(current, { is_hsa_eligible: !draft.is_hsa_eligible })}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      draft.is_hsa_eligible
                        ? 'border-sky-300 bg-sky-50 text-sky-800 ring-1 ring-sky-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                    title="Track this expense as HSA eligible for future reimbursement (Shortcut: H)"
                  >
                    <HeartPulse className={`h-3.5 w-3.5 ${draft.is_hsa_eligible ? 'text-sky-600' : 'text-slate-400'}`} />
                    <span>
                      {draft.is_hsa_eligible
                        ? current.is_hsa_eligible
                          ? 'HSA Eligible (Suggested)'
                          : 'HSA Eligible'
                        : 'Mark HSA Eligible'}
                    </span>
                  </button>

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
                    className="min-w-[180px] flex-1 rounded-xl border border-slate-200/80 px-3.5 py-2 text-xs text-slate-700 placeholder-slate-400 focus:border-teal-600 focus:outline-none"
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
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">A</kbd> Approve ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">O</kbd> Other ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">H</kbd> HSA ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">←/→</kbd> Browse
                      </span>
                    ) : (
                      <span>
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Enter</kbd> Approve ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">S</kbd> Skip ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">O</kbd> Other ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">H</kbd> HSA ·{' '}
                        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">←/→</kbd> Browse
                      </span>
                    )}
                  </div>

                  {/* Raw statement description at bottom for quick memory jog */}
                  {current.raw_description && (
                    <div className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                      <span className="font-medium text-slate-400">Raw statement: </span>
                      <span className="break-all font-mono text-slate-600">{current.raw_description}</span>
                    </div>
                  )}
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

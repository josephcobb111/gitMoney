import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Layers,
  RefreshCw,
  RotateCcw,
  Scissors,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react'
import { api } from '../api'
import { CategoryPicker } from '../components/CategoryPicker'
import { ReviewCardModal } from '../components/ReviewCardModal'
import { SplitModal } from '../components/SplitModal'
import type { Category, ColumnMapping, CsvPreview, ImportBatch, PendingResponse, PendingTransaction } from '../types'
import { formatCurrency, formatShortDate, institutionLabel } from '../utils'

interface ReviewQueuePageProps {
  categories: Category[]
  onDataChanged: () => void
}

type QueueTab = 'pending' | 'needs_attention' | 'high' | 'flagged' | 'skipped'

export function ReviewQueuePage({ categories, onDataChanged }: ReviewQueuePageProps) {
  const [queueData, setQueueData] = useState<PendingResponse | null>(null)
  const [batches, setBatches] = useState<ImportBatch[]>([])
  const [selectedBatchId, setSelectedBatchId] = useState<number | undefined>(undefined)
  const [tab, setTab] = useState<QueueTab>('pending')
  const [loading, setLoading] = useState(true)
  const [showUpload, setShowUpload] = useState(true)

  // CSV upload / preview state
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragActive, setDragActive] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<CsvPreview | null>(null)
  const [accountLabel, setAccountLabel] = useState('')
  const [mapping, setMapping] = useState<ColumnMapping | null>(null)
  const [showMapper, setShowMapper] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadBanner, setUploadBanner] = useState('')
  const [error, setError] = useState('')

  // Inline draft edits per pending row ID
  const [drafts, setDrafts] = useState<Record<number, { name: string; category: string; notes: string }>>({})
  const [learnRules, setLearnRules] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [splittingItem, setSplittingItem] = useState<PendingTransaction | null>(null)
  const [cardModalOpen, setCardModalOpen] = useState(false)
  const [cardStartIndex, setCardStartIndex] = useState(0)

  const loadQueue = async () => {
    setLoading(true)
    try {
      const statusParam = tab === 'skipped' ? 'skipped' : 'pending'
      const [pendingRes, batchesRes] = await Promise.all([
        api.getPending({
          batch_id: selectedBatchId,
          status: statusParam,
          confidence_level: tab === 'high' ? 'high' : undefined,
          flagged_only: tab === 'flagged',
        }),
        api.getBatches(),
      ])
      setQueueData(pendingRes)
      setBatches(batchesRes)
      if (pendingRes.counts.pending > 0 && !selectedFile) {
        setShowUpload(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load review queue')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadQueue()
  }, [tab, selectedBatchId])

  const handleFilePicked = async (file: File) => {
    setError('')
    setUploadBanner('')
    setSelectedFile(file)
    try {
      const prev = await api.previewCsv(file)
      setPreview(prev)
      setMapping(prev.suggested_mapping)
      setAccountLabel(institutionLabel(prev.detected_institution).split(' (')[0])
      setShowMapper(prev.detected_institution === 'generic')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse CSV file')
      setSelectedFile(null)
      setPreview(null)
    }
  }

  const handleImport = async () => {
    if (!selectedFile) return
    setUploading(true)
    setError('')
    try {
      const res = await api.uploadCsv(selectedFile, accountLabel, mapping || undefined)
      setUploadBanner(
        `Imported ${res.total_imported} rows from ${res.filename} (${res.high_confidence_ready} high-confidence ready, ${res.duplicate_flagged} potential duplicates, ${res.transfer_flagged} likely transfers).`,
      )
      setSelectedFile(null)
      setPreview(null)
      setSelectedBatchId(res.batch_id)
      setTab('pending')
      setShowUpload(false)
      await loadQueue()
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setUploading(false)
    }
  }

  const getDraft = (item: PendingTransaction) =>
    drafts[item.id] || { name: item.proposed_name, category: item.proposed_category, notes: '' }

  const setDraft = (item: PendingTransaction, patch: Partial<{ name: string; category: string; notes: string }>) => {
    setDrafts((prev) => ({
      ...prev,
      [item.id]: { ...getDraft(item), ...patch },
    }))
  }

  const handleApprove = async (item: PendingTransaction) => {
    const d = getDraft(item)
    setBusyId(item.id)
    try {
      await api.approvePending(item.id, {
        name: d.name,
        category: d.category,
        notes: d.notes,
        learn_rule: learnRules,
      })
      await loadQueue()
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approve failed')
    } finally {
      setBusyId(null)
    }
  }

  const handleSkip = async (item: PendingTransaction) => {
    setBusyId(item.id)
    try {
      await api.skipPending(item.id)
      await loadQueue()
      onDataChanged()
    } finally {
      setBusyId(null)
    }
  }

  const handleRestore = async (item: PendingTransaction) => {
    setBusyId(item.id)
    try {
      await api.restorePending(item.id)
      await loadQueue()
      onDataChanged()
    } finally {
      setBusyId(null)
    }
  }

  const handleBulkApproveHigh = async () => {
    setBulkBusy(true)
    setError('')
    try {
      const res = await api.bulkApprove({
        min_confidence: 0.8,
        exclude_flagged: true,
        learn_rules: learnRules,
      })
      setUploadBanner(`Approved ${res.approved_count} high-confidence transactions into your ledger.`)
      await loadQueue()
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk approve failed')
    } finally {
      setBulkBusy(false)
    }
  }

  const handleRescore = async () => {
    setBulkBusy(true)
    try {
      const res = await api.rescorePending()
      setUploadBanner(`Re-scored ${res.rescored} pending transactions using your latest history and rules.`)
      setDrafts({})
      await loadQueue()
    } finally {
      setBulkBusy(false)
    }
  }

  const handleCancelBatch = async (batch: ImportBatch) => {
    const unapprovedTotal = batch.pending_count + batch.skipped_count
    const msg =
      batch.approved_count > 0
        ? `Cancel remaining ${unapprovedTotal} unapproved row(s) from "${batch.filename}"? Your ${batch.approved_count} already-approved transaction(s) will stay in your ledger.`
        : `Cancel import "${batch.filename}"? This will discard all ${unapprovedTotal} unapproved transaction(s) from this file and nothing will be added to your ledger.`
    if (!confirm(msg)) return

    setBulkBusy(true)
    setError('')
    try {
      const res = await api.cancelBatch(batch.id)
      if (selectedBatchId === batch.id) {
        setSelectedBatchId(undefined)
      }
      setUploadBanner(`Cancelled import "${batch.filename}" (${res.removed_count} unapproved row(s) discarded).`)
      await loadQueue()
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel import')
    } finally {
      setBulkBusy(false)
    }
  }

  const inProgressBatches = batches.filter((b) => b.pending_count > 0 || (b.skipped_count > 0 && b.approved_count === 0))

  const visibleItems = (queueData?.items || []).filter((item) => {
    if (tab === 'needs_attention') {
      return item.confidence_level !== 'high' || item.is_duplicate || item.is_likely_transfer
    }
    return true
  })

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Import &amp; Review Queue</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Upload Capital One, Relay, or any bank CSV — review offline category proposals, rename, split, and approve.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowUpload((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5 text-teal-700" />
            {showUpload ? 'Hide Uploader' : 'Upload Statement CSV'}
          </button>

          {visibleItems.some((it) => it.status === 'pending') && (
            <button
              type="button"
              onClick={() => {
                setCardStartIndex(0)
                setCardModalOpen(true)
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-slate-800"
            >
              <Layers className="h-3.5 w-3.5" />
              Review as Cards ({visibleItems.filter((it) => it.status === 'pending').length})
            </button>
          )}

          {queueData && queueData.counts.high_ready > 0 && (
            <button
              type="button"
              disabled={bulkBusy}
              onClick={handleBulkApproveHigh}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" />
              Approve {queueData.counts.high_ready} High-Confidence
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {uploadBanner && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          <span>{uploadBanner}</span>
          <button type="button" onClick={() => setUploadBanner('')}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Statement CSV Upload Card */}
      {showUpload && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs">
          {!preview ? (
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragActive(true)
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragActive(false)
                const file = e.dataTransfer.files?.[0]
                if (file) handleFilePicked(file)
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
                dragActive
                  ? 'border-teal-500 bg-teal-50/60'
                  : 'border-slate-200 bg-slate-50/60 hover:border-teal-400 hover:bg-slate-50'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-teal-700 shadow-xs ring-1 ring-slate-200">
                <FileSpreadsheet className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-800">
                Drop a bank statement CSV here, or click to browse
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Auto-detects Capital One (Card &amp; Bank), Relay Business Checking, and generic CSV exports
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) handleFilePicked(file)
                  e.target.value = ''
                }}
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{selectedFile?.name}</span>
                    <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                      {institutionLabel(preview.detected_institution)}
                    </span>
                    <span className="text-xs text-slate-400">{preview.total_rows} rows detected</span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Confirm the account name and column mapping, then import into the review queue.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null)
                      setPreview(null)
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={handleImport}
                    className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
                  >
                    {uploading ? 'Analyzing & Importing...' : `Import ${preview.total_rows} Rows`}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-4">
                <div className="w-64">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Account Label</label>
                  <input
                    type="text"
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    placeholder="e.g., Capital One Quicksilver"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setShowMapper((s) => !s)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Column Mapping
                  {showMapper ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
              </div>

              {showMapper && mapping && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-3 lg:grid-cols-6">
                  <MapSelect
                    label="Date Column"
                    headers={preview.headers}
                    value={mapping.date_col}
                    onChange={(v) => setMapping({ ...mapping, date_col: v })}
                  />
                  <MapSelect
                    label="Description"
                    headers={preview.headers}
                    value={mapping.description_col}
                    onChange={(v) => setMapping({ ...mapping, description_col: v })}
                  />
                  <MapSelect
                    label="Amount (single)"
                    headers={preview.headers}
                    value={mapping.amount_col || ''}
                    allowEmpty
                    onChange={(v) => setMapping({ ...mapping, amount_col: v || null })}
                  />
                  <MapSelect
                    label="Debit Column"
                    headers={preview.headers}
                    value={mapping.debit_col || ''}
                    allowEmpty
                    onChange={(v) => setMapping({ ...mapping, debit_col: v || null })}
                  />
                  <MapSelect
                    label="Credit Column"
                    headers={preview.headers}
                    value={mapping.credit_col || ''}
                    allowEmpty
                    onChange={(v) => setMapping({ ...mapping, credit_col: v || null })}
                  />
                  <div className="flex flex-col justify-end">
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={mapping.invert_sign}
                        onChange={(e) => setMapping({ ...mapping, invert_sign: e.target.checked })}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      Flip +/- sign
                    </label>
                  </div>
                </div>
              )}

              {/* Preview Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500">
                    <tr>
                      {preview.headers.slice(0, 7).map((h) => (
                        <th key={h} className="px-3 py-2">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.sample_rows.slice(0, 4).map((r, idx) => (
                      <tr key={idx}>
                        {preview.headers.slice(0, 7).map((h) => (
                          <td key={h} className="max-w-[200px] truncate px-3 py-2 text-slate-600">
                            {r[h]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* In-Progress Imports Bar */}
      {inProgressBatches.length > 0 && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              In-Progress {inProgressBatches.length === 1 ? 'Import' : `Imports (${inProgressBatches.length})`}
            </span>
            {selectedBatchId !== undefined && inProgressBatches.length > 1 && (
              <button
                type="button"
                onClick={() => setSelectedBatchId(undefined)}
                className="text-xs font-medium text-teal-700 hover:text-teal-800"
              >
                Show all imports
              </button>
            )}
          </div>
          <div className="space-y-2">
            {inProgressBatches.map((batch) => {
              const isSelected = selectedBatchId === batch.id
              return (
                <div
                  key={batch.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                    isSelected
                      ? 'border-teal-300 bg-teal-50/50'
                      : 'border-slate-200/80 bg-slate-50/60 hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedBatchId(isSelected ? undefined : batch.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-teal-700" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-slate-900">{batch.filename}</span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
                          {batch.account_label || institutionLabel(batch.institution)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span className="tabular-nums font-medium text-teal-700">{batch.pending_count} pending</span>
                        {batch.approved_count > 0 && (
                          <span className="tabular-nums text-emerald-700">&bull; {batch.approved_count} approved</span>
                        )}
                        {batch.skipped_count > 0 && (
                          <span className="tabular-nums text-slate-400">&bull; {batch.skipped_count} skipped</span>
                        )}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleCancelBatch(batch)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel Import
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Queue Controls & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(
            [
              { key: 'pending', label: 'All Pending', count: queueData?.counts.pending ?? 0 },
              { key: 'needs_attention', label: 'Needs Review', count: (queueData?.counts.pending ?? 0) - (queueData?.counts.high_ready ?? 0) },
              { key: 'high', label: 'High Confidence', count: queueData?.counts.high_ready ?? 0 },
              { key: 'flagged', label: 'Flagged', count: queueData?.counts.flagged ?? 0 },
              { key: 'skipped', label: 'Skipped', count: queueData?.counts.skipped ?? 0 },
            ] as { key: QueueTab; label: string; count: number }[]
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === t.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`tabular-nums rounded-full px-1.5 py-0.2 text-[10px] ${
                  tab === t.key ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {batches.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={selectedBatchId ?? ''}
                onChange={(e) => setSelectedBatchId(e.target.value ? Number(e.target.value) : undefined)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
              >
                <option value="">All uploaded statements</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.filename} ({b.pending_count} pending)
                  </option>
                ))}
              </select>
              {selectedBatchId && (
                <button
                  type="button"
                  title="Delete this uploaded batch"
                  onClick={async () => {
                    if (!confirm('Delete this uploaded batch and its pending rows? Already approved transactions remain in your ledger.')) return
                    await api.deleteBatch(selectedBatchId)
                    setSelectedBatchId(undefined)
                    await loadQueue()
                    onDataChanged()
                  }}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={learnRules}
              onChange={(e) => setLearnRules(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            Auto-learn rules on approve
          </label>

          <button
            type="button"
            disabled={bulkBusy}
            onClick={handleRescore}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${bulkBusy ? 'animate-spin' : ''}`} />
            Re-score
          </button>
        </div>
      </div>

      {/* Review List */}
      <div className="rounded-2xl border border-slate-200/90 bg-white shadow-xs">
        {visibleItems.length > 0 ? (
          <div className="divide-y divide-slate-100">
            {visibleItems.map((item, idx) => {
              const draft = getDraft(item)
              const isBusy = busyId === item.id

              return (
                <div
                  key={item.id}
                  className={`grid grid-cols-12 items-center gap-3 px-5 py-3.5 transition hover:bg-slate-50/70 ${
                    item.is_duplicate || item.is_likely_transfer ? 'bg-amber-50/25' : ''
                  }`}
                >
                  {/* Date & Account */}
                  <div className="col-span-2">
                    <div className="tabular-nums text-xs font-medium text-slate-800">{formatShortDate(item.date)}</div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">{item.account}</div>
                  </div>

                  {/* Editable Name + Raw Description */}
                  <div className="col-span-4 space-y-1">
                    <input
                      type="text"
                      value={draft.name}
                      onChange={(e) => setDraft(item, { name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && item.status === 'pending') {
                          e.preventDefault()
                          handleApprove(item)
                        }
                      }}
                      className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-medium text-slate-900 transition hover:border-slate-200 hover:bg-white focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 px-2">
                      <span className="max-w-[260px] truncate font-mono text-[10px] text-slate-400" title={item.raw_description}>
                        {item.raw_description}
                      </span>
                      {item.is_duplicate && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          Possible Duplicate
                        </span>
                      )}
                      {item.is_likely_transfer && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          <ArrowLeftRight className="h-2.5 w-2.5" />
                          {item.transfer_reason || 'Likely Transfer'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Proposed Category + Confidence */}
                  <div className="col-span-3 space-y-1">
                    <CategoryPicker
                      categories={categories}
                      value={draft.category}
                      onChange={(cat) => setDraft(item, { category: cat })}
                      compact
                    />
                    <div className="flex items-center gap-1.5">
                      <ConfidenceBadge level={item.confidence_level} confidence={item.confidence} />
                      <span className="truncate text-[10px] text-slate-400" title={item.reason}>
                        {item.reason}
                      </span>
                    </div>
                  </div>

                  {/* Amount */}
                  <div className="col-span-1 text-right">
                    <span
                      className={`tabular-nums text-sm font-semibold ${
                        item.amount < 0 ? 'text-emerald-600' : 'text-slate-900'
                      }`}
                    >
                      {formatCurrency(item.amount)}
                    </span>
                  </div>

                  {/* Actions */}
                  <div className="col-span-2 flex items-center justify-end gap-1.5">
                    {item.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleApprove(item)}
                          title="Approve (or press Enter in name field)"
                          className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:opacity-40"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setCardStartIndex(idx)
                            setCardModalOpen(true)
                          }}
                          title="Review as pop-up card"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                        >
                          <Layers className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setSplittingItem(item)}
                          title="Split across categories"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                        >
                          <Scissors className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleSkip(item)}
                          title="Skip / Ignore"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRestore(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restore
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="px-6 py-16 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
              <CheckCheck className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">
              {loading ? 'Loading queue...' : tab === 'skipped' ? 'No skipped items' : 'Review queue is all clear!'}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Upload a Capital One or Relay CSV statement whenever you are ready to categorize new transactions.
            </p>
            {!showUpload && (
              <button
                type="button"
                onClick={() => setShowUpload(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Statement CSV
              </button>
            )}
          </div>
        )}
      </div>

      {cardModalOpen && (
        <ReviewCardModal
          items={visibleItems.filter((it) => it.status === 'pending')}
          initialIndex={cardStartIndex}
          categories={categories}
          learnRules={learnRules}
          onToggleLearnRules={setLearnRules}
          getDraft={getDraft}
          setDraft={setDraft}
          onApprove={handleApprove}
          onSkip={handleSkip}
          onSplit={(item) => setSplittingItem(item)}
          onClose={() => setCardModalOpen(false)}
          busyId={busyId}
        />
      )}

      {splittingItem && (
        <SplitModal
          title="Split Pending Transaction"
          originalName={getDraft(splittingItem).name}
          originalCategory={getDraft(splittingItem).category}
          originalAmount={splittingItem.amount}
          categories={categories}
          onClose={() => setSplittingItem(null)}
          onConfirm={async (parts) => {
            await api.splitPending(splittingItem.id, parts)
            await loadQueue()
            onDataChanged()
          }}
        />
      )}
    </div>
  )
}

function ConfidenceBadge({ level, confidence }: { level: 'high' | 'medium' | 'low'; confidence: number }) {
  const styles = {
    high: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    medium: 'bg-amber-50 text-amber-700 ring-amber-200',
    low: 'bg-slate-100 text-slate-600 ring-slate-200',
  }[level]

  return (
    <span className={`tabular-nums inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${styles}`}>
      {Math.round(confidence * 100)}%
    </span>
  )
}

function MapSelect({
  label,
  headers,
  value,
  allowEmpty = false,
  onChange,
}: {
  label: string
  headers: string[]
  value: string
  allowEmpty?: boolean
  onChange: (val: string) => void
}) {
  return (
    <div>
      <label className="mb-1 block text-[11px] font-medium text-slate-600">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
      >
        {allowEmpty && <option value="">(None)</option>}
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  HeartPulse,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  SkipForward,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react'
import { api } from '../api'
import { CategoryPicker } from '../components/CategoryPicker'
import { type PendingDraft, ReviewCardModal } from '../components/ReviewCardModal'
import { SplitModal } from '../components/SplitModal'
import type { Category, ColumnMapping, CsvPreview, ImportBatch, PendingResponse, PendingTransaction } from '../types'
import { formatCurrency, formatShortDate, institutionLabel } from '../utils'

interface ReviewQueuePageProps {
  categories: Category[]
  onDataChanged: () => void
}

type QueueTab = 'pending' | 'needs_attention' | 'high' | 'flagged' | 'skipped'

interface QueuedCsvFile {
  id: string
  file: File
  preview: CsvPreview
  accountLabel: string
  mapping: ColumnMapping
  showMapper: boolean
}

export function ReviewQueuePage({ categories, onDataChanged }: ReviewQueuePageProps) {
  const [queueData, setQueueData] = useState<PendingResponse | null>(null)
  const [batches, setBatches] = useState<ImportBatch[]>([])
  const [selectedBatchId, setSelectedBatchId] = useState<number | undefined>(undefined)
  const [tab, setTab] = useState<QueueTab>('pending')
  const [loading, setLoading] = useState(true)
  const [showUpload, setShowUpload] = useState(true)

  // Multi-CSV upload / preview state
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragActive, setDragActive] = useState(false)
  const [queuedFiles, setQueuedFiles] = useState<QueuedCsvFile[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadBanner, setUploadBanner] = useState('')
  const [error, setError] = useState('')

  // Inline draft edits per pending row ID
  const [drafts, setDrafts] = useState<Record<number, PendingDraft>>({})
  const [learnRules, setLearnRules] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [splittingItem, setSplittingItem] = useState<PendingTransaction | null>(null)
  const [cardModalOpen, setCardModalOpen] = useState(false)
  const [cardStartIndex, setCardStartIndex] = useState(0)

  const loadQueue = async (overrideBatchId?: number | null, overrideTab?: QueueTab) => {
    const effectiveBatch = overrideBatchId === null ? undefined : (overrideBatchId ?? selectedBatchId)
    const effectiveTab = overrideTab ?? tab
    setLoading(true)
    try {
      const statusParam = effectiveTab === 'skipped' ? 'skipped' : 'pending'
      const [pendingRes, batchesRes] = await Promise.all([
        api.getPending({
          batch_id: effectiveBatch,
          status: statusParam,
          confidence_level: effectiveTab === 'high' ? 'high' : undefined,
          flagged_only: effectiveTab === 'flagged',
        }),
        api.getBatches(),
      ])
      setQueueData(pendingRes)
      setBatches(batchesRes)
      if (pendingRes.counts.pending > 0 && queuedFiles.length === 0) {
        setShowUpload(false)
      }
      return pendingRes
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load review queue')
      return null
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadQueue()
  }, [tab, selectedBatchId])

  const handleFilesPicked = async (filesList: File[]) => {
    if (filesList.length === 0) return
    setError('')
    setUploadBanner('')

    const csvFiles = filesList.filter((f) => f.name.toLowerCase().endsWith('.csv') || f.type.includes('csv') || f.type === 'text/plain')
    if (csvFiles.length === 0) {
      setError('Please select one or more .csv bank statement files.')
      return
    }

    const added: QueuedCsvFile[] = []
    const errors: string[] = []

    for (const file of csvFiles) {
      try {
        const prev = await api.previewCsv(file)
        added.push({
          id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          preview: prev,
          accountLabel: institutionLabel(prev.detected_institution).split(' (')[0],
          mapping: prev.suggested_mapping,
          showMapper: prev.detected_institution === 'generic',
        })
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : 'Could not parse CSV'}`)
      }
    }

    if (added.length > 0) {
      setQueuedFiles((prev) => [...prev, ...added])
    }
    if (errors.length > 0) {
      setError(errors.join(' | '))
    }
  }

  const updateQueuedFile = (id: string, patch: Partial<QueuedCsvFile>) => {
    setQueuedFiles((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)))
  }

  const removeQueuedFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((q) => q.id !== id))
  }

  const handleImport = async () => {
    if (queuedFiles.length === 0) return
    setUploading(true)
    setError('')
    try {
      let totalImported = 0
      const uploadedNames: string[] = []
      const batchIds: number[] = []

      for (const q of queuedFiles) {
        const res = await api.uploadCsv(q.file, q.accountLabel, q.mapping)
        totalImported += res.total_imported
        uploadedNames.push(res.filename)
        batchIds.push(res.batch_id)
      }

      setUploadBanner(`Imported ${totalImported} rows from ${uploadedNames.join(', ')}.`)
      setQueuedFiles([])

      const nextBatchId = batchIds.length === 1 ? batchIds[0] : undefined
      setSelectedBatchId(nextBatchId)
      setTab('pending')
      setShowUpload(false)

      const refreshed = await loadQueue(nextBatchId ?? null, 'pending')
      onDataChanged()

      // Launch directly into Card Review right after importing
      if (refreshed && refreshed.items.some((it) => it.status === 'pending')) {
        setCardStartIndex(0)
        setCardModalOpen(true)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setUploading(false)
    }
  }

  const getDraft = (item: PendingTransaction): PendingDraft =>
    drafts[item.id] || {
      name: item.proposed_name,
      category: item.proposed_category,
      notes: '',
      is_hsa_eligible: item.is_hsa_eligible,
    }

  const setDraft = (item: PendingTransaction, patch: Partial<PendingDraft>) => {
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
        is_hsa_eligible: d.is_hsa_eligible,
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
      await loadQueue(selectedBatchId === batch.id ? null : undefined)
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel import')
    } finally {
      setBulkBusy(false)
    }
  }

  const handleCancelAllBatches = async () => {
    const totalUnapproved = inProgressBatches.reduce((sum, b) => sum + b.pending_count + b.skipped_count, 0)
    const msg = `Cancel all ${inProgressBatches.length} in-progress imports? This will discard ${totalUnapproved} unapproved transaction(s). Any already-approved ledger transactions will stay intact.`
    if (!confirm(msg)) return

    setBulkBusy(true)
    setError('')
    try {
      const res = await api.cancelAllBatches()
      setSelectedBatchId(undefined)
      setUploadBanner(
        `Cancelled all in-progress imports (${res.removed_count} unapproved row(s) discarded across ${inProgressBatches.length} file(s)).`,
      )
      await loadQueue(null)
      onDataChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel imports')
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

  const totalQueuedRows = queuedFiles.reduce((sum, q) => sum + q.preview.total_rows, 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Import &amp; Review Queue</h1>
          <p className="mt-0.5 text-sm text-slate-500">Upload bank CSV(s) to add transactions.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowUpload((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5 text-teal-700" />
            {showUpload ? 'Hide Uploader' : 'Upload Statement CSV(s)'}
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
          <span className="break-all">{error}</span>
          <button type="button" onClick={() => setError('')}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {uploadBanner && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          <span className="break-all">{uploadBanner}</span>
          <button type="button" onClick={() => setUploadBanner('')} className="shrink-0">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Statement CSV Upload Card (supports single or multiple CSVs) */}
      {showUpload && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || [])
              if (files.length > 0) void handleFilesPicked(files)
              e.target.value = ''
            }}
          />

          {queuedFiles.length === 0 ? (
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragActive(true)
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragActive(false)
                const files = Array.from(e.dataTransfer.files || [])
                if (files.length > 0) void handleFilesPicked(files)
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
                Drop one or more bank CSV files here, or click to browse
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Auto-detects Capital One, Relay, and generic CSV exports
              </p>
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragActive(true)
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragActive(false)
                const files = Array.from(e.dataTransfer.files || [])
                if (files.length > 0) void handleFilesPicked(files)
              }}
              className={`space-y-4 rounded-xl transition ${dragActive ? 'ring-2 ring-teal-500 ring-offset-4' : ''}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {queuedFiles.length === 1
                      ? '1 file ready to import'
                      : `${queuedFiles.length} files ready to import`}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {totalQueuedRows} total rows detected &bull; Card Review will open automatically after import
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add More CSVs
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueuedFiles([])}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={handleImport}
                    className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
                  >
                    {uploading
                      ? 'Importing...'
                      : queuedFiles.length === 1
                        ? `Import ${totalQueuedRows} Rows`
                        : `Import ${totalQueuedRows} Rows (${queuedFiles.length} Files)`}
                  </button>
                </div>
              </div>

              {/* Queued Files List */}
              <div className="space-y-3">
                {queuedFiles.map((q) => (
                  <div key={q.id} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-all text-sm font-semibold text-slate-900">{q.file.name}</span>
                          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                            {institutionLabel(q.preview.detected_institution)}
                          </span>
                          <span className="tabular-nums text-xs text-slate-500">{q.preview.total_rows} rows</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeQueuedFile(q.id)}
                        title="Remove file"
                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-end gap-3">
                      <div className="w-64">
                        <label className="mb-1 block text-[11px] font-medium text-slate-600">Account Label</label>
                        <input
                          type="text"
                          value={q.accountLabel}
                          onChange={(e) => updateQueuedFile(q.id, { accountLabel: e.target.value })}
                          placeholder="e.g., Capital One Card"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => updateQueuedFile(q.id, { showMapper: !q.showMapper })}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Column Mapping
                        {q.showMapper ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    {q.showMapper && (
                      <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:grid-cols-3 lg:grid-cols-7">
                        <MapSelect
                          label="Date Column"
                          headers={q.preview.headers}
                          value={q.mapping.date_col}
                          onChange={(v) => updateQueuedFile(q.id, { mapping: { ...q.mapping, date_col: v } })}
                        />
                        <MapSelect
                          label="Description"
                          headers={q.preview.headers}
                          value={q.mapping.description_col}
                          onChange={(v) => updateQueuedFile(q.id, { mapping: { ...q.mapping, description_col: v } })}
                        />
                        <MapSelect
                          label="Account #"
                          headers={q.preview.headers}
                          value={q.mapping.account_number_col || ''}
                          allowEmpty
                          onChange={(v) =>
                            updateQueuedFile(q.id, { mapping: { ...q.mapping, account_number_col: v || null } })
                          }
                        />
                        <MapSelect
                          label="Amount (single)"
                          headers={q.preview.headers}
                          value={q.mapping.amount_col || ''}
                          allowEmpty
                          onChange={(v) => updateQueuedFile(q.id, { mapping: { ...q.mapping, amount_col: v || null } })}
                        />
                        <MapSelect
                          label="Debit Column"
                          headers={q.preview.headers}
                          value={q.mapping.debit_col || ''}
                          allowEmpty
                          onChange={(v) => updateQueuedFile(q.id, { mapping: { ...q.mapping, debit_col: v || null } })}
                        />
                        <MapSelect
                          label="Credit Column"
                          headers={q.preview.headers}
                          value={q.mapping.credit_col || ''}
                          allowEmpty
                          onChange={(v) => updateQueuedFile(q.id, { mapping: { ...q.mapping, credit_col: v || null } })}
                        />
                        <div className="flex flex-col justify-end">
                          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={q.mapping.invert_sign}
                              onChange={(e) =>
                                updateQueuedFile(q.id, { mapping: { ...q.mapping, invert_sign: e.target.checked } })
                              }
                              className="rounded border-slate-300 text-teal-700"
                            />
                            Flip +/- sign
                          </label>
                        </div>
                      </div>
                    )}

                    {/* Sample preview (first 3 rows for single file, or when mapper is open) */}
                    {(queuedFiles.length === 1 || q.showMapper) && (
                      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500">
                            <tr>
                              {q.preview.headers.slice(0, 7).map((h) => (
                                <th key={h} className="px-3 py-1.5">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {q.preview.sample_rows.slice(0, 3).map((r, idx) => (
                              <tr key={idx}>
                                {q.preview.headers.slice(0, 7).map((h) => (
                                  <td key={h} className="max-w-[200px] truncate px-3 py-1.5 text-slate-600">
                                    {r[h]}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* In-Progress Imports Bar */}
      {inProgressBatches.length > 0 && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              In-Progress {inProgressBatches.length === 1 ? 'Import' : `Imports (${inProgressBatches.length})`}
            </span>
            <div className="flex items-center gap-2">
              {selectedBatchId !== undefined && inProgressBatches.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedBatchId(undefined)}
                  className="text-xs font-medium text-teal-700 hover:text-teal-800"
                >
                  Show all imports
                </button>
              )}
              {inProgressBatches.length > 1 && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleCancelAllBatches}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Cancel All Imports ({inProgressBatches.length})
                </button>
              )}
            </div>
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
                        <span className="break-all text-sm font-semibold text-slate-900">{batch.filename}</span>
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
              {
                key: 'needs_attention',
                label: 'Needs Review',
                count: (queueData?.counts.pending ?? 0) - (queueData?.counts.high_ready ?? 0),
              },
              { key: 'high', label: 'High Confidence', count: queueData?.counts.high_ready ?? 0 },
              { key: 'flagged', label: 'Recommend Skip', count: queueData?.counts.flagged ?? 0 },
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
                    if (
                      !confirm(
                        'Delete this uploaded batch and its pending rows? Already approved transactions remain in your ledger.',
                      )
                    ) {
                      return
                    }
                    await api.deleteBatch(selectedBatchId)
                    setSelectedBatchId(undefined)
                    await loadQueue(null)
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
              const recommendSkip = item.is_duplicate || item.is_likely_transfer

              return (
                <div
                  key={item.id}
                  className={`grid grid-cols-12 items-center gap-3 px-5 py-3.5 transition hover:bg-slate-50/70 ${
                    recommendSkip ? 'bg-amber-50/35' : ''
                  }`}
                >
                  {/* Date & Account */}
                  <div className="col-span-2">
                    <div className="tabular-nums text-xs font-medium text-slate-800">{formatShortDate(item.date)}</div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                      {item.account}
                      {item.account_number ? ` · ${item.account_number}` : ''}
                    </div>
                  </div>

                  {/* Editable Name + Skip Recommendations (raw bank string stays hidden in DB) */}
                  <div className="col-span-4 space-y-1">
                    <input
                      type="text"
                      value={draft.name}
                      onChange={(e) => setDraft(item, { name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && item.status === 'pending') {
                          e.preventDefault()
                          if (recommendSkip) {
                            void handleSkip(item)
                          } else {
                            void handleApprove(item)
                          }
                        }
                      }}
                      className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-medium text-slate-900 transition hover:border-slate-200 hover:bg-white focus:border-teal-600 focus:bg-white focus:outline-none"
                    />
                    {recommendSkip && (
                      <div className="flex flex-wrap items-center gap-1.5 px-2">
                        {item.is_duplicate && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            Recommend Skip: Duplicate
                          </span>
                        )}
                        {item.is_likely_transfer && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            <ArrowLeftRight className="h-2.5 w-2.5" />
                            Recommend Skip: {item.transfer_reason || 'Likely Transfer'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Proposed Category + Confidence */}
                  <div className={`col-span-3 space-y-1 ${recommendSkip ? 'opacity-70' : ''}`}>
                    <CategoryPicker
                      categories={categories}
                      value={draft.category}
                      onChange={(cat) => setDraft(item, { category: cat })}
                      compact
                    />
                    {!recommendSkip && (
                      <div className="flex items-center gap-1.5">
                        <ConfidenceBadge level={item.confidence_level} confidence={item.confidence} />
                        <span className="truncate text-[10px] text-slate-400" title={item.reason}>
                          {item.reason}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Amount + HSA pill */}
                  <div className="col-span-1 text-right">
                    <span
                      className={`tabular-nums text-sm font-semibold ${
                        item.amount < 0 ? 'text-emerald-600' : 'text-slate-900'
                      }`}
                    >
                      {formatCurrency(item.amount)}
                    </span>
                    {item.status === 'pending' && (
                      <div className="mt-0.5 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setDraft(item, { is_hsa_eligible: !draft.is_hsa_eligible })}
                          title="Toggle HSA Eligible"
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                            draft.is_hsa_eligible
                              ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-300'
                              : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
                          }`}
                        >
                          <HeartPulse className="h-2.5 w-2.5" />
                          HSA
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="col-span-2 flex items-center justify-end gap-1.5">
                    {item.status === 'pending' ? (
                      <>
                        {recommendSkip ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSkip(item)}
                            title="Recommended: Skip (or press Enter)"
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-40"
                          >
                            <SkipForward className="h-3.5 w-3.5" />
                            Skip
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleApprove(item)}
                            title="Approve (or press Enter)"
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:opacity-40"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve
                          </button>
                        )}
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
                        {recommendSkip ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleApprove(item)}
                            title="Approve anyway"
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-400 transition hover:border-teal-200 hover:bg-teal-50 hover:text-teal-700"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSkip(item)}
                            title="Skip / Ignore"
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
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
              Upload one or more bank CSV files whenever you are ready to categorize new transactions.
            </p>
            {!showUpload && (
              <button
                type="button"
                onClick={() => setShowUpload(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Statement CSV(s)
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
          onBulkSkipFlagged={async () => {
            const res = await api.bulkSkip({ batch_id: selectedBatchId, flagged_only: true })
            await loadQueue()
            onDataChanged()
            return res.skipped_count
          }}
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
    <span
      className={`tabular-nums inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${styles}`}
    >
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

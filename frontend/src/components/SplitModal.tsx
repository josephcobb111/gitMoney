import { useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import type { Category } from '../types'
import { formatCurrency } from '../utils'
import { CategoryPicker } from './CategoryPicker'

interface SplitModalProps {
  title: string
  originalName: string
  originalCategory: string
  originalAmount: number
  categories: Category[]
  onClose: () => void
  onConfirm: (parts: { name: string; category: string; amount: number; is_hsa_eligible: boolean }[]) => Promise<void>
}

interface DraftPart {
  name: string
  category: string
  amount: string
  is_hsa_eligible: boolean
}

export function SplitModal({
  title,
  originalName,
  originalCategory,
  originalAmount,
  categories,
  onClose,
  onConfirm,
}: SplitModalProps) {
  const half = (originalAmount / 2).toFixed(2)
  const remainder = (originalAmount - parseFloat(half)).toFixed(2)
  const [parts, setParts] = useState<DraftPart[]>([
    { name: `${originalName} (1)`, category: originalCategory, amount: half, is_hsa_eligible: false },
    { name: `${originalName} (2)`, category: categories[0]?.name || originalCategory, amount: remainder, is_hsa_eligible: false },
  ])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const allocated = parts.reduce((acc, p) => acc + (parseFloat(p.amount) || 0), 0)
  const diff = Math.round((originalAmount - allocated) * 100) / 100

  const updatePart = (idx: number, patch: Partial<DraftPart>) => {
    setParts((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)))
  }

  const addPart = () => {
    setParts((prev) => [
      ...prev,
      {
        name: originalName,
        category: categories[0]?.name || originalCategory,
        amount: diff > 0 ? diff.toFixed(2) : '0.00',
        is_hsa_eligible: false,
      },
    ])
  }

  const removePart = (idx: number) => {
    if (parts.length <= 2) return
    setParts((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (Math.abs(diff) > 0.02) {
      setError(`Split amounts must add up to ${formatCurrency(originalAmount)}.`)
      return
    }
    const parsed = parts.map((p) => ({
      name: p.name.trim() || originalName,
      category: p.category,
      amount: parseFloat(p.amount),
      is_hsa_eligible: p.is_hsa_eligible,
    }))
    if (parsed.some((p) => Number.isNaN(p.amount))) {
      setError('Every split row needs a valid amount.')
      return
    }
    setSaving(true)
    try {
      await onConfirm(parsed)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Split failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            <p className="text-xs text-slate-500">
              Original total: <span className="tabular-nums font-semibold text-slate-800">{formatCurrency(originalAmount)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
          )}

          <div className="space-y-2.5">
            {parts.map((part, idx) => (
              <div key={idx} className="grid grid-cols-12 items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                <div className="col-span-4">
                  <input
                    type="text"
                    value={part.name}
                    onChange={(e) => updatePart(idx, { name: e.target.value })}
                    placeholder="Item description"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div className="col-span-4">
                  <CategoryPicker
                    categories={categories}
                    value={part.category}
                    onChange={(cat) => updatePart(idx, { category: cat })}
                    compact
                  />
                </div>
                <div className="col-span-2">
                  <input
                    type="number"
                    step="0.01"
                    value={part.amount}
                    onChange={(e) => updatePart(idx, { amount: e.target.value })}
                    className="tabular-nums w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div className="col-span-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => updatePart(idx, { is_hsa_eligible: !part.is_hsa_eligible })}
                    title="Mark split part as HSA eligible"
                    className={`rounded-md px-1.5 py-1 text-[10px] font-bold transition ${
                      part.is_hsa_eligible
                        ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-300'
                        : 'bg-white text-slate-400 ring-1 ring-slate-200 hover:text-slate-600'
                    }`}
                  >
                    HSA
                  </button>
                </div>
                <div className="col-span-1 flex justify-end">
                  <button
                    type="button"
                    disabled={parts.length <= 2}
                    onClick={() => removePart(idx)}
                    className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={addPart}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add split line
            </button>
            <div className="text-xs">
              Remaining:{' '}
              <span
                className={`tabular-nums font-semibold ${
                  Math.abs(diff) <= 0.02 ? 'text-emerald-600' : 'text-rose-600'
                }`}
              >
                {formatCurrency(diff)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || Math.abs(diff) > 0.02}
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-50"
            >
              {saving ? 'Splitting...' : 'Confirm Split'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

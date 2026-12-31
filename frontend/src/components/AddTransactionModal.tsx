import { useState } from 'react'
import { HeartPulse, X } from 'lucide-react'
import { api } from '../api'
import type { Category } from '../types'
import { todayIso } from '../utils'
import { CategoryPicker } from './CategoryPicker'

interface AddTransactionModalProps {
  categories: Category[]
  onClose: () => void
  onCreated: () => void
}

const ACCOUNT_PRESETS = ['Manual', 'Venmo', 'CashApp', 'Capital One', 'Relay', 'Cash']

export function AddTransactionModal({ categories, onClose, onCreated }: AddTransactionModalProps) {
  const [name, setName] = useState('')
  const [date, setDate] = useState(todayIso())
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState(categories[0]?.name || 'Food')
  const [account, setAccount] = useState('Venmo')
  const [notes, setNotes] = useState('')
  const [isHsaEligible, setIsHsaEligible] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const num = parseFloat(amount)
    if (!name.trim()) {
      setError('Please enter a transaction name.')
      return
    }
    if (Number.isNaN(num)) {
      setError('Please enter a valid numeric amount.')
      return
    }
    if (!category) {
      setError('Please select a category.')
      return
    }

    setSaving(true)
    try {
      await api.createTransaction({
        name: name.trim(),
        date,
        category,
        amount: num,
        account: account.trim() || 'Manual',
        notes: notes.trim(),
        is_hsa_eligible: isHsaEligible,
      })
      onCreated()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transaction')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Add Manual Transaction</h2>
            <p className="text-xs text-slate-500">Quick entry for Venmo, CashApp, cash, or one-off items</p>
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

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Transaction Name</label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Venmo - Dinner Split"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Amount ($)</label>
              <input
                type="number"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="45.00"
                className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
              <p className="mt-1 text-[11px] text-slate-400">Use negative for refunds/reimbursements</p>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Category</label>
            <CategoryPicker categories={categories} value={category} onChange={setCategory} />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">Account / Source</label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {ACCOUNT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAccount(preset)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    account === preset
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Notes (optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any extra context..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200/90 bg-slate-50/70 px-3.5 py-2.5">
            <span className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <HeartPulse className={`h-4 w-4 ${isHsaEligible ? 'text-sky-600' : 'text-slate-400'}`} />
              HSA Eligible Expense (track for future reimbursement)
            </span>
            <input
              type="checkbox"
              checked={isHsaEligible}
              onChange={(e) => setIsHsaEligible(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-teal-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Add Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

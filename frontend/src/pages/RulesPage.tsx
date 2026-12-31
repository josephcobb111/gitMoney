import { useEffect, useState } from 'react'
import { Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { api } from '../api'
import { CategoryPicker } from '../components/CategoryPicker'
import type { Category, Rule } from '../types'

interface RulesPageProps {
  categories: Category[]
}

export function RulesPage({ categories }: RulesPageProps) {
  const [rules, setRules] = useState<Rule[]>([])
  const [loading, setLoading] = useState(true)
  const [pattern, setPattern] = useState('')
  const [matchType, setMatchType] = useState<Rule['match_type']>('contains')
  const [category, setCategory] = useState(categories[0]?.name || 'Food')
  const [renameTo, setRenameTo] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  const loadRules = async () => {
    setLoading(true)
    try {
      setRules(await api.getRules())
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRules()
  }, [])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pattern.trim() || !category) return
    setSaving(true)
    try {
      await api.createRule({
        pattern: pattern.trim(),
        match_type: matchType,
        category,
        rename_to: renameTo.trim(),
        priority: 50,
      })
      setPattern('')
      setRenameTo('')
      setNotice('Rule added! Click "Re-score Pending Queue" to apply it to any waiting statement rows.')
      await loadRules()
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: number) => {
    await api.deleteRule(id)
    await loadRules()
  }

  const handleRescore = async () => {
    const res = await api.rescorePending()
    setNotice(`Re-scored ${res.rescored} pending transactions using your updated rules.`)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Categorization Rules</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Explicit rules run first, followed by auto-learned rules and your offline historical ML model.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRescore}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5 text-teal-700" />
          Re-score Pending Queue
        </button>
      </div>

      {notice && (
        <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs text-teal-800">{notice}</div>
      )}

      {/* New Rule Form */}
      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs md:grid-cols-12"
      >
        <div className="md:col-span-3">
          <label className="mb-1 block text-xs font-medium text-slate-700">When description matches</label>
          <input
            type="text"
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            placeholder="e.g., grocery, streaming, electric"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div className="md:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-700">Match Type</label>
          <select
            value={matchType}
            onChange={(e) => setMatchType(e.target.value as Rule['match_type'])}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-teal-600 focus:outline-none"
          >
            <option value="contains">Contains</option>
            <option value="startswith">Starts with</option>
            <option value="exact">Exact match</option>
            <option value="regex">Regex</option>
          </select>
        </div>

        <div className="md:col-span-3">
          <label className="mb-1 block text-xs font-medium text-slate-700">Assign Category</label>
          <CategoryPicker categories={categories} value={category} onChange={setCategory} />
        </div>

        <div className="md:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-700">Clean Name (optional)</label>
          <input
            type="text"
            value={renameTo}
            onChange={(e) => setRenameTo(e.target.value)}
            placeholder="e.g., Corner Market"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div className="flex items-end md:col-span-2">
          <button
            type="submit"
            disabled={saving || !pattern.trim()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Add Rule
          </button>
        </div>
      </form>

      {/* Rules List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-6 py-3">Pattern</th>
              <th className="px-3 py-3">Match</th>
              <th className="px-3 py-3">Category</th>
              <th className="px-3 py-3">Auto-Rename</th>
              <th className="px-3 py-3">Origin</th>
              <th className="px-6 py-3 text-right">Delete</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rules.length > 0 ? (
              rules.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/60">
                  <td className="px-6 py-3 font-mono text-xs font-medium text-slate-900">{r.pattern}</td>
                  <td className="px-3 py-3 text-xs text-slate-500">{r.match_type}</td>
                  <td className="px-3 py-3">
                    <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-800">
                      {r.category}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-600">{r.rename_to || '—'}</td>
                  <td className="px-3 py-3">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        r.is_auto_learned ? 'bg-slate-100 text-slate-600' : 'bg-indigo-50 text-indigo-700'
                      }`}
                    >
                      {r.is_auto_learned ? (
                        <>
                          <Sparkles className="h-3 w-3" />
                          Auto-learned ({r.hit_count})
                        </>
                      ) : (
                        'Manual'
                      )}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleDelete(r.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="px-6 py-12 text-center text-sm text-slate-400">
                  {loading
                    ? 'Loading rules...'
                    : 'No custom rules yet. Add rules above or approve items in the Review Queue to auto-learn.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

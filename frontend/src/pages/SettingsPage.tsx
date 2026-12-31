import { useEffect, useState } from 'react'
import { Check, Download, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { api } from '../api'
import { CategoryPicker } from '../components/CategoryPicker'
import type { AppSettings, Category, FilterToggle } from '../types'
import { formatCurrency } from '../utils'

interface SettingsPageProps {
  categories: Category[]
  toggles: FilterToggle[]
  onDataChanged: () => void
}

export function SettingsPage({ categories, toggles, onDataChanged }: SettingsPageProps) {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [monthlyIncome, setMonthlyIncome] = useState('')
  const [topLimit, setTopLimit] = useState('12')
  const [recentMonths, setRecentMonths] = useState('18')
  const [deferMerchants, setDeferMerchants] = useState('amazon, amzn, instacart, venmo')
  const [accountDefaults, setAccountDefaults] = useState<Record<string, string>>({})
  const [newAcctKey, setNewAcctKey] = useState('')
  const [newAcctCat, setNewAcctCat] = useState(categories[0]?.name || '')
  const [savedNotice, setSavedNotice] = useState('')

  // Export options
  const [exportMode, setExportMode] = useState<'unexported' | 'range' | 'all'>('unexported')
  const [exportStart, setExportStart] = useState('')
  const [exportEnd, setExportEnd] = useState('')
  const [markExported, setMarkExported] = useState(true)

  // New Quick Filter Toggle form
  const [newToggleLabel, setNewToggleLabel] = useState('')
  const [newToggleCat, setNewToggleCat] = useState(categories[0]?.name || '')

  // New Category form
  const [newCatName, setNewCatName] = useState('')
  const [newCatLiving, setNewCatLiving] = useState(true)
  const [newCatBudget, setNewCatBudget] = useState('0')

  // Local budget input drafts keyed by category id
  const [budgetDrafts, setBudgetDrafts] = useState<Record<number, string>>({})

  const loadSettings = async () => {
    const s = await api.getSettings()
    setSettings(s)
    setMonthlyIncome(String(s.monthly_income))
    setTopLimit(String(s.top_categories_limit))
    setRecentMonths(String(s.recent_window_months))
    setDeferMerchants((s.defer_to_other_merchants || []).join(', '))
    setAccountDefaults(s.account_default_categories || {})
  }

  useEffect(() => {
    loadSettings()
  }, [])

  const flash = (msg: string) => {
    setSavedNotice(msg)
    setTimeout(() => setSavedNotice(''), 3500)
  }

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault()
    const parsedDefer = deferMerchants
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
    await api.updateSettings({
      monthly_income: parseFloat(monthlyIncome) || 0,
      top_categories_limit: parseInt(topLimit, 10) || 12,
      recent_window_months: parseInt(recentMonths, 10) || 18,
      defer_to_other_merchants: parsedDefer,
    })
    await loadSettings()
    onDataChanged()
    flash('General settings saved.')
  }

  const handleAddAccountDefault = async (e: React.FormEvent) => {
    e.preventDefault()
    const key = newAcctKey.trim().toLowerCase()
    if (!key || !newAcctCat) return
    const next = { ...accountDefaults, [key]: newAcctCat }
    await api.updateSettings({ account_default_categories: next })
    setNewAcctKey('')
    await loadSettings()
    flash(`Transactions from "${key}" will default to "${newAcctCat}".`)
  }

  const handleRemoveAccountDefault = async (key: string) => {
    const next = { ...accountDefaults }
    delete next[key]
    await api.updateSettings({ account_default_categories: next })
    await loadSettings()
    flash(`Removed default category for "${key}".`)
  }

  const handleAddToggle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newToggleCat) return
    const label = newToggleLabel.trim() || newToggleCat
    await api.createToggle({
      label,
      category_name: newToggleCat,
      default_included: true,
    })
    setNewToggleLabel('')
    onDataChanged()
    flash(`Added quick filter toggle for "${newToggleCat}".`)
  }

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newCatName.trim()) return
    await api.createCategory({
      name: newCatName.trim(),
      is_living_expense: newCatLiving,
      monthly_budget: parseFloat(newCatBudget) || 0,
    })
    setNewCatName('')
    setNewCatBudget('0')
    onDataChanged()
    flash(`Added category "${newCatName.trim()}".`)
  }

  const handleToggleLiving = async (cat: Category) => {
    await api.updateCategory(cat.id, { is_living_expense: !cat.is_living_expense })
    onDataChanged()
  }

  const handleSaveBudget = async (cat: Category) => {
    const raw = budgetDrafts[cat.id]
    if (raw === undefined) return
    const val = parseFloat(raw)
    if (Number.isNaN(val)) return
    await api.updateCategory(cat.id, { monthly_budget: val })
    setBudgetDrafts((prev) => {
      const next = { ...prev }
      delete next[cat.id]
      return next
    })
    onDataChanged()
    flash(`Updated monthly budget for ${cat.name} to ${formatCurrency(val)}.`)
  }

  const handleDownloadCsv = () => {
    const url = api.exportSheetsCsvUrl({
      mode: exportMode,
      start_date: exportMode === 'range' ? exportStart || undefined : undefined,
      end_date: exportMode === 'range' ? exportEnd || undefined : undefined,
      mark_exported: markExported,
    })
    window.location.href = url
    setTimeout(() => {
      loadSettings()
      onDataChanged()
    }, 1000)
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings &amp; Export</h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Export backwards-compatible Google Sheets CSVs, manage quick exclusion toggles, and configure Living Expenses &amp; monthly budgets.
        </p>
      </div>

      {savedNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          <Check className="h-4 w-4" />
          {savedNotice}
        </div>
      )}

      {/* 1. Backwards-Compatible Google Sheets CSV Export */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Google Sheets Compatible CSV Export</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Exports the exact 5 columns (<code className="rounded bg-slate-100 px-1">Timestamp</code>,{' '}
              <code className="rounded bg-slate-100 px-1">Transaction Name</code>,{' '}
              <code className="rounded bg-slate-100 px-1">Date</code>,{' '}
              <code className="rounded bg-slate-100 px-1">Category</code>,{' '}
              <code className="rounded bg-slate-100 px-1">How much did it cost?</code>) formatted to paste straight into your sheet.
            </p>
          </div>
          {settings && (
            <div className="rounded-xl bg-slate-50 px-3.5 py-2 text-right text-xs">
              <div className="font-semibold text-slate-900">
                <span className="tabular-nums text-teal-700">{settings.unexported_count}</span> new unexported rows
              </div>
              <div className="text-[11px] text-slate-400">
                Total ledger: {settings.total_transactions.toLocaleString()} rows
              </div>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Export Scope</label>
            <select
              value={exportMode}
              onChange={(e) => setExportMode(e.target.value as 'unexported' | 'range' | 'all')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-teal-600 focus:outline-none"
            >
              <option value="unexported">Only new since last export ({settings?.unexported_count ?? 0})</option>
              <option value="range">Custom date range</option>
              <option value="all">All transactions ({settings?.total_transactions ?? 0})</option>
            </select>
          </div>

          {exportMode === 'range' && (
            <div className="flex items-center gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Start Date</label>
                <input
                  type="date"
                  value={exportStart}
                  onChange={(e) => setExportStart(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">End Date</label>
                <input
                  type="date"
                  value={exportEnd}
                  onChange={(e) => setExportEnd(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2 py-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={markExported}
              onChange={(e) => setMarkExported(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            Mark exported rows as synced
          </label>

          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800"
          >
            <Download className="h-4 w-4" />
            Download CSV
          </button>
        </div>
      </section>

      {/* 2. Generalized Quick Exclusion Toggles + General Preferences */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs lg:col-span-7">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-teal-700" />
            <h2 className="text-base font-semibold text-slate-900">Quick Exclusion Toggles</h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Add any category here to display a global one-click include/exclude pill across Monthly Spending, Cashflow Analyzer, and Transactions.
          </p>

          <div className="mt-4 space-y-2">
            {toggles.length > 0 ? (
              toggles.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-4 py-2.5"
                >
                  <div>
                    <div className="text-sm font-medium text-slate-900">{t.label}</div>
                    <div className="text-[11px] text-slate-400">Category: {t.category_name}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={t.default_included}
                        onChange={async () => {
                          await api.updateToggle(t.id, { default_included: !t.default_included })
                          onDataChanged()
                        }}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      On by default
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteToggle(t.id)
                        onDataChanged()
                      }}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">
                No quick toggles configured yet.
              </div>
            )}
          </div>

          <form onSubmit={handleAddToggle} className="mt-4 grid grid-cols-12 gap-2">
            <div className="col-span-5">
              <CategoryPicker categories={categories} value={newToggleCat} onChange={setNewToggleCat} compact />
            </div>
            <div className="col-span-4">
              <input
                type="text"
                value={newToggleLabel}
                onChange={(e) => setNewToggleLabel(e.target.value)}
                placeholder="Pill label (optional)"
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="col-span-3">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Toggle
              </button>
            </div>
          </form>
        </section>

        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-900">Preferences</h2>
          <p className="mt-0.5 text-xs text-slate-500">Tune category picker ranking and monthly reference income.</p>

          <form onSubmit={handleSaveGeneral} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Monthly Take-Home Income ($)</label>
              <input
                type="number"
                step="0.01"
                value={monthlyIncome}
                onChange={(e) => setMonthlyIncome(e.target.value)}
                className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Top Categories Shown</label>
                <input
                  type="number"
                  min={3}
                  max={50}
                  value={topLimit}
                  onChange={(e) => setTopLimit(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Recency Window (mo)</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={recentMonths}
                  onChange={(e) => setRecentMonths(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Default to &ldquo;Other&rdquo; on First Pass (comma-separated)
              </label>
              <input
                type="text"
                value={deferMerchants}
                onChange={(e) => setDeferMerchants(e.target.value)}
                placeholder="amazon, amzn, instacart, venmo"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Matching merchants default to &ldquo;Other&rdquo; during import so you can circle back in Resolve Other.
              </p>
            </div>
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Save Preferences
            </button>
          </form>

          {/* Account Default Categories */}
          <div className="mt-6 border-t border-slate-100 pt-5">
            <h3 className="text-sm font-semibold text-slate-900">Account Default Categories</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Automatically assign a default category when importing from a specific account (e.g., a dedicated business bank account).
            </p>

            <div className="mt-3 space-y-2">
              {Object.entries(accountDefaults).length > 0 ? (
                Object.entries(accountDefaults).map(([acctKey, catName]) => (
                  <div
                    key={acctKey}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2"
                  >
                    <div className="text-xs">
                      <span className="font-semibold text-slate-800">{acctKey}</span>
                      <span className="mx-1.5 text-slate-400">&rarr;</span>
                      <span className="rounded-full bg-teal-50 px-2 py-0.5 font-medium text-teal-800">{catName}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveAccountDefault(acctKey)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 py-3 text-center text-xs text-slate-400">
                  No account defaults configured.
                </div>
              )}
            </div>

            <form onSubmit={handleAddAccountDefault} className="mt-3 grid grid-cols-12 gap-2">
              <div className="col-span-5">
                <input
                  type="text"
                  value={newAcctKey}
                  onChange={(e) => setNewAcctKey(e.target.value)}
                  placeholder="Account name or # (e.g. relay, 1234)"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="col-span-5">
                <CategoryPicker categories={categories} value={newAcctCat} onChange={setNewAcctCat} compact />
              </div>
              <div className="col-span-2">
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center rounded-lg bg-slate-900 px-2 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Add
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>

      {/* 3. Categories: Living Expenses & Monthly Budgets */}
      <section className="rounded-2xl border border-slate-200/90 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Categories, Living Expenses &amp; Monthly Budgets</h2>
            <p className="text-xs text-slate-500">
              Toggle which categories count toward Annualized Living Expenses and set monthly budget targets.
            </p>
          </div>

          <form onSubmit={handleAddCategory} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="New category name"
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
            />
            <input
              type="number"
              step="0.01"
              value={newCatBudget}
              onChange={(e) => setNewCatBudget(e.target.value)}
              placeholder="Budget $"
              className="tabular-nums w-24 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
            />
            <label className="flex items-center gap-1 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={newCatLiving}
                onChange={(e) => setNewCatLiving(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              Living
            </label>
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </form>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-6 py-2.5">Category</th>
                <th className="px-3 py-2.5 text-center">Count in Living Expenses</th>
                <th className="px-3 py-2.5 text-right">Recent / Total Txs</th>
                <th className="px-6 py-2.5 text-right">Monthly Budget ($)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categories.map((cat) => {
                const draftVal = budgetDrafts[cat.id]
                const isDirty = draftVal !== undefined && parseFloat(draftVal) !== cat.monthly_budget

                return (
                  <tr key={cat.id} className="hover:bg-slate-50/60">
                    <td className="px-6 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: cat.color }} />
                        <span className="font-medium text-slate-900">{cat.name}</span>
                        {cat.is_top && (
                          <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-700">
                            Top
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={cat.is_living_expense}
                        onChange={() => handleToggleLiving(cat)}
                        className="h-4 w-4 cursor-pointer rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                    </td>
                    <td className="tabular-nums px-3 py-2.5 text-right text-xs text-slate-500">
                      {cat.recent_count} / {cat.total_count}
                    </td>
                    <td className="px-6 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <input
                          type="number"
                          step="0.01"
                          value={draftVal ?? String(cat.monthly_budget)}
                          onChange={(e) => setBudgetDrafts((prev) => ({ ...prev, [cat.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveBudget(cat)
                          }}
                          className="tabular-nums w-28 rounded-lg border border-slate-200 px-2.5 py-1 text-right text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                        {isDirty && (
                          <button
                            type="button"
                            onClick={() => handleSaveBudget(cat)}
                            className="rounded-lg bg-teal-700 px-2 py-1 text-xs font-semibold text-white hover:bg-teal-800"
                          >
                            Save
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

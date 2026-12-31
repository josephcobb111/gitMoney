import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Info } from 'lucide-react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { api } from '../api'
import type { CashflowResponse, DateBounds } from '../types'
import { formatCurrency } from '../utils'

interface CashflowPageProps {
  bounds: DateBounds | null
  excludedCategories: string[]
  refreshKey: number
  onDrillDown: (filters: { category?: string; startDate: string; endDate: string }) => void
}

export function CashflowPage({ bounds, excludedCategories, refreshKey, onDrillDown }: CashflowPageProps) {
  const defaultYear = bounds?.latest_year || new Date().getFullYear()
  const [startDate, setStartDate] = useState(`${defaultYear}-01-01`)
  const [endDate, setEndDate] = useState(`${defaultYear}-12-31`)
  const [initialized, setInitialized] = useState(false)
  const [data, setData] = useState<CashflowResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [showZero, setShowZero] = useState(false)

  useEffect(() => {
    if (bounds && !initialized) {
      setStartDate(`${bounds.latest_year}-01-01`)
      setEndDate(`${bounds.latest_year}-12-31`)
      setInitialized(true)
    }
  }, [bounds, initialized])

  useEffect(() => {
    let active = true
    setLoading(true)
    api
      .getCashflow(startDate, endDate, excludedCategories)
      .then((res) => {
        if (active) setData(res)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [startDate, endDate, excludedCategories.join(','), refreshKey])

  const applyPreset = (preset: 'this_year' | 'last_year' | 'last_90' | 'last_365' | 'all') => {
    const anchorStr = bounds?.max_date || new Date().toISOString().slice(0, 10)
    const [ay, am, ad] = anchorStr.split('-').map(Number)
    const anchor = new Date(ay, am - 1, ad)
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

    if (preset === 'this_year') {
      setStartDate(`${ay}-01-01`)
      setEndDate(`${ay}-12-31`)
    } else if (preset === 'last_year') {
      setStartDate(`${ay - 1}-01-01`)
      setEndDate(`${ay - 1}-12-31`)
    } else if (preset === 'last_90') {
      const s = new Date(anchor)
      s.setDate(s.getDate() - 90)
      setStartDate(fmt(s))
      setEndDate(anchorStr)
    } else if (preset === 'last_365') {
      const s = new Date(anchor)
      s.setDate(s.getDate() - 365)
      setStartDate(fmt(s))
      setEndDate(anchorStr)
    } else if (preset === 'all') {
      setStartDate(bounds?.min_date || '2018-01-01')
      setEndDate(anchorStr)
    }
  }

  const visibleCategories = useMemo(() => {
    if (!data) return []
    return showZero ? data.categories : data.categories.filter((c) => c.amount !== 0 || c.tx_count > 0)
  }, [data, showZero])

  const chartData = useMemo(() => {
    const positives = visibleCategories.filter((c) => c.amount > 0)
    if (positives.length <= 8) return positives
    const top = positives.slice(0, 7)
    const restAmt = positives.slice(7).reduce((s, c) => s + c.amount, 0)
    return [
      ...top,
      {
        category: 'All Other',
        amount: Math.round(restAmt * 100) / 100,
        color: '#CBD5E1',
        percent_of_spend: data?.total_spend ? Math.round((restAmt / data.total_spend) * 10000) / 100 : 0,
      },
    ]
  }, [visibleCategories, data?.total_spend])

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Cashflow Analyzer</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Analyze spending across any date range with annualized Living Expenses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
            {[
              { key: 'this_year', label: `${bounds?.latest_year || new Date().getFullYear()}` },
              { key: 'last_year', label: `${(bounds?.latest_year || new Date().getFullYear()) - 1}` },
              { key: 'last_90', label: '90D' },
              { key: 'last_365', label: '12M' },
              { key: 'all', label: 'All Time' },
            ].map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key as 'this_year' | 'last_year' | 'last_90' | 'last_365' | 'all')}
                className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="text-slate-800 focus:outline-none"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="text-slate-800 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Total Spend</div>
          <div className="tabular-nums mt-1.5 text-2xl font-bold text-slate-900">
            {data ? formatCurrency(data.total_spend) : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {data ? `${data.transaction_count.toLocaleString()} transactions over ${data.span_days} days` : ''}
          </div>
        </div>

        <div className="rounded-2xl border border-teal-200/80 bg-teal-50/40 p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-teal-800">
            <span>Living Expenses (Annualized)</span>
            <span title="Exact spreadsheet formula: (Living Expenses in range / days) × 365. Customize included categories in Settings.">
              <Info className="h-3.5 w-3.5 text-teal-600" />
            </span>
          </div>
          <div className="tabular-nums mt-1.5 text-2xl font-bold text-teal-900">
            {data ? formatCurrency(data.living_expenses_annualized) : '—'}
          </div>
          <div className="mt-1 text-xs text-teal-700/80">Annualized run rate (editable in Settings)</div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Living Expenses (Period)</div>
          <div className="tabular-nums mt-1.5 text-2xl font-bold text-slate-900">
            {data ? formatCurrency(data.living_expenses_actual) : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {data && data.total_spend > 0
              ? `${Math.round((data.living_expenses_actual / data.total_spend) * 100)}% of total spend`
              : ''}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Avg. Monthly Spend</div>
          <div className="tabular-nums mt-1.5 text-2xl font-bold text-slate-900">
            {data ? formatCurrency(data.monthly_average) : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-400">Prorated across selected range</div>
        </div>
      </div>

      {/* Chart + Table Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Donut Chart */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-900">Spend Composition</h2>
          <p className="text-xs text-slate-500">Top categories as share of total spend</p>

          <div className="mt-4 h-72">
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={chartData}
                    dataKey="amount"
                    nameKey="category"
                    cx="50%"
                    cy="50%"
                    innerRadius={70}
                    outerRadius={108}
                    paddingAngle={2}
                  >
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} stroke="none" />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: number, name: string) => [formatCurrency(val), name]}
                    contentStyle={{
                      borderRadius: 12,
                      border: '1px solid #E2E8F0',
                      boxShadow: '0 8px 24px rgba(15,23,42,0.08)',
                      fontSize: 12,
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                {loading ? 'Loading chart...' : 'No positive spend in range'}
              </div>
            )}
          </div>

          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
            {chartData.map((item) => (
              <div key={item.category} className="flex items-center justify-between text-xs">
                <span className="flex min-w-0 items-center gap-1.5 truncate text-slate-600">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                  <span className="truncate">{item.category}</span>
                </span>
                <span className="tabular-nums ml-2 font-medium text-slate-800">{item.percent_of_spend}%</span>
              </div>
            ))}
          </div>
        </div>

        {/* Category Breakdown Table */}
        <div className="rounded-2xl border border-slate-200/90 bg-white shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Category Breakdown</h2>
              <p className="text-xs text-slate-500">Click any category to drill into transactions</p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-500">
              <input
                type="checkbox"
                checked={showZero}
                onChange={(e) => setShowZero(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Show $0 categories
            </label>
          </div>

          <div className="max-h-[460px] overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50/95 text-[11px] font-semibold uppercase tracking-wider text-slate-500 backdrop-blur-xs">
                <tr>
                  <th className="px-6 py-2.5">Category</th>
                  <th className="px-3 py-2.5 text-right">Txs</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="px-6 py-2.5 text-right">% of Spend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleCategories.map((cat) => (
                  <tr
                    key={cat.category}
                    onClick={() => onDrillDown({ category: cat.category, startDate, endDate })}
                    className="group cursor-pointer transition hover:bg-slate-50"
                  >
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: cat.color }} />
                        <span className="font-medium text-slate-900">{cat.category}</span>
                        {!cat.is_living_expense && (
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                            Non-living
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="tabular-nums px-3 py-3 text-right text-xs text-slate-500">{cat.tx_count}</td>
                    <td className="tabular-nums px-3 py-3 text-right font-semibold text-slate-900">
                      {formatCurrency(cat.amount)}
                    </td>
                    <td className="px-6 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <span className="tabular-nums text-xs text-slate-600">{cat.percent_of_spend.toFixed(2)}%</span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:text-teal-700" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ArrowUpRight, TrendingUp } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api } from '../api'
import type { MonthlySpendingResponse } from '../types'
import { formatCurrency, formatMonthYear } from '../utils'

interface MonthlySpendingPageProps {
  year: number
  month: number
  onChangeMonth: (year: number, month: number) => void
  excludedCategories: string[]
  refreshKey: number
  onDrillDown: (filters: { category?: string; startDate: string; endDate: string }) => void
}

export function MonthlySpendingPage({
  year,
  month,
  onChangeMonth,
  excludedCategories,
  refreshKey,
  onDrillDown,
}: MonthlySpendingPageProps) {
  const [data, setData] = useState<MonthlySpendingResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    api
      .getMonthlySpending(year, month, excludedCategories, 12)
      .then((res) => {
        if (active) setData(res)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load monthly data')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [year, month, excludedCategories.join(','), refreshKey])

  const stepMonth = (delta: number) => {
    let nextMonth = month + delta
    let nextYear = year
    if (nextMonth < 1) {
      nextMonth = 12
      nextYear -= 1
    } else if (nextMonth > 12) {
      nextMonth = 1
      nextYear += 1
    }
    onChangeMonth(nextYear, nextMonth)
  }

  return (
    <div className="space-y-6">
      {/* Header & Month Picker */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Monthly Spending</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Track monthly actuals against your budget targets and recent spending trajectory.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
          <button
            type="button"
            onClick={() => stepMonth(-1)}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[155px] px-3 text-center text-sm font-semibold text-slate-900">
            {formatMonthYear(year, month)}
          </span>
          <button
            type="button"
            onClick={() => stepMonth(1)}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Spend"
          value={data ? formatCurrency(data.total_actual) : '—'}
          subtext={data ? `${data.categories.reduce((s, c) => s + c.tx_count, 0)} transactions` : ''}
          loading={loading}
        />
        <KpiCard
          label="Monthly Budget"
          value={data ? formatCurrency(data.total_budget) : '—'}
          subtext={
            data && data.monthly_income > 0
              ? `Monthly income: ${formatCurrency(data.monthly_income, false)}`
              : 'Configure targets in Settings'
          }
          loading={loading}
        />
        <KpiCard
          label="Living Expenses"
          value={data ? formatCurrency(data.living_actual) : '—'}
          subtext="Categories marked Living Expense"
          loading={loading}
        />
        <KpiCard
          label={data && data.variance < 0 ? 'Over Budget' : 'Under Budget'}
          value={data ? formatCurrency(Math.abs(data.variance)) : '—'}
          accent={data ? (data.variance >= 0 ? 'emerald' : 'rose') : undefined}
          subtext={
            data && data.total_budget > 0
              ? `${Math.round((data.total_actual / data.total_budget) * 100)}% of monthly budget used`
              : 'Set category budgets to track variance'
          }
          loading={loading}
        />
      </div>

      {/* 12-Month Trend Chart */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <TrendingUp className="h-4 w-4 text-teal-700" />
              12-Month Spending Trend
            </h2>
            <p className="text-xs text-slate-500">Click any bar to jump to that month</p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-200" />
              Total Spend
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-teal-600" />
              Living Expenses
            </span>
          </div>
        </div>

        <div className="h-64 w-full">
          {data && (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.trend}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                onClick={(state) => {
                  const ym = state?.activePayload?.[0]?.payload?.month as string | undefined
                  if (ym) {
                    const [ty, tm] = ym.split('-').map(Number)
                    if (ty && tm) onChangeMonth(ty, tm)
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis
                  tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                />
                <Tooltip
                  cursor={{ fill: '#F8FAFC' }}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E2E8F0',
                    boxShadow: '0 8px 24px rgba(15,23,42,0.08)',
                    fontSize: 12,
                  }}
                  formatter={(value: number, name: string) => [
                    formatCurrency(value),
                    name === 'total_spend' ? 'Total Spend' : 'Living Expenses',
                  ]}
                />
                <Bar dataKey="total_spend" fill="#CBD5E1" radius={[5, 5, 0, 0]} maxBarSize={28} className="cursor-pointer" />
                <Bar dataKey="living_expenses" fill="#0D9488" radius={[5, 5, 0, 0]} maxBarSize={28} className="cursor-pointer" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Category Budget vs Actual Breakdown */}
      <div className="rounded-2xl border border-slate-200/90 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Budget vs. Actual by Category</h2>
            <p className="text-xs text-slate-500">Click any row to inspect the underlying transactions</p>
          </div>
          {data && (
            <button
              type="button"
              onClick={() => onDrillDown({ startDate: data.start_date, endDate: data.end_date })}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800"
            >
              View all month transactions
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="divide-y divide-slate-100">
          {data && data.categories.length > 0 ? (
            data.categories.map((cat) => {
              const hasBudget = cat.budget > 0
              const pct = hasBudget ? Math.min(100, Math.max(0, (cat.actual / cat.budget) * 100)) : 0
              const isOver = hasBudget && cat.actual > cat.budget
              const isNear = hasBudget && !isOver && cat.actual / cat.budget >= 0.85

              return (
                <button
                  key={cat.category}
                  type="button"
                  onClick={() =>
                    onDrillDown({
                      category: cat.category,
                      startDate: data.start_date,
                      endDate: data.end_date,
                    })
                  }
                  className="grid w-full grid-cols-12 items-center gap-4 px-6 py-3.5 text-left transition hover:bg-slate-50/80"
                >
                  <div className="col-span-4 flex items-center gap-2.5 sm:col-span-3">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: cat.color }} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-900">{cat.category}</div>
                      <div className="text-[11px] text-slate-400">
                        {cat.tx_count} {cat.tx_count === 1 ? 'tx' : 'txs'}
                      </div>
                    </div>
                  </div>

                  <div className="col-span-4 sm:col-span-5">
                    {hasBudget ? (
                      <div className="space-y-1">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isOver ? 'bg-rose-500' : isNear ? 'bg-amber-500' : 'bg-teal-600'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[11px] text-slate-400">
                          <span>{cat.percent_used}% used</span>
                          <span>Budget: {formatCurrency(cat.budget)}</span>
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">Unbudgeted category</span>
                    )}
                  </div>

                  <div className="col-span-4 flex items-center justify-end gap-5 sm:col-span-4">
                    <div className="text-right">
                      <div className="tabular-nums text-sm font-semibold text-slate-900">
                        {formatCurrency(cat.actual)}
                      </div>
                      {hasBudget && (
                        <div
                          className={`tabular-nums text-[11px] font-medium ${
                            isOver ? 'text-rose-600' : 'text-emerald-600'
                          }`}
                        >
                          {isOver ? `${formatCurrency(Math.abs(cat.remaining))} over` : `${formatCurrency(cat.remaining)} left`}
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              )
            })
          ) : (
            <div className="px-6 py-12 text-center text-sm text-slate-400">
              {loading ? 'Loading monthly spending...' : 'No spending recorded in this month.'}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function KpiCard({
  label,
  value,
  subtext,
  accent,
  loading,
}: {
  label: string
  value: string
  subtext: string
  accent?: 'emerald' | 'rose'
  loading?: boolean
}) {
  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div
        className={`tabular-nums mt-1.5 text-2xl font-bold tracking-tight ${
          loading
            ? 'text-slate-300'
            : accent === 'emerald'
              ? 'text-emerald-700'
              : accent === 'rose'
                ? 'text-rose-600'
                : 'text-slate-900'
        }`}
      >
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-400">{subtext}</div>
    </div>
  )
}

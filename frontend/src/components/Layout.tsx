import {
  BarChart3,
  CalendarRange,
  Inbox,
  ListOrdered,
  Plus,
  Settings,
  Sparkles,
  Tag,
  Wallet,
} from 'lucide-react'
import type { FilterToggle, PageKey } from '../types'

interface LayoutProps {
  activePage: PageKey
  onNavigate: (page: PageKey) => void
  pendingCount: number
  unexportedCount: number
  otherCount: number
  toggles: FilterToggle[]
  includedToggleMap: Record<string, boolean>
  onFlipToggle: (categoryName: string) => void
  onOpenAddModal: () => void
  onOpenResolveOther: () => void
  children: React.ReactNode
}

const NAV_ITEMS: { key: PageKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'review', label: 'Import & Review', icon: Inbox },
  { key: 'ledger', label: 'Transactions', icon: ListOrdered },
  { key: 'settings', label: 'Settings & Export', icon: Settings },
  { key: 'rules', label: 'Rules', icon: Sparkles },
  { key: 'monthly', label: 'Monthly Spending', icon: BarChart3 },
  { key: 'cashflow', label: 'Cashflow Analyzer', icon: CalendarRange },
]

export function Layout({
  activePage,
  onNavigate,
  pendingCount,
  unexportedCount,
  otherCount,
  toggles,
  includedToggleMap,
  onFlipToggle,
  onOpenAddModal,
  onOpenResolveOther,
  children,
}: LayoutProps) {
  const showToggleBar = activePage === 'monthly' || activePage === 'cashflow' || activePage === 'ledger'

  return (
    <div className="flex min-h-screen bg-[#F7F8FA]">
      {/* Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 flex w-60 flex-col border-r border-slate-200/80 bg-white">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
            <Wallet className="h-5 w-5" />
          </div>
          <div className="text-base font-bold tracking-tight text-slate-900">gitMoney</div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const isActive = activePage === item.key
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-teal-50/90 text-teal-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${isActive ? 'text-teal-700' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </span>
                {item.key === 'review' && pendingCount > 0 && (
                  <span className="tabular-nums rounded-full bg-teal-700 px-2 py-0.5 text-[11px] font-semibold text-white">
                    {pendingCount}
                  </span>
                )}
                {item.key === 'settings' && unexportedCount > 0 && (
                  <span
                    title={`${unexportedCount} new transactions ready for Sheets CSV export`}
                    className="tabular-nums rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                  >
                    {unexportedCount}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        <div className="border-t border-slate-100 p-4">
          <button
            type="button"
            onClick={onOpenAddModal}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            Add Transaction
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="ml-60 flex min-h-screen flex-1 flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-20 flex min-h-[60px] items-center justify-between border-b border-slate-200/80 bg-white/85 px-8 py-3 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-3">
            {showToggleBar && toggles.length > 0 ? (
              <>
                <span className="text-xs font-medium text-slate-400">Quick Filters:</span>
                {toggles.map((toggle) => {
                  const isIncluded = includedToggleMap[toggle.category_name] ?? toggle.default_included
                  return (
                    <button
                      key={toggle.id}
                      type="button"
                      onClick={() => onFlipToggle(toggle.category_name)}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition ${
                        isIncluded
                          ? 'border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100/70'
                          : 'border-slate-200 bg-slate-50 text-slate-500 line-through hover:bg-slate-100'
                      }`}
                      title={
                        isIncluded
                          ? `Showing ${toggle.category_name} — click to hide`
                          : `Hiding ${toggle.category_name} — click to include`
                      }
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${isIncluded ? 'bg-teal-600' : 'bg-slate-300'}`}
                      />
                      <span>{toggle.label}</span>
                    </button>
                  )
                })}
              </>
            ) : null}
          </div>

          <div className="flex items-center gap-2.5">
            {otherCount > 0 && (
              <button
                type="button"
                onClick={onOpenResolveOther}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100/80"
                title="Circle back and recategorize transactions labeled 'Other'"
              >
                <Tag className="h-3.5 w-3.5 text-amber-700" />
                <span>Resolve Other</span>
                <span className="tabular-nums rounded-full bg-amber-200/80 px-1.5 py-0.2 text-[10px] font-bold text-amber-900">
                  {otherCount}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('review')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Import Statement
            </button>
            <button
              type="button"
              onClick={onOpenAddModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-teal-800"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Expense
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1380px] flex-1 px-8 py-7">{children}</main>
      </div>
    </div>
  )
}

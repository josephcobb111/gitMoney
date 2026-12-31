import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from './api'
import { AddTransactionModal } from './components/AddTransactionModal'
import { Layout } from './components/Layout'
import { ResolveOtherModal } from './components/ResolveOtherModal'
import { CashflowPage } from './pages/CashflowPage'
import { LedgerPage, type LedgerInitialFilter } from './pages/LedgerPage'
import { MonthlySpendingPage } from './pages/MonthlySpendingPage'
import { ReviewQueuePage } from './pages/ReviewQueuePage'
import { RulesPage } from './pages/RulesPage'
import { SettingsPage } from './pages/SettingsPage'
import type { Category, DateBounds, FilterToggle, PageKey } from './types'

export default function App() {
  const [activePage, setActivePage] = useState<PageKey>('monthly')
  const [categories, setCategories] = useState<Category[]>([])
  const [toggles, setToggles] = useState<FilterToggle[]>([])
  const [includedToggleMap, setIncludedToggleMap] = useState<Record<string, boolean>>({})
  const [bounds, setBounds] = useState<DateBounds | null>(null)
  const [unexportedCount, setUnexportedCount] = useState(0)

  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear())
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1)
  const [monthInitialized, setMonthInitialized] = useState(false)

  const [showAddModal, setShowAddModal] = useState(false)
  const [showResolveOther, setShowResolveOther] = useState(false)
  const [ledgerFilter, setLedgerFilter] = useState<LedgerInitialFilter | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const loadMetadata = useCallback(async () => {
    try {
      const [cats, togs, bnds, sett] = await Promise.all([
        api.getCategories(),
        api.getToggles(),
        api.getDateBounds(),
        api.getSettings(),
      ])
      setCategories(cats)
      setToggles(togs)
      setBounds(bnds)
      setUnexportedCount(sett.unexported_count)

      setIncludedToggleMap((prev) => {
        const next: Record<string, boolean> = {}
        for (const t of togs) {
          next[t.category_name] = prev[t.category_name] ?? t.default_included
        }
        return next
      })

      if (!monthInitialized && bnds) {
        setSelectedYear(bnds.latest_year)
        setSelectedMonth(bnds.latest_month)
        setMonthInitialized(true)
      }
    } catch (err) {
      console.error('Failed to load metadata:', err)
    }
  }, [monthInitialized])

  useEffect(() => {
    loadMetadata()
  }, [loadMetadata])

  const triggerRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1)
    loadMetadata()
  }, [loadMetadata])

  const flipToggle = (categoryName: string) => {
    setIncludedToggleMap((prev) => ({
      ...prev,
      [categoryName]: !(prev[categoryName] ?? true),
    }))
  }

  const excludedCategories = useMemo(
    () =>
      toggles
        .filter((t) => !(includedToggleMap[t.category_name] ?? t.default_included))
        .map((t) => t.category_name),
    [toggles, includedToggleMap],
  )

  const handleDrillDown = (filters: { category?: string; startDate: string; endDate: string }) => {
    setLedgerFilter(filters)
    setActivePage('ledger')
  }

  return (
    <Layout
      activePage={activePage}
      onNavigate={setActivePage}
      pendingCount={bounds?.pending_count ?? 0}
      unexportedCount={unexportedCount}
      otherCount={bounds?.other_count ?? 0}
      toggles={toggles}
      includedToggleMap={includedToggleMap}
      onFlipToggle={flipToggle}
      onOpenAddModal={() => setShowAddModal(true)}
      onOpenResolveOther={() => setShowResolveOther(true)}
    >
      {activePage === 'monthly' && (
        <MonthlySpendingPage
          year={selectedYear}
          month={selectedMonth}
          onChangeMonth={(y, m) => {
            setSelectedYear(y)
            setSelectedMonth(m)
          }}
          excludedCategories={excludedCategories}
          refreshKey={refreshKey}
          onDrillDown={handleDrillDown}
        />
      )}

      {activePage === 'cashflow' && (
        <CashflowPage
          bounds={bounds}
          excludedCategories={excludedCategories}
          refreshKey={refreshKey}
          onDrillDown={handleDrillDown}
        />
      )}

      {activePage === 'review' && (
        <ReviewQueuePage categories={categories} onDataChanged={triggerRefresh} />
      )}

      {activePage === 'ledger' && (
        <LedgerPage
          categories={categories}
          excludedCategories={excludedCategories}
          initialFilter={ledgerFilter}
          onClearInitialFilter={() => setLedgerFilter(null)}
          refreshKey={refreshKey}
          onDataChanged={triggerRefresh}
          otherCount={bounds?.other_count ?? 0}
          onOpenResolveOther={() => setShowResolveOther(true)}
        />
      )}

      {activePage === 'rules' && <RulesPage categories={categories} />}

      {activePage === 'settings' && (
        <SettingsPage categories={categories} toggles={toggles} onDataChanged={triggerRefresh} />
      )}

      {showAddModal && (
        <AddTransactionModal
          categories={categories}
          onClose={() => setShowAddModal(false)}
          onCreated={triggerRefresh}
        />
      )}

      {showResolveOther && (
        <ResolveOtherModal
          categories={categories}
          bounds={bounds}
          onClose={() => setShowResolveOther(false)}
          onDataChanged={triggerRefresh}
        />
      )}
    </Layout>
  )
}

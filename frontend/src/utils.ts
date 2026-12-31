export function formatCurrency(value: number, showDecimals = true): string {
  const abs = Math.abs(value)
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  })
  return value < 0 ? `-$${formatted}` : `$${formatted}`
}

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return ''
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) return isoDate
  const dt = new Date(y, m - 1, d)
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatMonthYear(year: number, month: number): string {
  const dt = new Date(year, month - 1, 1)
  return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

export function todayIso(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function institutionLabel(code: string): string {
  switch (code) {
    case 'capital_one_card':
      return 'Capital One (Credit Card)'
    case 'capital_one_bank':
      return 'Capital One (Checking / Savings)'
    case 'relay':
      return 'Relay (Business Checking)'
    default:
      return 'Generic CSV'
  }
}

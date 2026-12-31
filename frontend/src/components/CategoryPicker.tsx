import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react'
import type { Category } from '../types'

interface CategoryPickerProps {
  categories: Category[]
  value: string
  onChange: (categoryName: string) => void
  compact?: boolean
  allowAllOption?: boolean
  allLabel?: string
  dropUp?: boolean
  className?: string
}

export function CategoryPicker({
  categories,
  value,
  onChange,
  compact = false,
  allowAllOption = false,
  allLabel = 'All Categories',
  dropUp = false,
  className = '',
}: CategoryPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleOutside)
      setTimeout(() => inputRef.current?.focus(), 10)
    } else {
      setQuery('')
      setShowAll(false)
    }
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  const selectedCat = useMemo(
    () => categories.find((c) => c.name === value),
    [categories, value],
  )

  const { topCats, restCats, filteredAll } = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q) {
      return {
        topCats: [],
        restCats: [],
        filteredAll: categories.filter((c) => c.name.toLowerCase().includes(q)),
      }
    }
    const top = categories.filter((c) => c.is_top)
    const rest = categories.filter((c) => !c.is_top)
    return { topCats: top, restCats: rest, filteredAll: [] }
  }, [categories, query])

  const handleSelect = (name: string) => {
    onChange(name)
    setOpen(false)
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white text-left transition hover:border-slate-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selectedCat ? (
            <>
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: selectedCat.color }}
              />
              <span className="truncate font-medium text-slate-800">{selectedCat.name}</span>
            </>
          ) : value ? (
            <span className="truncate font-medium text-slate-800">{value}</span>
          ) : (
            <span className="truncate text-slate-500">{allowAllOption ? allLabel : 'Select category'}</span>
          )}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      </button>

      {open && (
        <div
          className={`absolute left-0 z-50 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl ${
            dropUp ? 'bottom-full mb-1.5' : 'mt-1.5'
          }`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
          }}
        >
          <div className="border-b border-slate-100 p-2">
            <div className="flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search categories..."
                className="w-full bg-transparent text-xs text-slate-800 placeholder-slate-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5">
            {allowAllOption && !query.trim() && (
              <button
                type="button"
                onClick={() => handleSelect('')}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                  value === '' ? 'bg-teal-50 font-semibold text-teal-800' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{allLabel}</span>
                {value === '' && <Check className="h-3.5 w-3.5 text-teal-600" />}
              </button>
            )}

            {query.trim() ? (
              filteredAll.length > 0 ? (
                filteredAll.map((cat) => (
                  <CategoryRow key={cat.id} cat={cat} selected={cat.name === value} onSelect={handleSelect} />
                ))
              ) : (
                <div className="px-2.5 py-4 text-center text-xs text-slate-400">No matching categories</div>
              )
            ) : (
              <>
                {topCats.length > 0 && (
                  <div className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Most Used
                  </div>
                )}
                {topCats.map((cat) => (
                  <CategoryRow key={cat.id} cat={cat} selected={cat.name === value} onSelect={handleSelect} />
                ))}

                {restCats.length > 0 && (
                  <div className="mt-1 border-t border-slate-100 pt-1">
                    {!showAll ? (
                      <button
                        type="button"
                        onClick={() => setShowAll(true)}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-50"
                      >
                        <span>Show all categories ({restCats.length} more)</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <>
                        <div className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          All Other Categories
                        </div>
                        {restCats.map((cat) => (
                          <CategoryRow key={cat.id} cat={cat} selected={cat.name === value} onSelect={handleSelect} />
                        ))}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function CategoryRow({
  cat,
  selected,
  onSelect,
}: {
  cat: Category
  selected: boolean
  onSelect: (name: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(cat.name)}
      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
        selected ? 'bg-teal-50 font-semibold text-teal-800' : 'text-slate-700 hover:bg-slate-50'
      }`}
    >
      <span className="flex min-w-0 items-center gap-2 truncate">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: cat.color }} />
        <span className="truncate">{cat.name}</span>
      </span>
      <span className="ml-2 flex shrink-0 items-center gap-1.5">
        {cat.recent_count > 0 && (
          <span className="tabular-nums text-[10px] text-slate-400">{cat.recent_count}</span>
        )}
        {selected && <Check className="h-3.5 w-3.5 text-teal-600" />}
      </span>
    </button>
  )
}

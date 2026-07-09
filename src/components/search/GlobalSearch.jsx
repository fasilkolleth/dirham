import { useState, useMemo, useRef, useEffect, useDeferredValue } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate } from 'react-router-dom'
import {
  Search, Sparkles, BarChart2, RotateCcw, TrendingUp, TrendingDown,
  Landmark, Building2, CornerDownLeft,
} from 'lucide-react'
import { cn } from '@/utils/cn'
import { useApp } from '@/context/AppContext'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { formatCurrency } from '@/utils/currencyFormatter'

const TYPE_META = {
  budget:    { label: 'Budget',           Icon: BarChart2,   color: '#F08C2E' },
  emi:       { label: 'EMI',              Icon: RotateCcw,   color: '#6b7280' },
  lending:   { label: 'Lending',          Icon: TrendingUp,  color: '#16A663' },
  borrowing: { label: 'Borrowing',        Icon: TrendingDown, color: '#6F53FF' },
  bank:      { label: 'Bank Account',     Icon: Landmark,    color: '#2F8AF5' },
  owned:     { label: 'Owned Property',   Icon: Building2,   color: '#16A663' },
  rented:    { label: 'Rented Property',  Icon: Building2,   color: '#F08C2E' },
}

export function GlobalSearch({ open, onClose }) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef(null)
  const navigate = useNavigate()
  const { activeCurrency, openChat } = useApp()

  // Keeps typing responsive even as the searchable index grows — React
  // schedules the (cheap but non-zero) filter/sort as a low-priority update.
  const deferredQuery = useDeferredValue(query)
  const results = useGlobalSearch(deferredQuery)

  useEffect(() => { if (open) { setQuery(''); setActiveIndex(0) } }, [open])
  useEffect(() => { setActiveIndex(0) }, [results.length])

  const askAiRow = query.trim()
    ? { id: '__ask-ai', title: `Ask AI: "${query.trim()}"`, isAskAi: true }
    : null
  const rows = askAiRow ? [...results, askAiRow] : results

  const goTo = (entry) => {
    if (!entry) return
    if (entry.isAskAi) {
      openChat(query.trim())
    } else {
      navigate(entry.route, entry.navState ? { state: entry.navState } : undefined)
    }
    onClose()
  }

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => Math.min(i + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); goTo(rows[activeIndex]) }
  }

  // Group results by type for display, preserving relevance order within each group.
  const grouped = useMemo(() => {
    const groups = []
    const byType = new Map()
    for (const entry of results) {
      if (!byType.has(entry.type)) { byType.set(entry.type, []); groups.push(entry.type) }
      byType.get(entry.type).push(entry)
    }
    return groups.map(type => ({ type, entries: byType.get(type) }))
  }, [results])

  let rowCursor = -1

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-40 animate-fade-in" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus() }}
          className={cn(
            'fixed z-50 flex flex-col overflow-hidden',
            'bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-xl)]',
            'bottom-0 left-0 right-0 rounded-t-[var(--radius-2xl)] animate-slide-up max-h-[80dvh]',
            'md:bottom-auto md:top-[14vh] md:left-1/2 md:-translate-x-1/2',
            'md:w-full md:max-w-xl md:rounded-[var(--radius-xl)] md:animate-fade-in md:max-h-[64vh]',
          )}
        >
          <Dialog.Title className="sr-only">Search everything</Dialog.Title>

          <div className="flex items-center gap-3 px-5 h-14 border-b border-[var(--border)] shrink-0">
            <Search size={17} className="text-[var(--text-3)] shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Search budgets, EMIs, lending, borrowing, accounts, properties…"
              className="flex-1 h-full bg-transparent outline-none text-sm text-[var(--text-1)] placeholder:text-[var(--text-3)]"
            />
            <kbd className="hidden md:inline-block text-[11px] font-semibold text-[var(--text-3)] border border-[var(--border)] rounded-md px-1.5 py-0.5">esc</kbd>
          </div>

          <div className="overflow-y-auto flex-1 py-2">
            {query.trim() === '' && (
              <div className="px-5 py-10 text-center text-sm text-[var(--text-3)]">
                Start typing to search across every module.
              </div>
            )}

            {query.trim() !== '' && results.length === 0 && (
              <div className="px-5 pt-6 pb-2 text-center text-sm text-[var(--text-3)]">
                No matches in your data.
              </div>
            )}

            {grouped.map(({ type, entries }) => {
              const meta = TYPE_META[type]
              return (
                <div key={type} className="px-2 pb-1">
                  <div className="px-3 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-[var(--label)]">
                    {meta.label}
                  </div>
                  {entries.map((entry) => {
                    rowCursor += 1
                    const isActive = rowCursor === activeIndex
                    return (
                      <button
                        key={entry.id}
                        onMouseEnter={() => setActiveIndex(rowCursor)}
                        onClick={() => goTo(entry)}
                        className={cn(
                          'w-full flex items-center gap-3 px-3 py-2.5 rounded-[var(--radius-md)] text-left transition-colors',
                          isActive ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]',
                        )}
                      >
                        <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `${meta.color}1A` }}>
                          <meta.Icon size={14} color={meta.color} strokeWidth={2} />
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-[13.5px] font-semibold text-[var(--text-1)] truncate">{entry.title}</div>
                          {entry.subtitle && <div className="text-[11.5px] text-[var(--text-3)] truncate">{entry.subtitle}</div>}
                        </div>
                        {typeof entry.amount === 'number' && (
                          <span className="text-[12.5px] font-bold text-[var(--text-2)] shrink-0">
                            {formatCurrency(entry.amount, entry.currency || activeCurrency)}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )
            })}

            {askAiRow && (() => {
              rowCursor += 1
              const isActive = rowCursor === activeIndex
              return (
                <div className="px-2 pt-1">
                  <button
                    onMouseEnter={() => setActiveIndex(rowCursor)}
                    onClick={() => goTo(askAiRow)}
                    className={cn(
                      'w-full flex items-center gap-3 px-3 py-2.5 rounded-[var(--radius-md)] text-left transition-colors',
                      isActive ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]',
                    )}
                  >
                    <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'linear-gradient(135deg, #0062FF 0%, #7C3AED 100%)' }}>
                      <Sparkles size={14} color="#fff" strokeWidth={2} />
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--text-1)] truncate">{askAiRow.title}</div>
                      <div className="text-[11.5px] text-[var(--text-3)]">Ask the finance assistant instead</div>
                    </div>
                    {isActive && <CornerDownLeft size={14} className="text-[var(--text-3)] shrink-0" />}
                  </button>
                </div>
              )
            })()}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

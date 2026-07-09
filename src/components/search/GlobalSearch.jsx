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
  const [focused, setFocused] = useState(false)
  const inputRef = useRef(null)
  const rowRefs = useRef({})
  const navigate = useNavigate()
  const { activeCurrency, openChat } = useApp()

  // Keeps typing responsive even as the searchable index grows — React
  // schedules the (cheap but non-zero) filter/sort as a low-priority update.
  const deferredQuery = useDeferredValue(query)
  const results = useGlobalSearch(deferredQuery)

  // Reset on open and re-clamp the active row as results change — adjusted
  // during render (not in an effect) per React's "adjusting state on prop change" pattern.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { setQuery(''); setActiveIndex(0) }
  }
  const [prevResultsLength, setPrevResultsLength] = useState(results.length)
  if (results.length !== prevResultsLength) {
    setPrevResultsLength(results.length)
    setActiveIndex(0)
  }

  useEffect(() => { rowRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' }) }, [activeIndex])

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
        <Dialog.Overlay className="fixed inset-0 bg-black/50 backdrop-blur-sm z-40 animate-fade-in" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus() }}
          className={cn(
            'fixed z-50 flex flex-col overflow-hidden backdrop-blur-2xl',
            'border border-[var(--border)] shadow-[0_24px_70px_rgba(0,0,0,0.28)]',
            'bottom-0 left-0 right-0 rounded-t-[28px] animate-slide-up max-h-[80dvh]',
            'md:bottom-auto md:top-[14vh] md:left-1/2 md:-translate-x-1/2',
            'md:w-full md:max-w-xl md:rounded-[20px] md:animate-fade-in md:max-h-[64vh]',
          )}
          style={{ background: 'color-mix(in srgb, var(--surface) 92%, transparent)' }}
        >
          <Dialog.Title className="sr-only">Search everything</Dialog.Title>

          <div
            className={cn(
              'flex items-center gap-3 px-5 h-16 shrink-0 transition-colors',
              focused ? 'border-b border-[var(--border)]' : 'border-b border-transparent',
            )}
          >
            <Search size={19} strokeWidth={2.2} className={cn('shrink-0 transition-colors', focused ? 'text-[var(--accent)]' : 'text-[var(--text-3)]')} />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder="Search anything…"
              autoComplete="off"
              spellCheck={false}
              style={{ outline: 'none', boxShadow: 'none' }}
              className="flex-1 h-full bg-transparent border-0 text-[15px] font-medium text-[var(--text-1)] placeholder:text-[var(--text-3)] placeholder:font-normal"
            />
            <kbd className="hidden md:inline-block text-[11px] font-semibold text-[var(--text-3)] bg-[var(--surface-2)] rounded-md px-1.5 py-0.5">esc</kbd>
          </div>

          <div className="overflow-y-auto flex-1 py-2">
            {query.trim() === '' && (
              <div className="flex flex-col items-center gap-3 px-5 py-12 text-center">
                <span className="w-11 h-11 rounded-full flex items-center justify-center" style={{ background: 'var(--surface-2)' }}>
                  <Search size={18} className="text-[var(--text-3)]" />
                </span>
                <p className="text-[13px] text-[var(--text-3)] max-w-[240px]">
                  Search budgets, EMIs, lending, borrowing, bank accounts and properties — all in one place.
                </p>
              </div>
            )}

            {query.trim() !== '' && results.length === 0 && (
              <div className="px-5 pt-8 pb-2 text-center text-sm text-[var(--text-3)]">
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
                    const idx = rowCursor
                    const isActive = idx === activeIndex
                    return (
                      <button
                        key={entry.id}
                        ref={(el) => { rowRefs.current[idx] = el }}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => goTo(entry)}
                        className={cn(
                          'relative w-full flex items-center gap-3 pl-3 pr-3 py-2.5 rounded-[12px] text-left transition-colors',
                          isActive ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]/60',
                        )}
                      >
                        {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full" style={{ background: 'var(--accent)' }} />}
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
              const idx = rowCursor
              const isActive = idx === activeIndex
              return (
                <div className="px-2 pt-1">
                  <button
                    ref={(el) => { rowRefs.current[idx] = el }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => goTo(askAiRow)}
                    className={cn(
                      'relative w-full flex items-center gap-3 pl-3 pr-3 py-2.5 rounded-[12px] text-left transition-colors',
                      isActive ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]/60',
                    )}
                  >
                    {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full" style={{ background: 'var(--accent)' }} />}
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

          {rows.length > 0 && (
            <div className="hidden md:flex items-center gap-4 px-5 h-10 border-t border-[var(--border)] shrink-0 text-[11px] font-medium text-[var(--text-3)]">
              <span className="flex items-center gap-1.5"><kbd className="bg-[var(--surface-2)] rounded px-1.5 py-0.5">↑↓</kbd> navigate</span>
              <span className="flex items-center gap-1.5"><kbd className="bg-[var(--surface-2)] rounded px-1.5 py-0.5">↵</kbd> select</span>
              <span className="flex items-center gap-1.5"><kbd className="bg-[var(--surface-2)] rounded px-1.5 py-0.5">esc</kbd> close</span>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

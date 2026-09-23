import { useState, useMemo, useRef, useEffect, useDeferredValue } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate } from 'react-router-dom'
import {
  Search, Sparkles, BarChart2, RotateCcw, TrendingUp, TrendingDown,
  Landmark, Building2, CornerDownLeft, ArrowUpRight, ArrowDownLeft,
  ArrowLeftRight, CreditCard, ShoppingBag, Receipt, Wrench, X, Clock, ExternalLink,
} from 'lucide-react'
import { cn } from '@/utils/cn'
import { useApp } from '@/context/AppContext'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { formatCurrency } from '@/utils/currencyFormatter'
import { formatDate } from '@/utils/dateHelpers'

const TYPE_META = {
  budget:              { group: 'budget',     groupLabel: 'Budget',            Icon: BarChart2,      color: '#F08C2E' },
  emi:                 { group: 'emi',        groupLabel: 'EMI',               Icon: RotateCcw,      color: '#6b7280' },

  lending:             { group: 'lending',    groupLabel: 'Lending',           Icon: TrendingUp,     color: '#16A663' },
  lending_out:         { group: 'lending',    groupLabel: 'Lending',           Icon: ArrowUpRight,   color: '#16A663' },
  lending_repayment:   { group: 'lending',    groupLabel: 'Lending',           Icon: ArrowDownLeft,  color: '#16A663' },

  borrowing:           { group: 'borrowing',  groupLabel: 'Borrowing',         Icon: TrendingDown,   color: '#6F53FF' },
  borrowing_in:        { group: 'borrowing',  groupLabel: 'Borrowing',         Icon: ArrowDownLeft,  color: '#6F53FF' },
  borrowing_repayment: { group: 'borrowing',  groupLabel: 'Borrowing',         Icon: ArrowUpRight,   color: '#6F53FF' },

  bank:                { group: 'bank',       groupLabel: 'Bank Accounts',     Icon: Landmark,       color: '#2F8AF5' },
  bank_txn:            { group: 'bank_txn',   groupLabel: 'Bank Transactions', Icon: Receipt,        color: '#2F8AF5' },
  transfer:            { group: 'transfer',   groupLabel: 'Transfers',         Icon: ArrowLeftRight, color: '#0EA5E9' },

  card:                { group: 'card',       groupLabel: 'Credit Cards',      Icon: CreditCard,     color: '#7C3AED' },
  card_txn:            { group: 'card_txn',   groupLabel: 'Card Transactions', Icon: ShoppingBag,    color: '#7C3AED' },

  owned:               { group: 'owned',      groupLabel: 'Owned Property',    Icon: Building2,      color: '#16A663' },
  owned_cheque:        { group: 'owned',      groupLabel: 'Owned Property',    Icon: Receipt,        color: '#16A663' },
  maintenance:         { group: 'owned',      groupLabel: 'Owned Property',    Icon: Wrench,         color: '#16A663' },

  rented:              { group: 'rented',     groupLabel: 'Rented Property',   Icon: Building2,      color: '#F08C2E' },
  rented_cheque:       { group: 'rented',     groupLabel: 'Rented Property',   Icon: Receipt,         color: '#F08C2E' },
}

const RECENTS_KEY = 'globalSearch.recentSearches'
const loadRecents = () => {
  try { return JSON.parse(localStorage.getItem(RECENTS_KEY) || '[]') } catch { return [] }
}

// Wraps the first case-insensitive match of `q` in `text` for visual
// highlighting. Fuzzy (non-substring) matches are left plain — highlighting
// scattered characters reads as noise, not a match.
function Highlighted({ text, q }) {
  if (!q || !text) return text
  const idx = String(text).toLowerCase().indexOf(q)
  if (idx === -1) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-transparent text-[var(--accent)]">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  )
}

function AmountTag({ entry, activeCurrency }) {
  if (typeof entry.amount !== 'number') return null
  if (entry.kind !== 'txn' || !entry.sign) {
    return <span className="text-[12.5px] font-bold text-[var(--text-2)] shrink-0">{formatCurrency(entry.amount, entry.currency || activeCurrency)}</span>
  }
  const isIn = entry.sign > 0
  return (
    <span className={cn('text-[12.5px] font-bold tabular-nums shrink-0', isIn ? 'text-[var(--success)]' : 'text-[var(--danger)]')}>
      {isIn ? '+' : '−'}{formatCurrency(entry.amount, entry.currency || activeCurrency)}
    </span>
  )
}

export function GlobalSearch({ open, onClose }) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [expandedId, setExpandedId] = useState(null)
  const [focused, setFocused] = useState(false)
  const [recentSearches, setRecentSearches] = useState(loadRecents)
  const inputRef = useRef(null)
  const rowRefs = useRef({})
  const navigate = useNavigate()
  const { activeCurrency, openChat } = useApp()

  // Keeps typing responsive even as the searchable index grows — React
  // schedules the (cheap but non-zero) filter/sort as a low-priority update.
  const deferredQuery = useDeferredValue(query)
  const { results, totals, chips } = useGlobalSearch(deferredQuery, open)
  const matchText = deferredQuery.trim().toLowerCase()

  const commitRecent = (q) => {
    const trimmed = q.trim()
    if (trimmed.length < 2) return
    setRecentSearches(prev => {
      const next = [trimmed, ...prev.filter(r => r.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6)
      try { localStorage.setItem(RECENTS_KEY, JSON.stringify(next)) } catch { /* per-device convenience only */ }
      return next
    })
  }

  // Reset on open/close and re-clamp active row as results change — adjusted
  // during render (not in an effect) per React's "adjusting state on prop change" pattern.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { setQuery(''); setActiveIndex(0); setExpandedId(null) }
    else commitRecent(query)
  }
  const [prevResultsLength, setPrevResultsLength] = useState(results.length)
  if (results.length !== prevResultsLength) {
    setPrevResultsLength(results.length)
    setActiveIndex(0)
    setExpandedId(null)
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

  const selectRow = (entry) => {
    if (entry?.kind === 'txn') setExpandedId(id => id === entry.id ? null : entry.id)
    else goTo(entry)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => Math.min(i + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); selectRow(rows[activeIndex]) }
  }

  const removeChip = (raw) => setQuery(q => q.replace(raw, ' ').replace(/\s+/g, ' ').trim())

  // Group by type but bucket a domain's entity + movement rows (e.g. an
  // account balance and its bank-SMS transactions) under one header.
  const grouped = useMemo(() => {
    const order = []
    const byGroup = new Map()
    for (const entry of results) {
      const meta = TYPE_META[entry.type]
      const g = meta?.group || entry.type
      if (!byGroup.has(g)) { byGroup.set(g, { label: meta?.groupLabel || entry.type, entries: [] }); order.push(g) }
      byGroup.get(g).entries.push(entry)
    }
    return order.map(g => ({ group: g, ...byGroup.get(g) }))
  }, [results])

  const summaryParts = useMemo(() => {
    if (!results.length) return []
    const parts = [`${results.length} result${results.length !== 1 ? 's' : ''}`]
    if (totals?.totalIn > 0) parts.push({ text: `+${formatCurrency(totals.totalIn, activeCurrency)} in`, cls: 'text-[var(--success)]' })
    if (totals?.totalOut > 0) parts.push({ text: `−${formatCurrency(totals.totalOut, activeCurrency)} out`, cls: 'text-[var(--danger)]' })
    if (totals && totals.totalIn > 0 && totals.totalOut > 0) {
      const net = totals.net
      parts.push({ text: `net ${net >= 0 ? '+' : '−'}${formatCurrency(Math.abs(net), activeCurrency)}`, cls: net >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]' })
    }
    return parts
  }, [results.length, totals, activeCurrency])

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
              placeholder="Search anything… try “>500”, “in”, “sep”"
              autoComplete="off"
              spellCheck={false}
              style={{ outline: 'none', boxShadow: 'none' }}
              className="flex-1 h-full bg-transparent border-0 text-[15px] font-medium text-[var(--text-1)] placeholder:text-[var(--text-3)] placeholder:font-normal"
            />
            <kbd className="hidden md:inline-block text-[11px] font-semibold text-[var(--text-3)] bg-[var(--surface-2)] rounded-md px-1.5 py-0.5">esc</kbd>
          </div>

          {chips.length > 0 && (
            <div className="flex items-center gap-1.5 px-5 py-2 border-b border-[var(--border)] shrink-0 overflow-x-auto">
              {chips.map((chip) => (
                <span key={chip.raw} className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full text-[11px] font-semibold shrink-0" style={{ background: 'var(--surface-2)', color: 'var(--text-2)' }}>
                  {chip.label}
                  <button onClick={() => removeChip(chip.raw)} className="w-4 h-4 flex items-center justify-center rounded-full hover:bg-[var(--border)] transition-colors">
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {summaryParts.length > 0 && (
            <div className="flex items-center gap-2 px-5 h-9 border-b border-[var(--border)] shrink-0 text-[11.5px] font-semibold overflow-x-auto">
              {summaryParts.map((part, i) => (
                <span key={i} className="flex items-center gap-2 shrink-0">
                  {i > 0 && <span className="text-[var(--text-3)]">·</span>}
                  <span className={typeof part === 'string' ? 'text-[var(--text-3)]' : part.cls}>{typeof part === 'string' ? part : part.text}</span>
                </span>
              ))}
            </div>
          )}

          <div className="overflow-y-auto flex-1 py-2">
            {query.trim() === '' && (
              <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
                <span className="w-11 h-11 rounded-full flex items-center justify-center" style={{ background: 'var(--surface-2)' }}>
                  <Search size={18} className="text-[var(--text-3)]" />
                </span>
                <p className="text-[13px] text-[var(--text-3)] max-w-[260px]">
                  Search every account, card, property and transaction — try an amount like “&gt;500” or a month like “sep”.
                </p>
                {recentSearches.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1 max-w-[280px]">
                    {recentSearches.map((r) => (
                      <button
                        key={r}
                        onClick={() => setQuery(r)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium transition-colors"
                        style={{ background: 'var(--surface-2)', color: 'var(--text-2)' }}
                      >
                        <Clock size={11} className="text-[var(--text-3)]" />
                        {r}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {query.trim() !== '' && results.length === 0 && (
              <div className="px-5 pt-8 pb-2 text-center text-sm text-[var(--text-3)]">
                No matches in your data.
              </div>
            )}

            {grouped.map(({ group, label, entries }) => (
              <div key={group} className="px-2 pb-1">
                <div className="px-3 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-[var(--label)]">
                  {label}
                </div>
                {entries.map((entry) => {
                  rowCursor += 1
                  const idx = rowCursor
                  const isActive = idx === activeIndex
                  const isExpanded = expandedId === entry.id
                  const meta = TYPE_META[entry.type]
                  return (
                    <div key={entry.id}>
                      <button
                        ref={(el) => { rowRefs.current[idx] = el }}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => selectRow(entry)}
                        className={cn(
                          'relative w-full flex items-center gap-3 pl-3 pr-3 py-2.5 text-left transition-colors',
                          isExpanded ? 'rounded-t-[12px]' : 'rounded-[12px]',
                          isActive ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]/60',
                        )}
                      >
                        {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full" style={{ background: 'var(--accent)' }} />}
                        <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `${meta?.color || '#6b7280'}1A` }}>
                          {meta?.Icon ? <meta.Icon size={14} color={meta.color} strokeWidth={2} /> : null}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-[13.5px] font-semibold text-[var(--text-1)] truncate">
                            <Highlighted text={entry.title} q={matchText} />
                          </div>
                          {entry.subtitle && <div className="text-[11.5px] text-[var(--text-3)] truncate">{entry.subtitle}</div>}
                        </div>
                        <AmountTag entry={entry} activeCurrency={activeCurrency} />
                      </button>
                      {isExpanded && (
                        <div className="mx-3 mb-1.5 px-3 pb-3 pt-2 rounded-b-[12px] border-t border-[var(--border)]" style={{ background: 'var(--surface-2)' }}>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-3)]">
                            {entry.date && <span>{formatDate(entry.date)}</span>}
                            {entry.keywords && <span className="truncate">“{entry.keywords}”</span>}
                          </div>
                          <button
                            onClick={(e) => { e.stopPropagation(); goTo(entry) }}
                            className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-semibold"
                            style={{ color: 'var(--accent)' }}
                          >
                            Open in {meta?.groupLabel || 'app'} <ExternalLink size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}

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
              <span className="flex items-center gap-1.5"><kbd className="bg-[var(--surface-2)] rounded px-1.5 py-0.5">↵</kbd> {expandedId ? 'toggle' : 'select'}</span>
              <span className="flex items-center gap-1.5"><kbd className="bg-[var(--surface-2)] rounded px-1.5 py-0.5">esc</kbd> close</span>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

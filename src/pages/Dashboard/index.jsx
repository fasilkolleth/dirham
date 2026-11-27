import { useState } from 'react'
import { useNavigate, NavLink } from 'react-router-dom'
import { format, startOfWeek, addDays } from 'date-fns'
import {
  Check,
  TrendingUp, TrendingDown, Sparkles, Moon, Sun,
  Landmark, Wallet, BellOff, CalendarClock, Bell,
  Receipt, FileText, Users, Clock, Search, Eye, EyeOff, Building2, Home, CreditCard, ChevronRight,
} from 'lucide-react'
import { Layout } from '@/components/layout/Layout'
import { FlagCurrencySwitcher } from '@/components/shared/FlagCurrencySwitcher'
import { BankLogo } from '@/components/shared/BankLogo'
import { CategoryIcon } from '@/components/shared/CategoryIcon'
import { NotificationsPanel } from './NotificationsPanel'
import { useApp } from '@/context/AppContext'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useCreditCards, useCardTransactions } from '@/hooks/useCreditCards'
import { summarizeCardSpend } from '@/utils/cardSpend'
import { useEMI } from '@/hooks/useEMI'
import { useBudget } from '@/hooks/useBudget'
import { useBudgetGroups } from '@/hooks/useBudgetGroups'
import { groupItems, groupTotals, applyCardLinkedActual } from '@/utils/budgetGroups'
import { useLending } from '@/hooks/useLending'
import { useBorrowing } from '@/hooks/useBorrowing'
import { useOwnedProperties, useRentedProperties } from '@/hooks/useProperties'
import { usePlans } from '@/hooks/usePlans'
import { useAuth } from '@/context/AuthContext'
import { useAlerts } from '@/hooks/useAlerts'
import { formatCurrency, formatCurrencyInt } from '@/utils/currencyFormatter'
import { monthLabel, currentMonthKey, daysUntil, toDateInput, fromDateInput } from '@/utils/dateHelpers'
import { calcEmiDueAlerts } from '@/utils/alertCalculators'

/* ── Shared card style ──────────────────────────────────────────────────── */
const CARD = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 16,
  boxShadow: 'var(--shadow-card)',
}

/* ── Due Soon helpers ──────────────────────────────────────────────────── */
const TYPE_ICON  = { emi: CalendarClock, emi_due: CalendarClock, cheque: Receipt, contract: FileText, lending: Users }
const TYPE_ROUTE = { emi: '/trackers', emi_due: '/trackers', lending: '/trackers', cheque: '/properties', contract: '/properties' }
const TYPE_TAB   = { emi: 'emi', emi_due: 'emi', lending: 'lending' }

function relLabel(days) {
  if (days === null || days === undefined) return null
  if (days < 0)   return 'Overdue'
  if (days === 0)  return 'Today'
  if (days === 1)  return 'Tomorrow'
  return `In ${days}d`
}

/* ── Progress-bar coloring — shared by every gauge on this page ──────────
   'bad'/'warn'/'good' map to the app's existing danger/warning/success
   palette. 'neutral' (accent/brand blue) is for a savings-style goal that's
   still in progress — not yet met isn't a warning, so it shouldn't render
   as one. */
function tierColor(tier) {
  switch (tier) {
    case 'bad':  return 'var(--danger)'
    case 'warn': return 'var(--warning)'
    case 'good': return 'var(--success)'
    default:     return 'var(--accent)'
  }
}

// Spending-cap semantic — "planned" is a ceiling, higher usage is worse.
// Used for Credit Cards, plain expense categories, and credit-limit
// utilization — anywhere going over 100% is the bad outcome. Landing
// exactly on the cap (100%) is the best case, not a failure, so it stays
// amber ("cutting it close") — red is reserved for pct > 100, matching the
// "left"/"over" text label's own boundary (remaining >= 0 → "left").
function capTier(pct) {
  return pct > 100 ? 'bad' : pct >= 80 ? 'warn' : 'good'
}

function tierBg(tier) {
  switch (tier) {
    case 'bad':  return 'var(--danger-bg)'
    case 'warn': return 'var(--warning-bg)'
    case 'good': return 'var(--success-bg)'
    default:     return 'var(--accent-light)'
  }
}

function BudgetCategoryRow({ row, currency }) {
  const color = tierColor(row.tier)

  // Bills (fixed, non-cardLinked) are a paid/pending fact, not a fillable
  // quantity — a full-width bar next to Credit Cards' full-width "over"
  // bar made "bill settled" and "spending maxed out" look like the same
  // warning at a glance, with only the color telling them apart. A chip
  // reads unambiguously without relying on color alone.
  if (row.mode === 'bill') {
    const chipLabel = row.tier === 'good'
      ? 'Paid'
      : row.tier === 'bad'
        ? `${formatCurrencyInt(Math.abs(row.remaining), currency)} over`
        : `${formatCurrencyInt(row.remaining, currency)} due`
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <CategoryIcon name={row.name} />
        <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {row.name}
        </span>
        <span style={{ fontSize: 10.5, fontWeight: 700, color, background: tierBg(row.tier), padding: '3px 9px', borderRadius: 999, flexShrink: 0, whiteSpace: 'nowrap' }}>
          {chipLabel}
        </span>
      </div>
    )
  }

  // Cap mode (Credit Cards, rollover funds, plain categories) — "how full"
  // is genuinely the right mental model here, so it keeps the bar.
  // Remaining/over reads as "what do I do about this" even with no plan set
  // yet (planned: 0 → remaining is just -actual, shown as "over" — honest,
  // unlike a percentage which silently divides by zero into a fake 0%).
  const label = row.remaining >= 0
    ? `${formatCurrencyInt(row.remaining, currency)} left`
    : `${formatCurrencyInt(Math.abs(row.remaining), currency)} over`
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <CategoryIcon name={row.name} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {row.name}
          </span>
          <span style={{ fontSize: 11, fontWeight: 700, color, flexShrink: 0, whiteSpace: 'nowrap' }}>{label}</span>
        </div>
        <div style={{ height: 4, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${row.barWidth}%`, borderRadius: 999, background: color }} />
        </div>
      </div>
    </div>
  )
}

function buildCallout(sorted) {
  const tight = sorted.filter(a => { const d = daysUntil(a.dueDate); return d !== null && d <= 1 })
  if (tight.length < 2) return null
  const days0 = tight.filter(a => daysUntil(a.dueDate) === 0)
  const days1 = tight.filter(a => daysUntil(a.dueDate) === 1)
  const group = days0.length >= 2 ? days0 : days1
  const when  = days0.length >= 2 ? 'today' : 'tomorrow'
  if (group.length < 2) return null
  const typeCounts = group.reduce((acc, a) => {
    const key = a.type === 'emi_due' ? 'emi' : a.type
    acc[key] = (acc[key] || 0) + 1
    return acc
  }, {})
  const lbls  = { emi: 'EMI', cheque: 'cheque', contract: 'contract', lending: 'repayment' }
  const parts = Object.entries(typeCounts).map(([t, cnt]) => `${cnt} ${cnt > 1 ? (lbls[t] || t) + 's' : lbls[t] || t}`)
  return { text: `${parts.join(' & ')} due ${when}`, urgency: when === 'today' ? 'high' : 'medium', count: group.length }
}

/* ─────────────────────────────────────────────────────────────────────────
   Component
───────────────────────────────────────────────────────────────────────── */
export default function DashboardPage() {
  const [showNotifications, setShowNotifications] = useState(false)
  const [selectedDay, setSelectedDay] = useState(() => toDateInput(new Date()))
  const navigate = useNavigate()

  const { user, calendarToken }  = useAuth()
  const { settings, activeCurrency, setActiveCurrency, theme, toggleTheme, setSearchOpen, openChat, balancesHidden, toggleBalancesHidden } = useApp()

  /* ── data ───────────────────────────────────────────────────────────── */
  const { accounts: allAccounts } = useBankAccounts()
  const accounts     = allAccounts.filter(a => normCurrency(a.currency) === activeCurrency)
  const totalBalance = accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0)

  const { cards: allCards } = useCreditCards()
  const { transactions: allCardTxns } = useCardTransactions()
  const cards = allCards.filter(c => normCurrency(c.currency) === activeCurrency)
  const cardSpend = summarizeCardSpend(cards, allCardTxns)
  const now = new Date()
  const daysInMonth   = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const dayOfMonth    = now.getDate()
  const cardSpendPace = Math.round((cardSpend.spent / dayOfMonth) * daysInMonth)
  const cardSpendTrendPct = cardSpend.spentLastMonth > 0
    ? Math.round(((cardSpend.spent - cardSpend.spentLastMonth) / cardSpend.spentLastMonth) * 100)
    : null

  const { emis: allEmis } = useEMI()
  const emis             = allEmis.filter(e => normCurrency(e.currency) === activeCurrency)
  const activeEMIs       = emis.filter(e => e.status !== 'closed')
  const totalMonthlyEMI  = activeEMIs.reduce((s, e) => s + (e.monthlyAmount || 0), 0)

  /* EMIs due — next payment date per active EMI, soonest first */
  const emiById    = Object.fromEntries(activeEMIs.map(e => [e.id, e]))
  const emiDueRows = calcEmiDueAlerts(activeEMIs, 30)
    .sort((a, b) => (daysUntil(a.dueDate) ?? 999) - (daysUntil(b.dueDate) ?? 999))
    .slice(0, 4)
    .map(a => {
      const emi = emiById[a.id.replace('emidue-', '')]
      return { id: a.id, title: emi?.purpose || 'EMI', amount: emi?.monthlyAmount || 0, days: daysUntil(a.dueDate) }
    })

  const { budget } = useBudget()
  const { groups: budgetGroups } = useBudgetGroups()
  const cardGroup           = budgetGroups.find(g => g.cardLinked)
  const derivedCardActual   = cardGroup ? summarizeCardSpend(cards, allCardTxns, new Date(), { excludeFlagged: true }).spent : 0
  const budgetItems         = applyCardLinkedActual(budget?.items || [], budgetGroups, derivedCardActual, activeCurrency)
  const expenseItems        = budgetItems.filter(i => i.type === 'expense')
  const totalExpensePlanned = expenseItems.reduce((s, i) => s + (i.planned || 0), 0)
  const totalExpenseActual  = expenseItems.reduce((s, i) => s + (i.actual  || 0), 0)
  const budgetPct           = totalExpensePlanned > 0 ? Math.min(100, (totalExpenseActual / totalExpensePlanned) * 100) : 0
  const budgetRemaining     = totalExpensePlanned - totalExpenseActual
  // budgetPct is clamped for bar width — this stays uncapped so "truly over
  // budget" still tiers as bad instead of looking identical to "right at 100%".
  const overallColor        = tierColor(capTier(totalExpensePlanned > 0 ? (totalExpenseActual / totalExpensePlanned) * 100 : 0))

  // Compact grouped rows for the Home page budget cards (mobile + desktop) —
  // icon, name, and a mini progress bar so status reads at a glance without
  // opening the Budget page. The tier depends on what the group actually
  // means: a spending cap (Credit Cards, plain categories, and rollover
  // funds like Emergency — "actual" there is a withdrawal, so more spent is
  // worse, same as a card limit) vs. a bill that's either paid or pending
  // (fixed) — treating those two the same way made "overspent" look
  // identical to "on track".
  const budgetGroupRows = groupItems(budgetItems, budgetGroups).slice(0, 6).map(b => {
    const t = groupTotals(b)
    const pct = t.planned > 0 ? (t.actual / t.planned) * 100 : 0
    const g = b.group
    const isBill = g.fixed && !g.cardLinked
    const tier = isBill
      ? (pct > 110 ? 'bad' : pct >= 100 ? 'good' : 'warn')
      : capTier(pct)
    return { id: g.id, name: g.name, pct, barWidth: Math.min(pct, 100), tier, remaining: t.planned - t.actual, mode: isBill ? 'bill' : 'cap' }
  })

  const { lendings: allLendings } = useLending()
  const lendings       = allLendings.filter(l => normCurrency(l.currency) === activeCurrency)
  const activeLendings = lendings.filter(l => l.status !== 'settled')
  const totalLentOut   = activeLendings.reduce((s, l) => s + (l.balanceRemaining || 0), 0)

  const { borrowings: allBorrowings } = useBorrowing()
  const borrowings       = allBorrowings.filter(b => normCurrency(b.currency) === activeCurrency)
  const activeBorrowings = borrowings.filter(b => b.status !== 'settled')
  const totalBorrowed    = activeBorrowings.reduce((s, b) => s + (b.balanceRemaining || 0), 0)

  /* Total balance hero — sum of bank accounts only. Lending/borrowing are
     shown separately below, not folded into this number. */
  const netWorth = totalBalance

  /* Properties mini-card — one row per owned/rented property, this currency only */
  const { properties: ownedProperties } = useOwnedProperties()
  const { properties: rentedProperties } = useRentedProperties()
  const propertyRows = [
    ...ownedProperties.filter(p => normCurrency(p.currency) === activeCurrency).map(p => ({
      id: p.id, Icon: Building2, tint: '#F0F0FF', color: '#4A4EDB',
      name: [p.buildingName, p.roomNumber].filter(Boolean).join(' · ') || 'Owned property',
      sub: p.tenantName ? `Tenant · ${p.tenantName}` : 'Owner-occupied',
      value: p.tenantName && p.annualRent ? `+${formatCurrency(p.annualRent / 12, activeCurrency)}/mo` : null,
      positive: true,
    })),
    ...rentedProperties.filter(p => normCurrency(p.currency) === activeCurrency).map(p => ({
      id: p.id, Icon: Home, tint: '#FFF4E8', color: '#D68A2E',
      name: p.buildingName || 'Rented home',
      sub: p.landlordName ? `Landlord · ${p.landlordName}` : 'Rented',
      value: p.annualRent ? `−${formatCurrency(p.annualRent / 12, activeCurrency)}/mo` : null,
      positive: false,
    })),
  ].slice(0, 3)

  /* Lending & Borrowing mini-card — most recent open item of each */
  const lendingBorrowingRows = [
    activeLendings[0] && {
      id: activeLendings[0].id, name: activeLendings[0].borrowerName || 'Someone', sub: 'You lent',
      amount: formatCurrency(activeLendings[0].balanceRemaining, activeCurrency), positive: true, tab: 'lending',
    },
    activeBorrowings[0] && {
      id: activeBorrowings[0].id, name: activeBorrowings[0].lenderName || 'Someone', sub: 'You borrowed',
      amount: formatCurrency(activeBorrowings[0].balanceRemaining, activeCurrency), positive: false, tab: 'borrowing',
    },
  ].filter(Boolean)

  /* This week — full Mon-Sun strip, tap a day to see + check off its plans inline */
  const { plans, updateMutation: updatePlanMutation } = usePlans()
  const today     = new Date()
  const todayStr  = toDateInput(today)
  const weekStart = startOfWeek(today, { weekStartsOn: 1 })
  const weekDays  = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(weekStart, i))
  const selectedDayPlans = plans
    .filter(p => p.date === selectedDay)
    .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'))

  const { alerts, count: alertCount } = useAlerts()
  const sortedAlerts = [...alerts].sort((a, b) => (daysUntil(a.dueDate) ?? 9999) - (daysUntil(b.dueDate) ?? 9999))
  const shownAlerts  = sortedAlerts.slice(0, 4)
  const callout      = buildCallout(sortedAlerts)

  /* ── derived ────────────────────────────────────────────────────────── */
  const name     = settings.preferredName?.trim() || user?.displayName?.split(' ')[0] || 'there'
  const initials = (settings.preferredName?.[0] || user?.displayName?.[0] || 'F').toUpperCase()
  const hour     = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const mlabel   = monthLabel(currentMonthKey())

  /* Integer formatter — no decimals for KPI tiles */
  const fmtKpi = (val) => {
    const n = Math.round(val)
    if (activeCurrency === 'INR') return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
    return `AED ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  }

  /* ── style helpers ──────────────────────────────────────────────────── */
  const pillBase = { padding: '0 12px', height: 34, borderRadius: 8, border: 'none', fontFamily: 'inherit', fontSize: 13, fontWeight: 700, cursor: 'pointer', transition: 'all .15s' }
  const pillOn   = { ...pillBase, background: 'var(--text-1)', color: 'var(--surface)' }
  const pillOff  = { ...pillBase, background: 'transparent',   color: 'var(--label)' }

  /* ── sub-components ─────────────────────────────────────────────────── */

  function AlertCallout({ onViewAll }) {
    if (!callout) return null
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', borderRadius: 13, marginBottom: 8 }}>
        <span style={{ position: 'relative', width: 10, height: 10, flexShrink: 0 }}>
          <span className="animate-dirham-pulse" style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'var(--warning)' }} />
          <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'var(--warning)' }} />
        </span>
        <div style={{ flex: 1, fontSize: 14, fontWeight: 800, color: 'var(--text-1)', textTransform: 'capitalize' }}>{callout.text}</div>
        <button onClick={onViewAll} style={{ fontSize: 12, fontWeight: 700, color: 'var(--warning)', background: 'var(--surface)', borderRadius: 8, padding: '6px 11px', border: 'none', cursor: 'pointer', flexShrink: 0 }}>
          View all
        </button>
      </div>
    )
  }

  /* ──────────────────────────────────────────────────────────────────────
     RENDER
  ────────────────────────────────────────────────────────────────────── */
  return (
    <Layout>
      <div className="animate-fade-in">

        {/* ══════════════════════════════════════════════════════════════════
            MOBILE HEADER — greeting + avatar + controls
        ══════════════════════════════════════════════════════════════════ */}
        <div className="md:hidden px-5 pb-6" style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 20px)' }}>
          {/* Row 1: greeting left, search + avatar right */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-3)' }}>{greeting}</div>
              <h1 style={{ margin: '1px 0 0', fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--text-1)', lineHeight: 1.2 }}>
                {name}
              </h1>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <button onClick={() => setSearchOpen(true)}
                style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--surface)', boxShadow: 'var(--shadow-sm)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-1)', cursor: 'pointer' }}>
                <Search size={15} strokeWidth={2} />
              </button>
              {/* Avatar → Settings (standard mobile pattern) */}
              <NavLink to="/settings" style={{ flexShrink: 0, lineHeight: 0, position: 'relative', display: 'inline-block' }}>
                {user?.photoURL ? (
                  <img src={user.photoURL} style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover' }} alt="Settings" />
                ) : (
                  <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--brand-gradient)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, fontSize: 15 }}>
                    {initials}
                  </div>
                )}
                {!calendarToken && (
                  <span
                    title="Google Calendar disconnected"
                    style={{ position: 'absolute', top: -1, right: -1, width: 12, height: 12, borderRadius: '50%', background: 'var(--danger)', border: '2px solid var(--surface)' }}
                  />
                )}
              </NavLink>
            </div>
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            DESKTOP GREETING HEADER
        ══════════════════════════════════════════════════════════════════ */}
        <div className="hidden md:flex items-start justify-between gap-6 px-8 pt-8 pb-6">
          <div>
            <h1 style={{ margin: 0, fontSize: 27, fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--text-1)', lineHeight: 1.2 }}>
              {greeting}, {name}
            </h1>
            <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-2)' }}>
              Here's your money for <span style={{ fontWeight: 700, color: 'var(--text-1)' }}>{mlabel}</span>
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ display: 'flex', gap: 4, padding: 4, background: 'var(--surface-2)', borderRadius: 11 }}>
              {CURRENCIES.map(c => (
                <button key={c.code} onClick={() => setActiveCurrency(c.code)} style={activeCurrency === c.code ? pillOn : pillOff}>
                  {c.label}
                </button>
              ))}
            </div>
            <button onClick={toggleTheme} title="Toggle theme"
              style={{ width: 42, height: 42, flexShrink: 0, borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-2)', cursor: 'pointer' }}>
              {theme === 'dark' ? <Sun size={18} strokeWidth={1.8} /> : <Moon size={18} strokeWidth={1.8} />}
            </button>
            <button onClick={() => setShowNotifications(true)} title="Notifications" style={{ position: 'relative', width: 42, height: 42, flexShrink: 0, borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-2)', cursor: 'pointer' }}>
              <Bell size={18} strokeWidth={1.8} />
              {alertCount > 0 && (
                <span style={{ position: 'absolute', top: 7, right: 8, width: 8, height: 8, borderRadius: '50%', background: 'var(--danger)', border: '2px solid var(--surface)' }} />
              )}
            </button>
            <button onClick={() => setSearchOpen(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 9, height: 42, padding: '0 16px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow-card)', width: 260, cursor: 'pointer', color: 'var(--text-3)', fontSize: 13.5 }}>
              <Search size={16} color="var(--accent)" strokeWidth={1.8} />
              <span>Search anything…</span>
              <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 700, color: 'var(--text-3)', border: '1px solid var(--border)', borderRadius: 6, padding: '2px 6px' }}>⌘K</span>
            </button>
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            KPI CARDS
        ══════════════════════════════════════════════════════════════════ */}

        {/* ══════════════════════════════════════════════════════════════════
            MOBILE: Net worth hero → Budget → Properties → EMIs due → This week
        ══════════════════════════════════════════════════════════════════ */}

        {/* Net worth hero */}
        <div className="md:hidden px-5 pb-3">
          <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 22, padding: 20, background: 'var(--hero-gradient)' }}>
            <div style={{ position: 'absolute', top: -40, right: -40, width: 140, height: 140, borderRadius: '50%', background: 'var(--hero-glow)', pointerEvents: 'none' }} />
            <div style={{ position: 'relative' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'rgba(255,255,255,0.5)' }}>
                  Total balance · {accounts.length} account{accounts.length !== 1 ? 's' : ''}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    onClick={toggleBalancesHidden}
                    aria-label={balancesHidden ? 'Show balances' : 'Hide balances'}
                    style={{ width: 28, height: 28, borderRadius: '50%', background: 'rgba(255,255,255,0.14)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', cursor: 'pointer', flexShrink: 0 }}
                  >
                    {balancesHidden ? <EyeOff size={14} strokeWidth={2} /> : <Eye size={14} strokeWidth={2} />}
                  </button>
                  <FlagCurrencySwitcher size={28} />
                </div>
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 800, letterSpacing: '-0.02em', color: '#fff' }}>
                <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(9px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                  {fmtKpi(netWorth)}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 18, marginTop: 14 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.4)' }}>Lent Out</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>
                    <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(6px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                      {fmtKpi(totalLentOut)}
                    </span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.4)' }}>Borrowed</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>
                    <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(6px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                      {fmtKpi(totalBorrowed)}
                    </span>
                  </div>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginTop: 16 }}>
                <button onClick={() => navigate('/trackers', { state: { tab: 'bank' } })}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, background: 'rgba(255,255,255,0.08)', borderRadius: 12, padding: '9px 0', border: 'none', cursor: 'pointer' }}>
                  <Wallet size={15} color="#fff" strokeWidth={2} />
                  <span style={{ fontSize: 10.5, fontWeight: 600, color: '#fff' }}>Accounts</span>
                </button>
                <button onClick={() => navigate('/trackers', { state: { tab: 'lending' } })}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, background: 'rgba(255,255,255,0.08)', borderRadius: 12, padding: '9px 0', border: 'none', cursor: 'pointer' }}>
                  <TrendingUp size={15} color="#fff" strokeWidth={2} />
                  <span style={{ fontSize: 10.5, fontWeight: 600, color: '#fff' }}>Lend</span>
                </button>
                <button onClick={() => navigate('/trackers', { state: { tab: 'borrowing' } })}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, background: 'rgba(255,255,255,0.08)', borderRadius: 12, padding: '9px 0', border: 'none', cursor: 'pointer' }}>
                  <TrendingDown size={15} color="#fff" strokeWidth={2} />
                  <span style={{ fontSize: 10.5, fontWeight: 600, color: '#fff' }}>Borrow</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Cards this month */}
        {cards.length > 0 && (
          <div className="md:hidden px-5 pb-3">
            <button onClick={() => navigate('/trackers', { state: { tab: 'cards' } })}
              style={{ ...CARD, padding: '14px 16px', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)' }}>
                  <CreditCard size={15} strokeWidth={2} color="var(--text-3)" />
                  Cards · {format(now, 'MMMM')}
                </span>
                <ChevronRight size={16} color="var(--text-3)" />
              </div>
              {cardSpend.spent === 0 ? (
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>No purchases yet this month</p>
              ) : (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--text-1)' }}>
                      <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(7px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                        {formatCurrency(cardSpend.spent, activeCurrency)}
                      </span>
                    </span>
                    {cardSpendTrendPct !== null && (
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: cardSpendTrendPct > 0 ? 'var(--danger)' : 'var(--success)' }}>
                        {cardSpendTrendPct > 0 ? '▲' : '▼'} {Math.abs(cardSpendTrendPct)}% vs last month
                      </span>
                    )}
                  </div>
                  {cardSpend.limit > 0 && (
                    <>
                      {/* Bar width is today's real spend (factual), but its
                          color follows the month-end pace projection, not
                          today's raw %  — otherwise a card at a "safe" 41%
                          on day 12 can sit green while quietly on track to
                          blow the limit by day 30, contradicting the red
                          spend-trend arrow right above it. */}
                      <div style={{ height: 7, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden', margin: '10px 0 6px' }}>
                        <div style={{ height: '100%', width: `${Math.min(100, (cardSpend.spent / cardSpend.limit) * 100)}%`, borderRadius: 999, background: tierColor(capTier((cardSpendPace / cardSpend.limit) * 100)) }} />
                      </div>
                      <p style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-3)', marginBottom: 8 }}>
                        {Math.round((cardSpend.spent / cardSpend.limit) * 100)}% of limit
                        {dayOfMonth < daysInMonth && ` · on pace for ~${formatCurrencyInt(cardSpendPace, activeCurrency)} by month end`}
                      </p>
                    </>
                  )}
                  {cardSpend.topMerchants.length > 0 && (
                    <p style={{ fontSize: 12, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cardSpend.topMerchants.map(m => `${m.name} ${formatCurrencyInt(m.amount, activeCurrency)}`).join(' · ')}
                    </p>
                  )}
                </>
              )}
            </button>
          </div>
        )}

        {/* Month budget — grouped categories at a glance */}
        <div className="md:hidden px-5 pb-3">
          <button onClick={() => navigate('/budget')} style={{ ...CARD, padding: '14px 16px', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: budgetGroupRows.length > 0 ? 12 : 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)' }}>{format(today, 'MMMM')} budget</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: budgetRemaining >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                  {formatCurrencyInt(Math.abs(budgetRemaining), activeCurrency)} {budgetRemaining >= 0 ? 'left' : 'over'}
                </span>
                <ChevronRight size={14} color="var(--text-3)" />
              </span>
            </div>
            {budgetGroupRows.length === 0 ? (
              <>
                <div style={{ height: 7, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden', marginBottom: 10 }}>
                  <div style={{ height: '100%', width: `${budgetPct}%`, borderRadius: 999, background: overallColor }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>
                  <span>{formatCurrencyInt(totalExpenseActual, activeCurrency)} spent</span>
                  <span>{formatCurrencyInt(totalExpensePlanned, activeCurrency)} planned</span>
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {budgetGroupRows.map(row => <BudgetCategoryRow key={row.id} row={row} currency={activeCurrency} />)}
              </div>
            )}
          </button>
        </div>

        {/* Due Soon */}
        <div className="md:hidden px-5 pb-3">
          <div style={{ ...CARD, padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)' }}>Due Soon</span>
              {alerts.length > 4 && (
                <button onClick={() => setShowNotifications(true)}
                  style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>
                  View all
                </button>
              )}
            </div>
            <AlertCallout onViewAll={() => setShowNotifications(true)} />
            {shownAlerts.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '10px 0' }}>
                <BellOff size={20} style={{ color: 'var(--success)', margin: '0 auto 6px' }} />
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>Nothing due soon</p>
              </div>
            ) : shownAlerts.map((a, i) => {
              const DueIcon = TYPE_ICON[a.type] || Clock
              const route   = TYPE_ROUTE[a.type]
              const tab     = TYPE_TAB[a.type]
              const days    = daysUntil(a.dueDate)
              const lbl     = relLabel(days)
              const isTight = days !== null && days <= 1
              return (
                <button key={a.id}
                  onClick={() => route && navigate(route, { state: tab ? { tab } : undefined })}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', width: '100%', background: 'none', border: 'none', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none', cursor: route ? 'pointer' : 'default', textAlign: 'left' }}>
                  <span style={{ width: 32, height: 32, flexShrink: 0, borderRadius: 9, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)' }}>
                    <DueIcon size={15} strokeWidth={1.8} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.title}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.description}</div>
                  </div>
                  {lbl && (
                    <span style={{ flexShrink: 0, fontSize: 10.5, fontWeight: 600, padding: '2px 7px', borderRadius: 999,
                      background: isTight ? (days === 0 ? 'var(--danger-bg)' : 'var(--warning-bg)') : 'transparent',
                      color: isTight ? (days === 0 ? 'var(--danger)' : 'var(--warning)') : 'var(--text-3)' }}>
                      {lbl}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* This week */}
        <div className="md:hidden px-5 pb-3">
          <div style={{ ...CARD, padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)' }}>This week</span>
              <button onClick={() => navigate('/planner', { state: { date: selectedDay } })}
                style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>
                Open
              </button>
            </div>
            <div style={{ display: 'flex', gap: 4, marginBottom: 14 }}>
              {weekDays.map(d => {
                const dateStr = toDateInput(d)
                const isToday    = dateStr === todayStr
                const isSelected = dateStr === selectedDay
                return (
                  <button key={dateStr}
                    onClick={() => setSelectedDay(dateStr)}
                    style={{ flex: 1, textAlign: 'center', padding: '8px 0', borderRadius: 12, border: isSelected && !isToday ? '1.5px solid var(--accent)' : '1.5px solid transparent', cursor: 'pointer',
                      background: isToday ? 'var(--brand-gradient)' : isSelected ? 'var(--accent-light)' : 'var(--surface-2)' }}>
                    <div style={{ fontSize: 9.5, fontWeight: 600, color: isToday ? 'rgba(255,255,255,0.7)' : 'var(--text-3)' }}>{format(d, 'EEE').toUpperCase()}</div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: isToday ? '#fff' : 'var(--text-1)', marginTop: 2 }}>{format(d, 'd')}</div>
                  </button>
                )
              })}
            </div>

            {/* Selected day's plans — check them off right here */}
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>
              {format(fromDateInput(selectedDay), 'EEEE, d MMM')}
            </div>
            {selectedDayPlans.length === 0 ? (
              <p style={{ fontSize: 12.5, color: 'var(--text-3)' }}>No plans for this day</p>
            ) : selectedDayPlans.map((p, i) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
                <button onClick={() => updatePlanMutation.mutate({ id: p.id, data: { done: !p.done } })}
                  style={{ width: 20, height: 20, borderRadius: '50%', flexShrink: 0, border: `1.5px solid ${p.done ? 'var(--success)' : 'var(--border-strong)'}`, background: p.done ? 'var(--success)' : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                  {p.done && <Check size={12} color="#fff" strokeWidth={3} />}
                </button>
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: p.done ? 'var(--text-3)' : 'var(--text-1)', textDecoration: p.done ? 'line-through' : 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.emoji ? `${p.emoji} ` : ''}{p.title}
                </span>
                {p.time && <span style={{ flexShrink: 0, fontSize: 11, color: 'var(--text-3)' }}>{p.time}</span>}
              </div>
            ))}
          </div>
        </div>

        {/* EMIs due */}
        <div className="md:hidden px-5 pb-4">
          <div style={{ ...CARD, padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)' }}>EMIs due</span>
              <button onClick={() => setShowNotifications(true)}
                style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>
                {activeEMIs.length} active
              </button>
            </div>
            {emiDueRows.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '10px 0' }}>
                <BellOff size={20} style={{ color: 'var(--success)', margin: '0 auto 6px' }} />
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>Nothing due soon</p>
              </div>
            ) : emiDueRows.map((e, i) => (
              <div key={e.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: e.days !== null && e.days <= 3 ? '#E4574C' : '#E8B93C', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.title}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{relLabel(e.days)}</div>
                  </div>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', flexShrink: 0 }}>{formatCurrency(e.amount, activeCurrency)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            DESKTOP — Net worth hero + Budget ring
        ══════════════════════════════════════════════════════════════════ */}
        <div className="hidden md:grid px-8 pb-5 gap-5" style={{ gridTemplateColumns: '1.4fr 1fr', alignItems: 'stretch' }}>

          {/* Net worth hero */}
          <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 26, padding: '28px 30px', background: 'var(--hero-gradient)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ position: 'absolute', top: -80, right: -60, width: 280, height: 280, borderRadius: '50%', background: 'var(--hero-glow)', pointerEvents: 'none' }} />
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <span style={{ fontSize: 13.5, fontWeight: 600, color: 'rgba(255,255,255,0.5)' }}>
                Total balance · {accounts.length} account{accounts.length !== 1 ? 's' : ''}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  onClick={toggleBalancesHidden}
                  aria-label={balancesHidden ? 'Show balances' : 'Hide balances'}
                  style={{ width: 30, height: 30, borderRadius: '50%', background: 'rgba(255,255,255,0.1)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', cursor: 'pointer', flexShrink: 0 }}
                >
                  {balancesHidden ? <EyeOff size={14} strokeWidth={2} /> : <Eye size={14} strokeWidth={2} />}
                </button>
                <FlagCurrencySwitcher size={30} />
              </div>
            </div>
            <div style={{ position: 'relative', fontFamily: 'var(--font-display)', fontSize: 42, fontWeight: 800, letterSpacing: '-0.02em', color: '#fff', marginTop: 14 }}>
              <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(10px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                {fmtKpi(netWorth)}
              </span>
            </div>
            <div style={{ position: 'relative', display: 'flex', gap: 34, marginTop: 22 }}>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'rgba(255,255,255,0.4)' }}>Lent Out</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#fff', marginTop: 3 }}>
                  <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(7px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                    {fmtKpi(totalLentOut)}
                  </span>
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'rgba(255,255,255,0.4)' }}>Borrowed</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#fff', marginTop: 3 }}>
                  <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(7px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                    {fmtKpi(totalBorrowed)}
                  </span>
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'rgba(255,255,255,0.4)' }}>Monthly EMI</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#fff', marginTop: 3 }}>{fmtKpi(totalMonthlyEMI)}</div>
              </div>
            </div>
            <div style={{ position: 'relative', display: 'flex', gap: 10, marginTop: 'auto', paddingTop: 24 }}>
              <button onClick={() => navigate('/trackers', { state: { tab: 'bank' } })}
                style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'rgba(255,255,255,0.08)', borderRadius: 999, padding: '9px 16px', border: 'none', cursor: 'pointer' }}
                className="hover:opacity-90">
                <Wallet size={14} color="#fff" strokeWidth={2} />
                <span style={{ fontSize: 12.5, color: '#fff', fontWeight: 700 }}>Accounts</span>
              </button>
              <button onClick={() => navigate('/trackers', { state: { tab: 'lending' } })}
                style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'rgba(255,255,255,0.08)', borderRadius: 999, padding: '9px 16px', border: 'none', cursor: 'pointer' }}
                className="hover:opacity-90">
                <TrendingUp size={14} color="#fff" strokeWidth={2} />
                <span style={{ fontSize: 12.5, color: '#fff', fontWeight: 700 }}>Lend</span>
              </button>
              <button onClick={() => openChat()}
                style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'rgba(255,255,255,0.08)', borderRadius: 999, padding: '9px 16px', border: 'none', cursor: 'pointer' }}
                className="hover:opacity-90">
                <Sparkles size={14} color="#fff" strokeWidth={2} />
                <span style={{ fontSize: 12.5, color: '#fff', fontWeight: 700 }}>Ask AI</span>
              </button>
            </div>
          </div>

          {/* Budget ring */}
          <div style={{ ...CARD, borderRadius: 26, padding: '24px 26px', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
              <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>{mlabel} budget</span>
              <button onClick={() => navigate('/budget')}
                style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-1)', background: 'var(--surface-2)', padding: '5px 11px', borderRadius: 999, border: 'none', cursor: 'pointer' }}>
                View
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
              <div style={{
                width: 100, height: 100, borderRadius: '50%', flexShrink: 0,
                background: `conic-gradient(${overallColor} 0% ${budgetPct}%, var(--surface-2) ${budgetPct}% 100%)`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <div style={{ width: 72, height: 72, borderRadius: '50%', background: 'var(--surface)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>{Math.round(budgetPct)}%</div>
                  <div style={{ fontSize: 9.5, color: 'var(--text-3)', fontWeight: 600 }}>used</div>
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 9 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-3)', fontWeight: 600 }}>Spent</span>
                  <span style={{ fontSize: 12.5, color: 'var(--text-1)', fontWeight: 700 }}>{formatCurrencyInt(totalExpenseActual, activeCurrency)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 9 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-3)', fontWeight: 600 }}>Planned</span>
                  <span style={{ fontSize: 12.5, color: 'var(--text-1)', fontWeight: 700 }}>{formatCurrencyInt(totalExpensePlanned, activeCurrency)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-3)', fontWeight: 600 }}>Remaining</span>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: budgetRemaining >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                    {formatCurrencyInt(Math.abs(budgetRemaining), activeCurrency)}
                  </span>
                </div>
              </div>
            </div>
            {budgetGroupRows.length > 0 && (
              <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--rowline)', display: 'flex', flexDirection: 'column', gap: 13 }}>
                {budgetGroupRows.map(row => <BudgetCategoryRow key={row.id} row={row} currency={activeCurrency} />)}
              </div>
            )}
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            DESKTOP — Properties · EMIs due · Lending & Borrowing
        ══════════════════════════════════════════════════════════════════ */}
        <div className="hidden md:grid px-8 pb-5 grid-cols-3 gap-5">

          {/* Properties */}
          <div style={{ ...CARD, borderRadius: 22, padding: '20px 22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <span className="section-label" style={{ fontSize: 14.5, textTransform: 'none', letterSpacing: 0, fontWeight: 800, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>Properties</span>
              <button onClick={() => navigate('/properties')} style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>View all</button>
            </div>
            {propertyRows.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '14px 0' }}>
                <Building2 size={20} style={{ color: 'var(--text-3)', margin: '0 auto 6px' }} />
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>No properties yet</p>
              </div>
            ) : propertyRows.map((p, i) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 0', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
                <span style={{ width: 38, height: 38, borderRadius: 11, background: p.tint, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <p.Icon size={16} color={p.color} strokeWidth={2} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.sub}</div>
                </div>
                {p.value && (
                  <div style={{ fontSize: 12, fontWeight: 700, flexShrink: 0, color: p.positive ? 'var(--success)' : 'var(--text-1)' }}>{p.value}</div>
                )}
              </div>
            ))}
          </div>

          {/* EMIs due */}
          <div style={{ ...CARD, borderRadius: 22, padding: '20px 22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <span style={{ fontSize: 14.5, fontWeight: 800, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>EMIs due</span>
              <button onClick={() => navigate('/trackers', { state: { tab: 'emi' } })} style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>
                {activeEMIs.length} active
              </button>
            </div>
            {emiDueRows.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '14px 0' }}>
                <BellOff size={20} style={{ color: 'var(--success)', margin: '0 auto 6px' }} />
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>Nothing due soon</p>
              </div>
            ) : emiDueRows.map((e, i) => (
              <div key={e.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 0', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: e.days !== null && e.days <= 3 ? '#E4574C' : '#E8B93C', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{relLabel(e.days)}</div>
                  </div>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', flexShrink: 0 }}>{formatCurrency(e.amount, activeCurrency)}</div>
              </div>
            ))}
          </div>

          {/* Lending & Borrowing */}
          <div style={{ ...CARD, borderRadius: 22, padding: '20px 22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <span style={{ fontSize: 14.5, fontWeight: 800, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>Lending & borrowing</span>
              <button onClick={() => navigate('/trackers', { state: { tab: 'lending' } })} style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>View all</button>
            </div>
            {lendingBorrowingRows.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '14px 0' }}>
                <Users size={20} style={{ color: 'var(--text-3)', margin: '0 auto 6px' }} />
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>Nothing outstanding</p>
              </div>
            ) : lendingBorrowingRows.map((r, i) => (
              <button key={r.id} onClick={() => navigate('/trackers', { state: { tab: r.tab } })}
                style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 0', width: '100%', background: 'none', border: 'none', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none', cursor: 'pointer', textAlign: 'left' }}>
                <span style={{
                  width: 34, height: 34, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 11.5, fontWeight: 800, background: r.positive ? 'var(--accent-light)' : 'var(--danger-bg)', color: r.positive ? 'var(--accent)' : 'var(--danger)',
                }}>
                  {r.name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{r.sub}</div>
                </div>
                <span style={{ fontSize: 12.5, fontWeight: 700, flexShrink: 0, color: r.positive ? 'var(--success)' : 'var(--danger)' }}>
                  {r.positive ? '+' : '−'}{r.amount}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            DESKTOP — This week + Accounts
        ══════════════════════════════════════════════════════════════════ */}
        <div className="hidden md:grid px-8 pb-10 gap-5" style={{ gridTemplateColumns: '2fr 1fr' }}>

          {/* This week */}
          <div style={{ ...CARD, borderRadius: 22, padding: '20px 22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
              <span style={{ fontSize: 14.5, fontWeight: 800, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>This week</span>
              <button onClick={() => navigate('/planner', { state: { date: selectedDay } })}
                style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>
                Open planner
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 8, marginBottom: 16 }}>
              {weekDays.map(d => {
                const dateStr = toDateInput(d)
                const isToday    = dateStr === todayStr
                const isSelected = dateStr === selectedDay
                return (
                  <button key={dateStr}
                    onClick={() => setSelectedDay(dateStr)}
                    style={{ textAlign: 'center', padding: '10px 0', borderRadius: 12, border: isSelected && !isToday ? '1.5px solid var(--accent)' : '1.5px solid transparent', cursor: 'pointer',
                      background: isToday ? 'var(--brand-gradient)' : isSelected ? 'var(--accent-light)' : 'var(--surface-2)' }}>
                    <div style={{ fontSize: 10.5, fontWeight: 600, color: isToday ? 'rgba(255,255,255,0.7)' : 'var(--text-3)' }}>{format(d, 'EEE').toUpperCase()}</div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: isToday ? '#fff' : 'var(--text-1)', marginTop: 3 }}>{format(d, 'd')}</div>
                  </button>
                )
              })}
            </div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>
              {format(fromDateInput(selectedDay), 'EEEE, d MMM')}
            </div>
            {selectedDayPlans.length === 0 ? (
              <p style={{ fontSize: 12.5, color: 'var(--text-3)' }}>No plans for this day</p>
            ) : selectedDayPlans.map((p, i) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
                <button onClick={() => updatePlanMutation.mutate({ id: p.id, data: { done: !p.done } })}
                  style={{ width: 20, height: 20, borderRadius: '50%', flexShrink: 0, border: `1.5px solid ${p.done ? 'var(--success)' : 'var(--border-strong)'}`, background: p.done ? 'var(--success)' : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                  {p.done && <Check size={12} color="#fff" strokeWidth={3} />}
                </button>
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: p.done ? 'var(--text-3)' : 'var(--text-1)', textDecoration: p.done ? 'line-through' : 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.emoji ? `${p.emoji} ` : ''}{p.title}
                </span>
                {p.time && <span style={{ flexShrink: 0, fontSize: 11, color: 'var(--text-3)' }}>{p.time}</span>}
              </div>
            ))}
          </div>

          {/* Accounts */}
          <div style={{ ...CARD, borderRadius: 22 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 22px 14px' }}>
              <span style={{ fontSize: 14.5, fontWeight: 800, color: 'var(--text-1)', fontFamily: 'var(--font-display)' }}>Accounts</span>
              <button onClick={() => navigate('/trackers', { state: { tab: 'bank' } })}
                style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}>
                View all
              </button>
            </div>
            {accounts.length === 0 ? (
              <div style={{ padding: '0 22px 20px', textAlign: 'center' }}>
                <Landmark size={22} style={{ color: 'var(--text-3)', margin: '0 auto 8px' }} />
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>No accounts yet</p>
              </div>
            ) : accounts.map((acc, i) => (
              <div key={acc.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 22px', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
                <BankLogo name={acc.bankName} size={36} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{acc.bankName}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', textTransform: 'capitalize' }}>{acc.accountType}</div>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)', flexShrink: 0 }}>
                  {formatCurrency(acc.balance, activeCurrency)}
                </div>
              </div>
            ))}
          </div>
        </div>

      </div>

      {showNotifications && <NotificationsPanel onClose={() => setShowNotifications(false)} />}
    </Layout>
  )
}

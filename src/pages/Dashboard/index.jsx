import { useState } from 'react'
import { useNavigate, NavLink } from 'react-router-dom'
import { format, startOfWeek, addDays } from 'date-fns'
import {
  Plus, RotateCcw, CreditCard, BarChart2, ArrowUpRight, Check,
  TrendingUp, TrendingDown, Sparkles, Moon, Sun,
  ChevronRight, Landmark, Wallet, BellOff, CalendarClock,
  Receipt, FileText, Users, Clock, Search, Eye, EyeOff,
} from 'lucide-react'
import { Layout } from '@/components/layout/Layout'
import { FlagCurrencySwitcher } from '@/components/shared/FlagCurrencySwitcher'
import { BankLogo } from '@/components/shared/BankLogo'
import { NotificationsPanel } from './NotificationsPanel'
import { useApp } from '@/context/AppContext'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useEMI } from '@/hooks/useEMI'
import { useBudget } from '@/hooks/useBudget'
import { useLending } from '@/hooks/useLending'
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

/* ── KPI icon configs ───────────────────────────────────────────────────── */
const KPI_META = {
  'Bank Balance':   { tint: '#EAF0FF', color: '#5B6CFF', Icon: CreditCard   },
  'Monthly EMI':    { tint: '#F1F2F5', color: '#6b7280', Icon: RotateCcw    },
  'Budget Spent':   { tint: '#FFF1E8', color: '#F08C2E', Icon: BarChart2    },
  'Lent Out':       { tint: '#E9F7EF', color: '#16A663', Icon: ArrowUpRight  },
  'Net This Month': { tint: '#E9F7EF', color: '#16A663', Icon: TrendingUp   },
}

/* ── Quick actions ─────────────────────────────────────────────────────── */
const QUICK_ACTIONS = [
  { label: 'Bank\nAccounts', mobileLabel: 'Banks',     Icon: Landmark,      tint: '#EAF3FF', iconBg: '#2F8AF5', route: '/trackers', state: { tab: 'bank'      } },
  { label: 'Track EMI',      mobileLabel: 'Track EMI', Icon: RotateCcw,     tint: '#FFF1E8', iconBg: '#F08C2E', route: '/trackers', state: { tab: 'emi'       } },
  { label: 'Lending',        mobileLabel: 'Lending',   Icon: TrendingUp,    tint: '#E9F7EF', iconBg: '#16A663', route: '/trackers', state: { tab: 'lending'   } },
  { label: 'Borrowing',      mobileLabel: 'Borrowing', Icon: TrendingDown,  tint: '#F3EEFF', iconBg: '#6F53FF', route: '/trackers', state: { tab: 'borrowing' } },
]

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
  const [balancesHidden, setBalancesHidden] = useState(false)
  const navigate = useNavigate()

  const { user, calendarToken }  = useAuth()
  const { settings, activeCurrency, setActiveCurrency, theme, toggleTheme, setSearchOpen, openChat } = useApp()

  /* ── data ───────────────────────────────────────────────────────────── */
  const { accounts: allAccounts } = useBankAccounts()
  const accounts     = allAccounts.filter(a => normCurrency(a.currency) === activeCurrency)
  const totalBalance = accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0)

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
  const budgetItems         = budget?.items || []
  const expenseItems        = budgetItems.filter(i => i.type === 'expense')
  const incomeItems         = budgetItems.filter(i => i.type === 'income')
  const totalExpensePlanned = expenseItems.reduce((s, i) => s + (i.planned || 0), 0)
  const totalExpenseActual  = expenseItems.reduce((s, i) => s + (i.actual  || 0), 0)
  const totalIncomeActual   = incomeItems.reduce((s, i)  => s + (i.actual  || 0), 0)
  const netActual           = totalIncomeActual - totalExpenseActual
  const budgetPct           = totalExpensePlanned > 0 ? Math.min(100, (totalExpenseActual / totalExpensePlanned) * 100) : 0

  const { lendings: allLendings } = useLending()
  const lendings       = allLendings.filter(l => normCurrency(l.currency) === activeCurrency)
  const activeLendings = lendings.filter(l => l.status !== 'settled')
  const totalLentOut   = activeLendings.reduce((s, l) => s + (l.balanceRemaining || 0), 0)

  /* Net worth hero — Available (bank balance) + Lent Out, summed */
  const netWorth = totalBalance + totalLentOut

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

  const fourthCard = totalLentOut > 0
    ? { label: 'Lent Out',       value: fmtKpi(totalLentOut),                                          sub: 'outstanding balance',                    onClick: () => navigate('/trackers', { state: { tab: 'lending' } }) }
    : { label: 'Net This Month', value: (netActual >= 0 ? '' : '−') + fmtKpi(Math.abs(netActual)),     sub: netActual >= 0 ? 'income over expenses' : 'over budget', onClick: () => navigate('/budget') }

  const kpiCards = [
    { label: 'Bank Balance', value: fmtKpi(totalBalance),       sub: `${accounts.length} account${accounts.length !== 1 ? 's' : ''} active`,      onClick: () => navigate('/trackers', { state: { tab: 'bank' } }) },
    { label: 'Monthly EMI',  value: fmtKpi(totalMonthlyEMI),    sub: `${activeEMIs.length} active loan${activeEMIs.length !== 1 ? 's' : ''}`,      onClick: () => navigate('/trackers', { state: { tab: 'emi'  } }) },
    { label: 'Budget Spent', value: fmtKpi(totalExpenseActual), sub: `of ${fmtKpi(totalExpensePlanned)} ceiling`,                                   onClick: () => navigate('/budget'), budgetPct },
    fourthCard,
  ]

  /* Money Pulse — top budget items as a transaction feed */
  const pulseItems = [
    ...incomeItems.filter(i => (i.actual || 0) > 0).sort((a, b) => b.actual - a.actual).slice(0, 3)
      .map(i => ({ name: i.category || 'Income',  sub: 'Income',               amount: `+${formatCurrency(i.actual, activeCurrency)}`, positive: true  })),
    ...expenseItems.filter(i => (i.actual || 0) > 0).sort((a, b) => b.actual - a.actual).slice(0, 3)
      .map(i => ({ name: i.category || 'Expense', sub: i.category || 'Expense', amount: `−${formatCurrency(i.actual, activeCurrency)}`, positive: false })),
  ].slice(0, 6)

  /* ── style helpers ──────────────────────────────────────────────────── */
  const pillBase = { padding: '0 12px', height: 34, borderRadius: 8, border: 'none', fontFamily: 'inherit', fontSize: 13, fontWeight: 700, cursor: 'pointer', transition: 'all .15s' }
  const pillOn   = { ...pillBase, background: 'var(--text-1)', color: 'var(--surface)' }
  const pillOff  = { ...pillBase, background: 'transparent',   color: 'var(--label)' }

  /* ── sub-components ─────────────────────────────────────────────────── */

  /* Desktop KPI card — with icon tile */
  function KpiCard({ label, value, sub, onClick, budgetPct }) {
    const { tint, color, Icon } = KPI_META[label] || KPI_META['Net This Month']
    return (
      <button onClick={onClick} style={{ ...CARD, padding: 20, textAlign: 'left', width: '100%', cursor: 'pointer' }}
        className="transition-all duration-150 hover:shadow-md active:scale-[0.99] focus:outline-none">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.10em', textTransform: 'uppercase', color: 'var(--label)' }}>{label}</span>
          <span style={{ width: 30, height: 30, borderRadius: 9, background: tint, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon size={14} color={color} strokeWidth={2} />
          </span>
        </div>
        <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.035em', lineHeight: 1, color: 'var(--text-1)' }}>{value}</div>
        {budgetPct !== undefined ? (
          <>
            <div style={{ marginTop: 10, height: 6, background: 'var(--surface-2)', borderRadius: 999, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${budgetPct}%`, background: 'linear-gradient(90deg,#F08C2E,#f5a623)', borderRadius: 999 }} />
            </div>
            <div style={{ marginTop: 7, fontSize: 12, color: 'var(--text-2)', opacity: 0.7 }}>{sub}</div>
          </>
        ) : (
          <div style={{ marginTop: 8, fontSize: 12.5, color: 'var(--text-2)', opacity: 0.7 }}>{sub}</div>
        )}
      </button>
    )
  }

  function QuickActionTile({ label, Icon, tint, iconBg, route, state: navState }) {
    const lines = label.split('\n')
    return (
      <button onClick={() => navigate(route, navState ? { state: navState } : undefined)}
        style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: 14, background: tint, borderRadius: 13, cursor: 'pointer', border: 'none', textAlign: 'left', transition: 'transform .15s, opacity .15s' }}
        className="hover:opacity-90 active:scale-[0.96]">
        <span style={{ width: 34, height: 34, borderRadius: 10, background: iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon size={16} color="#fff" strokeWidth={2.2} />
        </span>
        <span style={{ fontSize: 11.5, fontWeight: 700, lineHeight: 1.25, color: 'var(--text-1)' }}>
          {lines.map((l, i) => <span key={i}>{l}{i < lines.length - 1 && <br />}</span>)}
        </span>
      </button>
    )
  }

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
        <div className="md:hidden px-5 pb-6" style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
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

        {/* Desktop: full cards with icon tile */}
        <div className="hidden md:grid md:grid-cols-4 px-8 pb-4 gap-4">
          {kpiCards.map(card => <KpiCard key={card.label} {...card} />)}
        </div>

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
                  Net worth · {accounts.length} account{accounts.length !== 1 ? 's' : ''}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FlagCurrencySwitcher size={28} />
                  <button
                    onClick={() => setBalancesHidden(v => !v)}
                    aria-label={balancesHidden ? 'Show balances' : 'Hide balances'}
                    style={{ width: 28, height: 28, borderRadius: '50%', background: 'rgba(255,255,255,0.14)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', cursor: 'pointer', flexShrink: 0 }}
                  >
                    {balancesHidden ? <EyeOff size={14} strokeWidth={2} /> : <Eye size={14} strokeWidth={2} />}
                  </button>
                </div>
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 800, letterSpacing: '-0.02em', color: '#fff' }}>
                <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(9px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                  {fmtKpi(netWorth)}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 18, marginTop: 14 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.4)' }}>Available</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>
                    <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(6px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                      {fmtKpi(totalBalance)}
                    </span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.4)' }}>Lent Out</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>
                    <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(6px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                      {fmtKpi(totalLentOut)}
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

        {/* Month budget */}
        <div className="md:hidden px-5 pb-3">
          <button onClick={() => navigate('/budget')} style={{ ...CARD, padding: '14px 16px', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)' }}>{format(today, 'MMMM')} budget</span>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>{Math.round(budgetPct)}% used</span>
            </div>
            <div style={{ height: 7, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden', marginBottom: 10 }}>
              <div style={{ height: '100%', width: `${budgetPct}%`, borderRadius: 999, background: 'var(--brand-gradient)' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>
              <span>{formatCurrencyInt(totalExpenseActual, activeCurrency)} spent</span>
              <span>{formatCurrencyInt(totalExpensePlanned, activeCurrency)} planned</span>
            </div>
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
            DESKTOP BENTO ROW — Quick Actions + Due Soon
        ══════════════════════════════════════════════════════════════════ */}
        <div className="hidden md:grid px-8 pb-4 gap-4" style={{ gridTemplateColumns: '3fr 9fr' }}>

          {/* Quick Actions */}
          <div style={{ ...CARD, padding: 20 }}>
            <div className="section-label" style={{ marginBottom: 16 }}>Quick Actions</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
              {QUICK_ACTIONS.map(a => <QuickActionTile key={a.label} {...a} />)}
            </div>
            <button onClick={() => openChat()}
              style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '13px 14px', width: '100%', background: '#F3EEFF', borderRadius: 13, border: 'none', cursor: 'pointer', transition: 'opacity .15s' }}
              className="hover:opacity-90 active:scale-[0.98]">
              <span style={{ width: 34, height: 34, borderRadius: 10, background: '#6F53FF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Sparkles size={16} color="#fff" strokeWidth={1.8} />
              </span>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-1)' }}>Ask AI</span>
            </button>
          </div>

          {/* Due Soon */}
          <div style={{ ...CARD, padding: 20, display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="section-label">Due Soon</span>
                {alerts.length > 0 && (
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--warning)', background: 'var(--warning-bg)', padding: '2px 7px', borderRadius: 999 }}>
                    {alerts.length}
                  </span>
                )}
              </div>
              {alerts.length > 4 && (
                <button onClick={() => setShowNotifications(true)}
                  style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', cursor: 'pointer', background: 'none', border: 'none' }}>
                  View all
                </button>
              )}
            </div>
            <AlertCallout onViewAll={() => setShowNotifications(true)} />
            {shownAlerts.length === 0 ? (
              <div style={{ padding: '32px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--success-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <BellOff size={18} color="var(--success)" />
                </div>
                <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>Nothing due soon</p>
                <p style={{ fontSize: 11, color: 'var(--text-3)', textAlign: 'center', maxWidth: 220 }}>
                  Upcoming EMIs, cheques and repayments will appear here.
                </p>
              </div>
            ) : (
              <div>
                {shownAlerts.map((a, i) => {
                  const DueIcon = TYPE_ICON[a.type] || Clock
                  const route   = TYPE_ROUTE[a.type]
                  const tab     = TYPE_TAB[a.type]
                  const days    = daysUntil(a.dueDate)
                  const lbl     = relLabel(days)
                  const isTight = days !== null && days <= 1
                  return (
                    <button key={a.id}
                      onClick={() => route && navigate(route, { state: tab ? { tab } : undefined })}
                      disabled={!route}
                      style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '12px 4px', borderBottom: i < shownAlerts.length - 1 ? '1px solid var(--rowline)' : 'none', width: '100%', background: 'none', border: 'none', borderBottom: i < shownAlerts.length - 1 ? '1px solid var(--rowline)' : 'none', cursor: route ? 'pointer' : 'default', textAlign: 'left' }}
                      className="hover:bg-[var(--surface-2)] transition-colors rounded-lg px-2">
                      <span style={{ width: 36, height: 36, flexShrink: 0, borderRadius: 10, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)' }}>
                        <DueIcon size={16} strokeWidth={1.8} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.title}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.description}</div>
                      </div>
                      {lbl && (
                        <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999,
                          background: isTight ? (days === 0 ? 'var(--danger-bg)' : 'var(--warning-bg)') : 'transparent',
                          color: isTight ? (days === 0 ? 'var(--danger)' : 'var(--warning)') : 'var(--text-3)' }}>
                          {lbl}
                        </span>
                      )}
                      {route && <ChevronRight size={15} style={{ flexShrink: 0, color: 'var(--text-3)', opacity: 0.4 }} />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            BOTTOM ROW — Bank Accounts + Money Pulse
        ══════════════════════════════════════════════════════════════════ */}
        <div className="hidden md:grid px-8 pb-10 grid-cols-2 gap-4">

          {/* Bank Accounts */}
          <div style={CARD}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px 14px' }}>
              <span className="section-label">Bank Accounts</span>
              <button onClick={() => navigate('/trackers', { state: { tab: 'bank' } })}
                style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', cursor: 'pointer', background: 'none', border: 'none' }}>
                Manage
              </button>
            </div>
            {accounts.length === 0 ? (
              <div style={{ padding: '20px', textAlign: 'center' }}>
                <Landmark size={24} style={{ color: 'var(--text-3)', margin: '0 auto 8px' }} />
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>No accounts yet</p>
                <button onClick={() => navigate('/trackers', { state: { tab: 'bank' } })}
                  style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', marginTop: 4 }}>
                  Add account →
                </button>
              </div>
            ) : accounts.map((acc, i) => (
              <div key={acc.id} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '13px 20px', borderBottom: i < accounts.length - 1 ? '1px solid var(--rowline)' : 'none' }}>
                <BankLogo name={acc.bankName} size={38} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{acc.bankName}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-3)', textTransform: 'capitalize' }}>{acc.accountType}</div>
                </div>
                <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-1)', flexShrink: 0 }}>
                  {formatCurrency(acc.balance, activeCurrency)}
                </div>
              </div>
            ))}
          </div>

          {/* Money Pulse */}
          <div style={CARD}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px 14px' }}>
              <span className="section-label">Money Pulse</span>
              <button onClick={() => navigate('/budget')}
                style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', cursor: 'pointer', background: 'none', border: 'none' }}>
                All activity
              </button>
            </div>
            {pulseItems.length === 0 ? (
              <div style={{ padding: '20px', textAlign: 'center' }}>
                <p style={{ fontSize: 12, color: 'var(--text-3)' }}>No budget activity yet</p>
                <button onClick={() => navigate('/budget')}
                  style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', marginTop: 4 }}>
                  Add budget items →
                </button>
              </div>
            ) : pulseItems.map((item, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '11px 20px', borderBottom: i < pulseItems.length - 1 ? '1px solid var(--rowline)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{item.sub}</div>
                </div>
                <span style={{ fontSize: 12.5, fontWeight: 700, flexShrink: 0, padding: '4px 10px', borderRadius: 8, color: item.positive ? '#16A663' : '#E05656', background: item.positive ? '#E9F7EF' : '#FDECEC' }}>
                  {item.amount}
                </span>
              </div>
            ))}
          </div>
        </div>

      </div>

      {showNotifications && <NotificationsPanel onClose={() => setShowNotifications(false)} />}
    </Layout>
  )
}

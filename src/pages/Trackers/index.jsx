import { useState, useRef, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Layout } from '@/components/layout/Layout'
import { Header } from '@/components/layout/Header'
import EMIPage from './EMI'
import BankBalancesPage from './BankBalances'
import CreditCardsPage from './CreditCards'
import LendingPage from './Lending'
import BorrowingPage from './Borrowing'

const TABS = [
  { id: 'bank',      label: 'Bank Accounts' },
  { id: 'cards',     label: 'Credit Cards'  },
  { id: 'emi',       label: 'EMI Tracker'   },
  { id: 'lending',   label: 'Lending'        },
  { id: 'borrowing', label: 'Borrowing'      },
]

export default function TrackersPage() {
  const location = useLocation()
  const initialTab = TABS.some(t => t.id === location.state?.tab) ? location.state.tab : 'bank'
  const [tab, setTab] = useState(initialTab)
  const tabRefs = useRef({})

  // Re-sync tab when navigated here again with a new target tab (e.g. from
  // global search) while already mounted on this route — location.state
  // changes but the component doesn't remount, so the initial-state trick alone misses it.
  // Adjusted during render (not in an effect) per React's "adjusting state on prop change" pattern.
  const [syncedKey, setSyncedKey] = useState(location.key)
  if (location.key !== syncedKey) {
    setSyncedKey(location.key)
    if (TABS.some(t => t.id === location.state?.tab)) setTab(location.state.tab)
  }

  // Auto-scroll active tab into view when it changes (fixes clipping on mobile)
  useEffect(() => {
    tabRefs.current[tab]?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [tab])

  return (
    <Layout>
      {/* Mobile header */}
      <Header className="md:hidden" flat title="Trackers" />

      {/* Desktop inline header */}
      <div className="hidden md:flex items-start justify-between gap-6 px-8 pt-8 pb-0">
        <div>
          <h1 style={{ margin: 0, fontSize: 27, fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--text-1)', lineHeight: 1.2 }}>
            Trackers
          </h1>
          <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-2)' }}>
            Monitor your EMIs, accounts, and money flow
          </p>
        </div>
      </div>

      {/* ── MOBILE tabs: equal-width, no scroll needed ─────────────────── */}
      <div className="md:hidden px-5 mt-5" style={{ borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex' }}>
          {TABS.map(t => {
            const isActive = tab === t.id
            const mobileLabel = { bank: 'Bank', cards: 'Cards', emi: 'EMI', lending: 'Lending', borrowing: 'Borrowing' }[t.id]
            return (
              <button
                key={t.id}
                ref={el => { tabRefs.current[t.id] = el }}
                onClick={() => setTab(t.id)}
                style={{
                  flex: 1,
                  height: 40,
                  fontSize: 13,
                  fontWeight: isActive ? 700 : 500,
                  color: isActive ? 'var(--text-1)' : 'var(--text-2)',
                  background: 'none', border: 'none',
                  borderBottom: `2.5px solid ${isActive ? 'var(--accent)' : 'transparent'}`,
                  marginBottom: -1, cursor: 'pointer',
                  transition: 'color .15s, border-color .15s',
                  fontFamily: 'inherit', whiteSpace: 'nowrap',
                  padding: 0, textAlign: 'center',
                }}
              >
                {mobileLabel}
              </button>
            )
          })}
        </div>
      </div>

      {/* ── DESKTOP tabs: full labels, scrollable ────────────────────────── */}
      <div className="hidden md:block px-8 mt-6 overflow-x-auto scrollbar-none" style={{ borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', gap: 0, minWidth: 'max-content', paddingRight: 20 }}>
          {TABS.map(t => {
            const isActive = tab === t.id
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                style={{
                  height: 42, padding: '0 4px', marginRight: 24,
                  fontSize: 14, fontWeight: isActive ? 700 : 500,
                  color: isActive ? 'var(--text-1)' : 'var(--text-2)',
                  background: 'none', border: 'none',
                  borderBottom: `2.5px solid ${isActive ? 'var(--accent)' : 'transparent'}`,
                  marginBottom: -1, cursor: 'pointer',
                  transition: 'color .15s, border-color .15s',
                  fontFamily: 'inherit', whiteSpace: 'nowrap', letterSpacing: '-0.01em',
                }}
                onMouseEnter={e => { if (!isActive) e.currentTarget.style.color = 'var(--text-1)' }}
                onMouseLeave={e => { if (!isActive) e.currentTarget.style.color = 'var(--text-2)' }}
              >
                {t.label}
              </button>
            )
          })}
        </div>
      </div>

      {tab === 'bank'      && <BankBalancesPage />}
      {tab === 'cards'     && <CreditCardsPage />}
      {tab === 'emi'       && <EMIPage />}
      {tab === 'lending'   && <LendingPage />}
      {tab === 'borrowing' && <BorrowingPage />}
    </Layout>
  )
}

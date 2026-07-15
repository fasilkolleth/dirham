import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Layout } from '@/components/layout/Layout'
import { Header } from '@/components/layout/Header'
import OwnedPropertySection from './Owned'
import RentedPropertySection from './Rented'

const TABS = [
  { id: 'owned',  label: 'Owned Property' },
  { id: 'rented', label: 'Rented Home' },
]

export default function PropertiesPage() {
  const location = useLocation()
  const initialTab = TABS.some(t => t.id === location.state?.tab) ? location.state.tab : 'owned'
  const [tab, setTab] = useState(initialTab)

  // Re-sync when navigated here again with a new target tab (e.g. from global
  // search), adjusted during render per React's "adjusting state on prop change" pattern.
  const [syncedKey, setSyncedKey] = useState(location.key)
  if (location.key !== syncedKey) {
    setSyncedKey(location.key)
    if (TABS.some(t => t.id === location.state?.tab)) setTab(location.state.tab)
  }

  return (
    <Layout>

      {/* Mobile header */}
      <Header className="md:hidden" flat title="Properties" hideCurrency />

      {/* Desktop inline header */}
      <div className="hidden md:block px-8 pt-8 pb-0">
        <h1 style={{ margin: 0, fontSize: 27, fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--text-1)', lineHeight: 1.2 }}>
          Properties
        </h1>
        <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-2)' }}>
          Your owned apartment and rented home
        </p>
      </div>

      {/* ── Tab bar — underline style, all screen sizes ─────────────── */}
      <div className="px-5 md:px-8 mt-5 md:mt-6" style={{ borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', gap: 0 }}>
          {TABS.map(t => {
            const isActive = tab === t.id
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                style={{
                  position: 'relative',
                  height: 42,
                  padding: '0 4px',
                  marginRight: 28,
                  fontSize: 14,
                  fontWeight: isActive ? 700 : 500,
                  color: isActive ? 'var(--text-1)' : 'var(--text-2)',
                  background: 'none',
                  border: 'none',
                  borderBottom: `2.5px solid ${isActive ? 'var(--accent)' : 'transparent'}`,
                  marginBottom: -1,
                  cursor: 'pointer',
                  transition: 'color .15s, border-color .15s',
                  fontFamily: 'inherit',
                  whiteSpace: 'nowrap',
                  letterSpacing: '-0.01em',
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

      {/* Active section */}
      <div className="px-5 md:px-8 pt-6 pb-10 md:pb-12 animate-fade-in">
        {tab === 'owned'  && <OwnedPropertySection />}
        {tab === 'rented' && <RentedPropertySection />}
      </div>

    </Layout>
  )
}

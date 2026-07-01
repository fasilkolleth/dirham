import { useApp } from '@/context/AppContext'
import { CURRENCIES } from '@/utils/currencies'

export function CurrencySwitcher() {
  const { activeCurrency, setActiveCurrency } = useApp()
  if (CURRENCIES.length < 2) return null

  return (
    <div style={{
      display: 'inline-flex', alignItems: 'center',
      background: 'var(--surface-2)', borderRadius: 11, padding: 3, flexShrink: 0,
    }}>
      {CURRENCIES.map(c => (
        <button
          key={c.code}
          onClick={() => setActiveCurrency(c.code)}
          aria-pressed={activeCurrency === c.code}
          style={{
            height: 32, padding: '0 11px',
            borderRadius: 8,
            fontSize: 12.5, fontWeight: 700,
            fontFamily: 'inherit',
            border: 'none', cursor: 'pointer',
            transition: 'all .15s',
            background: activeCurrency === c.code ? 'var(--text-1)' : 'transparent',
            color:      activeCurrency === c.code ? 'var(--surface)'  : 'var(--label)',
          }}
        >
          {c.label}
        </button>
      ))}
    </div>
  )
}

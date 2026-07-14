import { useApp } from '@/context/AppContext'
import { CURRENCIES } from '@/utils/currencies'
import { CountryFlag } from './CountryFlag'

/* Tappable flag badge that cycles the active currency — used on the Dashboard hero card
   (dark surface, so the focus/press ring is white via the .flag-toggle class). */
export function FlagCurrencySwitcher({ size = 20 }) {
  const { activeCurrency, setActiveCurrency } = useApp()
  if (CURRENCIES.length < 2) return null

  const next = () => setActiveCurrency(CURRENCIES[(CURRENCIES.findIndex(c => c.code === activeCurrency) + 1) % CURRENCIES.length].code)

  return (
    <span
      role="button" tabIndex={0}
      className="flag-toggle"
      onClick={next}
      onKeyDown={e => e.key === 'Enter' && next()}
      title={`Switch to ${CURRENCIES.find(c => c.code !== activeCurrency)?.label}`}
      style={{ display: 'inline-flex', lineHeight: 0, cursor: 'pointer', borderRadius: '50%' }}
    >
      <CountryFlag currency={activeCurrency} size={size} />
    </span>
  )
}

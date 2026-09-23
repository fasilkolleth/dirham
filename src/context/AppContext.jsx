import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { getSettings } from '@/services/firestore'
import { normCurrency } from '@/utils/currencies'

const AppContext = createContext(null)

export const DEFAULT_SETTINGS = {
  theme: 'light',
  currency: 'AED',
  preferredName: '',
  emiWarningDays: 90,
  emiDueWarningDays: 5,
  chequeWarningDays: 7,
  ownedContractWarningDays: 60,
  rentedContractWarningDays: 60,
  lendingWarningDays: 7,
  dateFormat: 'DD MMM YYYY',
  // Google Calendar reminder defaults
  emiCalendar:            'early_and_due',
  emiDueCalendar:         'due_date',
  chequeCalendar:         'early_and_due',
  ownedContractCalendar:  'early_and_due',
  rentedContractCalendar: 'early_and_due',
  lendingCalendar:        'due_date',
  borrowingWarningDays:   7,
  borrowingCalendar:      'due_date',
  calendarReminderTime:   '09:00',
}

export function AppProvider({ children }) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'light')
  // Privacy mode — blurs sensitive balance figures wherever they're shown. Persisted
  // per device so it survives reloads/app reopens.
  const [balancesHidden, setBalancesHidden] = useState(() => localStorage.getItem('balancesHidden') === 'true')
  const toggleBalancesHidden = () => setBalancesHidden(v => {
    const next = !v
    localStorage.setItem('balancesHidden', String(next))
    return next
  })
  // Active currency = which money "world" the app is scoped to. Persisted per
  // device; the whole app filters/formats to this until changed.
  const [activeCurrency, setActiveCurrencyState] = useState(() => normCurrency(localStorage.getItem('activeCurrency')))
  const setActiveCurrency = (c) => {
    const next = normCurrency(c)
    setActiveCurrencyState(next)
    localStorage.setItem('activeCurrency', next)
  }

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('theme', theme)
  }, [theme])

  const loadSettings = useCallback(async () => {
    try {
      const snap = await getSettings()
      if (snap.exists()) {
        const data = snap.data()
        setSettings({ ...DEFAULT_SETTINGS, ...data })
        if (data.theme) {
          setTheme(data.theme)
        }
      }
    } catch {
      // use defaults if offline
    }
  }, [])

  useEffect(() => { loadSettings() }, [loadSettings])

  const toggleTheme = () => setTheme(t => t === 'light' ? 'dark' : 'light')

  // Global command-palette search (⌘K) and the AI assistant it can fall back
  // to — centralized here so any screen or shortcut can trigger either.
  const [searchOpen, setSearchOpen] = useState(false)
  const [chatState, setChatState] = useState({ open: false, question: '' })
  const openChat = useCallback((question = '') => {
    setChatState({ open: true, question })
    setSearchOpen(false)
  }, [])
  const closeChat = useCallback(() => setChatState({ open: false, question: '' }), [])

  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(v => !v)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  return (
    <AppContext.Provider value={{
      settings, setSettings, theme, toggleTheme, activeCurrency, setActiveCurrency, loadSettings,
      searchOpen, setSearchOpen, chatState, openChat, closeChat,
      balancesHidden, toggleBalancesHidden,
    }}>
      {children}
    </AppContext.Provider>
  )
}

export const useApp = () => {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProvider')
  return ctx
}

import { useMemo } from 'react'
import { useBudget } from './useBudget'
import { useEMI } from './useEMI'
import { useLending } from './useLending'
import { useBorrowing } from './useBorrowing'
import { useBankAccounts } from './useBankAccounts'
import { useOwnedProperties, useRentedProperties } from './useProperties'

// Substring match beats fuzzy subsequence match; earlier position beats later.
function fieldScore(text, q) {
  if (!text) return 0
  const t = String(text).toLowerCase()
  const idx = t.indexOf(q)
  if (idx === 0) return 100
  if (idx > 0) return 70
  let cursor = 0
  for (const ch of q) {
    const found = t.indexOf(ch, cursor)
    if (found === -1) return 0
    cursor = found + 1
  }
  return 30 // fuzzy subsequence — e.g. "hsbc" matching "H.S.B.C Bank"
}

function entryScore(entry, q) {
  return Math.max(
    fieldScore(entry.title, q),
    fieldScore(entry.subtitle, q) * 0.9,
    fieldScore(entry.keywords, q) * 0.8,
  )
}

/**
 * Aggregates every module already loaded via React Query/onSnapshot hooks into
 * one flat, searchable index. No extra fetches — reuses the same live data the
 * rest of the app renders, so results are always as fresh as the screens are.
 */
export function useGlobalSearch(query) {
  const { budget } = useBudget()
  const { emis } = useEMI()
  const { lendings } = useLending()
  const { borrowings } = useBorrowing()
  const { accounts } = useBankAccounts()
  const { properties: ownedProperties } = useOwnedProperties()
  const { properties: rentedProperties } = useRentedProperties()

  const index = useMemo(() => {
    const entries = []

    for (const item of budget?.items || []) {
      if (!item.category) continue
      entries.push({
        id: `budget-${item.id}`, type: 'budget', title: item.category,
        subtitle: item.type === 'income' ? 'Income · Budget' : 'Expense · Budget',
        keywords: item.notes, amount: item.actual, currency: budget?.currency,
        route: '/budget',
      })
    }

    for (const e of emis) {
      entries.push({
        id: `emi-${e.id}`, type: 'emi', title: e.lender || 'EMI',
        subtitle: [e.purpose, e.status === 'closed' ? 'Closed' : 'Active'].filter(Boolean).join(' · '),
        keywords: e.notes, amount: e.monthlyAmount, currency: e.currency,
        route: '/trackers', navState: { tab: 'emi' },
      })
    }

    for (const l of lendings) {
      entries.push({
        id: `lending-${l.id}`, type: 'lending', title: l.borrowerName || 'Lending',
        subtitle: `Lent · ${l.status === 'settled' ? 'Settled' : 'Active'}`,
        amount: l.balanceRemaining, currency: l.currency,
        route: '/trackers', navState: { tab: 'lending' },
      })
    }

    for (const b of borrowings) {
      entries.push({
        id: `borrowing-${b.id}`, type: 'borrowing', title: b.lenderName || 'Borrowing',
        subtitle: `Borrowed · ${b.status === 'settled' ? 'Settled' : 'Active'}`,
        amount: b.balanceRemaining, currency: b.currency,
        route: '/trackers', navState: { tab: 'borrowing' },
      })
    }

    for (const a of accounts) {
      entries.push({
        id: `bank-${a.id}`, type: 'bank', title: a.bankName || 'Bank Account',
        subtitle: a.accountType ? a.accountType[0].toUpperCase() + a.accountType.slice(1) : 'Bank Account',
        amount: a.balance, currency: a.currency,
        route: '/trackers', navState: { tab: 'bank' },
      })
    }

    for (const p of ownedProperties) {
      entries.push({
        id: `owned-${p.id}`, type: 'owned', title: p.buildingName || 'Property',
        subtitle: [p.roomNumber, p.location].filter(Boolean).join(' · ') || 'Owned property',
        keywords: p.tenantName, amount: p.annualRent, currency: p.currency,
        route: '/properties', navState: { tab: 'owned' },
      })
    }

    for (const p of rentedProperties) {
      entries.push({
        id: `rented-${p.id}`, type: 'rented', title: p.buildingName || 'Property',
        subtitle: p.location || 'Rented property',
        keywords: p.landlordName, amount: p.annualRent, currency: p.currency,
        route: '/properties', navState: { tab: 'rented' },
      })
    }

    return entries
  }, [budget, emis, lendings, borrowings, accounts, ownedProperties, rentedProperties])

  return useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return index
      .map(entry => ({ entry, s: entryScore(entry, q) }))
      .filter(({ s }) => s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 30)
      .map(({ entry }) => entry)
  }, [index, query])
}

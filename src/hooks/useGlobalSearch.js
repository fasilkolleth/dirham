import { useState, useEffect, useMemo } from 'react'
import { collection, collectionGroup, onSnapshot } from 'firebase/firestore'
import { db } from '@/services/firebase'
import { listBudgets } from '@/services/firestore'
import { useBudget } from './useBudget'
import { useEMI } from './useEMI'
import { useLending } from './useLending'
import { useBorrowing } from './useBorrowing'
import { useBankAccounts } from './useBankAccounts'
import { useCreditCards } from './useCreditCards'
import { useOwnedProperties, useRentedProperties } from './useProperties'
import { useAllCheques } from './useDueCheques'
import { useApp } from '@/context/AppContext'
import { normCurrency, DEFAULT_CURRENCY } from '@/utils/currencies'
import { monthLabel } from '@/utils/dateHelpers'
import { parseSearchQuery, matchesFilters, hasActiveFilters } from '@/utils/searchQuery'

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

// Subscribes to a collection(-group) query only once `enabled` flips true —
// the palette's heavy transaction listeners have no reason to run before the
// user has opened search for the first time. Mirrors the plain onSnapshot
// pattern used throughout the hooks/ folder; only addition is the gate.
function useGatedRows(enabled, buildQuery, label) {
  const [rows, setRows] = useState([])
  useEffect(() => {
    if (!enabled) return
    const unsub = onSnapshot(buildQuery(), snap => {
      setRows(snap.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() })))
    }, err => console.error(`${label} search listener:`, err))
    return unsub
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])
  return rows
}

// A budget doc's id is the month key alone for the default currency, or
// `${monthKey}__${currency}` otherwise — the doc itself never stores its own
// currency. See budgetDocId() in useBudget.js.
function budgetDocCurrency(id) {
  const i = id.indexOf('__')
  return i === -1 ? DEFAULT_CURRENCY : id.slice(i + 2)
}
function budgetDocMonthKey(id) {
  const i = id.indexOf('__')
  return i === -1 ? id : id.slice(0, i)
}

/**
 * Aggregates every collection in the app — entity records (budgets, EMIs,
 * loans, accounts, cards, properties) and every money-movement record (bank
 * SMS, card SMS, transfers, cheques, maintenance fees, loan repayments/
 * disbursements) — into one flat, searchable, currency-scoped index.
 *
 * `open` gates the expensive listeners: they attach the first time the
 * palette is opened and stay attached for the rest of the session (cheap to
 * keep warm once paid for; no reason to re-pay it every open/close).
 */
export function useGlobalSearch(query_, open) {
  const { activeCurrency } = useApp()

  const [everOpened, setEverOpened] = useState(open)
  if (open && !everOpened) setEverOpened(true)

  // ── Entities (already live elsewhere in the app — no extra fetch) ────────
  const { emis } = useEMI()
  const { lendings } = useLending()
  const { borrowings } = useBorrowing()
  const { accounts } = useBankAccounts()
  const { cards } = useCreditCards()
  const { properties: ownedProperties } = useOwnedProperties()
  const { properties: rentedProperties } = useRentedProperties()
  const { cheques } = useAllCheques()

  // ── Money-movement collections — gated until first open ──────────────────
  const bankTxns = useGatedRows(everOpened, () => collection(db, 'bank_transactions'), 'bank_transactions')
  const cardTxns = useGatedRows(everOpened, () => collection(db, 'credit_card_transactions'), 'credit_card_transactions')
  const transfers = useGatedRows(everOpened, () => collection(db, 'transfers'), 'transfers')
  const maintenanceFees = useGatedRows(everOpened, () => collectionGroup(db, 'maintenance_fees'), 'maintenance_fees')
  const repayments = useGatedRows(everOpened, () => collectionGroup(db, 'repayments'), 'repayments')

  // Every budget month (not just the current one) — fetched once, since
  // budgets change rarely and "search everything" means every month.
  const [allBudgetDocs, setAllBudgetDocs] = useState([])
  useEffect(() => {
    if (!everOpened) return
    listBudgets().then(snap => setAllBudgetDocs(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
      .catch(err => console.error('budgets search fetch:', err))
  }, [everOpened])
  // Current month is already live via useBudget — keeps this month's search
  // results fresh even before the one-time fetch above resolves/refreshes.
  const { budget: currentBudget } = useBudget()

  const index = useMemo(() => {
    const entries = []
    const accountName = (id) => accounts.find(a => a.id === id)?.bankName || 'Account'
    const cardName = (id) => cards.find(c => c.id === id)?.cardName || 'Card'
    const lendingById = new Map(lendings.map(l => [l.id, l]))
    const borrowingById = new Map(borrowings.map(b => [b.id, b]))

    // ── Entities ────────────────────────────────────────────────────────
    for (const e of emis) {
      if (normCurrency(e.currency) !== activeCurrency) continue
      entries.push({
        id: `emi-${e.id}`, kind: 'entity', type: 'emi', title: e.lender || 'EMI',
        subtitle: [e.purpose, e.status === 'closed' ? 'Closed' : 'Active'].filter(Boolean).join(' · '),
        keywords: e.notes, amount: e.monthlyAmount, currency: e.currency, sign: 0, date: null,
        route: '/trackers', navState: { tab: 'emi' },
      })
    }

    for (const l of lendings) {
      if (normCurrency(l.currency) !== activeCurrency) continue
      entries.push({
        id: `lending-${l.id}`, kind: 'entity', type: 'lending', title: l.borrowerName || 'Lending',
        subtitle: `Lent · ${l.status === 'settled' ? 'Settled' : 'Active'}`,
        amount: l.balanceRemaining, currency: l.currency, sign: 0, date: null,
        route: '/trackers', navState: { tab: 'lending' },
      })
      // The disbursement itself was a real outflow.
      if (Number(l.amountLent)) {
        entries.push({
          id: `lending-out-${l.id}`, kind: 'txn', type: 'lending_out', title: `Lent to ${l.borrowerName || 'someone'}`,
          subtitle: 'Lending · Disbursed', amount: Math.abs(l.amountLent), currency: l.currency,
          sign: -1, date: l.dateLent || null,
          route: '/trackers', navState: { tab: 'lending' },
        })
      }
    }

    for (const b of borrowings) {
      if (normCurrency(b.currency) !== activeCurrency) continue
      entries.push({
        id: `borrowing-${b.id}`, kind: 'entity', type: 'borrowing', title: b.lenderName || 'Borrowing',
        subtitle: `Borrowed · ${b.status === 'settled' ? 'Settled' : 'Active'}`,
        amount: b.balanceRemaining, currency: b.currency, sign: 0, date: null,
        route: '/trackers', navState: { tab: 'borrowing' },
      })
      if (Number(b.amountBorrowed)) {
        entries.push({
          id: `borrowing-in-${b.id}`, kind: 'txn', type: 'borrowing_in', title: `Borrowed from ${b.lenderName || 'someone'}`,
          subtitle: 'Borrowing · Received', amount: Math.abs(b.amountBorrowed), currency: b.currency,
          sign: 1, date: b.dateBorrowed || null,
          route: '/trackers', navState: { tab: 'borrowing' },
        })
      }
    }

    for (const a of accounts) {
      if (normCurrency(a.currency) !== activeCurrency) continue
      entries.push({
        id: `bank-${a.id}`, kind: 'entity', type: 'bank', title: a.bankName || 'Bank Account',
        subtitle: a.accountType ? a.accountType[0].toUpperCase() + a.accountType.slice(1) : 'Bank Account',
        amount: a.balance, currency: a.currency, sign: 0, date: null,
        route: '/trackers', navState: { tab: 'bank' },
      })
    }

    for (const c of cards) {
      if (normCurrency(c.currency) !== activeCurrency) continue
      entries.push({
        id: `card-${c.id}`, kind: 'entity', type: 'card', title: c.cardName || 'Credit Card',
        subtitle: c.last4 ? `•••• ${c.last4}` : 'Credit Card',
        amount: c.availableBalance, currency: c.currency, sign: 0, date: null,
        route: '/trackers', navState: { tab: 'cards' },
      })
    }

    for (const p of ownedProperties) {
      if (normCurrency(p.currency) !== activeCurrency) continue
      entries.push({
        id: `owned-${p.id}`, kind: 'entity', type: 'owned', title: p.buildingName || 'Property',
        subtitle: [p.roomNumber, p.location].filter(Boolean).join(' · ') || 'Owned property',
        keywords: p.tenantName, amount: p.annualRent, currency: p.currency, sign: 0, date: null,
        route: '/properties', navState: { tab: 'owned' },
      })
    }

    for (const p of rentedProperties) {
      if (normCurrency(p.currency) !== activeCurrency) continue
      entries.push({
        id: `rented-${p.id}`, kind: 'entity', type: 'rented', title: p.buildingName || 'Property',
        subtitle: p.location || 'Rented property',
        keywords: p.landlordName, amount: p.annualRent, currency: p.currency, sign: 0, date: null,
        route: '/properties', navState: { tab: 'rented' },
      })
    }

    // ── Budget actuals (all months) — each item is a real income/expense ──
    const budgetDocs = allBudgetDocs.length ? allBudgetDocs
      : currentBudget ? [currentBudget] : []
    for (const doc of budgetDocs) {
      if (budgetDocCurrency(doc.id) !== activeCurrency) continue
      const monthKey = budgetDocMonthKey(doc.id)
      for (const item of doc.items || []) {
        if (!item.category || !Number(item.actual)) continue
        const isIncome = item.type === 'income'
        entries.push({
          id: `budget-${doc.id}-${item.id}`, kind: 'txn', type: 'budget', title: item.category,
          subtitle: `${isIncome ? 'Income' : 'Expense'} · ${monthLabel(monthKey)}`,
          keywords: item.notes, amount: Math.abs(item.actual), currency: activeCurrency,
          sign: isIncome ? 1 : -1, date: `${monthKey}-01`,
          route: '/budget',
        })
      }
    }

    // ── Bank SMS transactions ──────────────────────────────────────────────
    for (const t of bankTxns) {
      if (t.dismissed) continue
      const acc = accounts.find(a => a.id === t.accountId)
      if (normCurrency(acc?.currency) !== activeCurrency) continue
      entries.push({
        id: `bank-txn-${t.id}`, kind: 'txn', type: 'bank_txn',
        title: t.description || 'Bank transaction',
        subtitle: `${accountName(t.accountId)} · ${t.direction === 'credit' ? 'Credit' : 'Debit'}`,
        amount: Math.abs(t.amount), currency: acc?.currency, sign: t.direction === 'credit' ? 1 : -1,
        date: t.date || null,
        route: '/trackers', navState: { tab: 'bank' },
      })
    }

    // ── Credit card SMS transactions ───────────────────────────────────────
    for (const t of cardTxns) {
      const card = cards.find(c => c.id === t.cardId)
      if (normCurrency(card?.currency) !== activeCurrency) continue
      entries.push({
        id: `card-txn-${t.id}`, kind: 'txn', type: 'card_txn',
        title: t.merchant || (t.type === 'payment' ? 'Card payment' : 'Card purchase'),
        subtitle: `${cardName(t.cardId)} · ${t.type === 'payment' ? 'Payment' : 'Purchase'}`,
        amount: Math.abs(t.amount), currency: card?.currency, sign: t.type === 'payment' ? 1 : -1,
        date: t.date || null,
        route: '/trackers', navState: { tab: 'cards' },
      })
    }

    // ── Transfers between own accounts — net-worth neutral, so unsigned ────
    for (const t of transfers) {
      const acc = accounts.find(a => a.id === t.fromAccountId)
      if (normCurrency(acc?.currency) !== activeCurrency) continue
      entries.push({
        id: `transfer-${t.id}`, kind: 'txn', type: 'transfer',
        title: `${t.fromName || 'Account'} → ${t.toName || 'Account'}`,
        subtitle: 'Transfer', keywords: t.note,
        amount: Math.abs(t.amount), currency: acc?.currency, sign: 0,
        date: t.date || null,
        route: '/trackers', navState: { tab: 'bank' },
      })
    }

    // ── Rent cheques (owned = incoming, rented = outgoing) ─────────────────
    for (const c of cheques) {
      const props = c.incoming ? ownedProperties : rentedProperties
      const prop = props.find(p => p.id === c.propId)
      if (normCurrency(prop?.currency) !== activeCurrency) continue
      const propertyName = [prop?.buildingName, prop?.roomNumber].filter(Boolean).join(' · ') || 'Property'
      entries.push({
        id: `cheque-${c.id}`, kind: 'txn', type: c.incoming ? 'owned_cheque' : 'rented_cheque',
        title: `Cheque${c.chequeNumber ? ` #${c.chequeNumber}` : ''} · ${propertyName}`,
        subtitle: `${c.incoming ? 'Rent received' : 'Rent paid'} · ${c.status === 'cleared' ? 'Cleared' : 'Pending'}`,
        keywords: c.bank, amount: Math.abs(c.amount) || 0, currency: prop?.currency,
        sign: c.incoming ? 1 : -1, date: c.dueDate || null,
        route: '/properties', navState: { tab: c.incoming ? 'owned' : 'rented' },
      })
    }

    // ── Maintenance fees (owned properties only, always an outflow) ────────
    for (const f of maintenanceFees) {
      const propId = f.ref.parent.parent.id
      const prop = ownedProperties.find(p => p.id === propId)
      if (normCurrency(prop?.currency) !== activeCurrency) continue
      const propertyName = [prop?.buildingName, prop?.roomNumber].filter(Boolean).join(' · ') || 'Property'
      entries.push({
        id: `maint-${f.id}`, kind: 'txn', type: 'maintenance',
        title: `Maintenance fee · ${propertyName}`,
        subtitle: [f.year && f.quarter ? `${f.quarter} ${f.year}` : null, f.status === 'paid' ? 'Paid' : 'Pending'].filter(Boolean).join(' · '),
        amount: Math.abs(f.amount) || 0, currency: prop?.currency, sign: -1,
        date: f.datePaid || (f.year ? `${f.year}-01-01` : null),
        route: '/properties', navState: { tab: 'owned' },
      })
    }

    // ── Loan repayments (lending = money back in, borrowing = paying out) ──
    for (const r of repayments) {
      const loanId = r.ref.parent.parent.id
      const family = r.ref.parent.parent.parent.id // 'lending' | 'borrowing'
      const loan = family === 'lending' ? lendingById.get(loanId) : borrowingById.get(loanId)
      if (!loan || normCurrency(loan.currency) !== activeCurrency) continue
      const isLending = family === 'lending'
      const personName = isLending ? loan.borrowerName : loan.lenderName
      entries.push({
        id: `repay-${family}-${r.id}`, kind: 'txn', type: isLending ? 'lending_repayment' : 'borrowing_repayment',
        title: `Repayment ${isLending ? 'from' : 'to'} ${personName || 'someone'}`,
        subtitle: isLending ? 'Lending · Repaid to you' : 'Borrowing · Repaid by you',
        keywords: r.note, amount: Math.abs(r.amount) || 0, currency: loan.currency,
        sign: isLending ? 1 : -1, date: r.date || null,
        route: '/trackers', navState: { tab: isLending ? 'lending' : 'borrowing' },
      })
    }

    return entries
  }, [
    activeCurrency, emis, lendings, borrowings, accounts, cards, ownedProperties, rentedProperties,
    cheques, bankTxns, cardTxns, transfers, maintenanceFees, repayments, allBudgetDocs, currentBudget,
  ])

  return useMemo(() => {
    const raw = (query_ || '').trim()
    if (!raw) return { results: [], totals: null, chips: [] }

    const filters = parseSearchQuery(raw)
    const q = filters.text.toLowerCase()
    const hasFilters = hasActiveFilters(filters)
    if (!q && !hasFilters) return { results: [], totals: null, chips: [] }

    const matched = index.filter(entry => matchesFilters(entry, filters))
    const scored = q
      ? matched.map(entry => ({ entry, s: entryScore(entry, q) })).filter(({ s }) => s > 0)
      : matched.map(entry => ({ entry, s: 1 }))

    const dateKey = (e) => e.date || '0000-00-00'
    scored.sort((a, b) => (b.s - a.s) || dateKey(b.entry).localeCompare(dateKey(a.entry)))

    const totals = scored.reduce((acc, { entry }) => {
      if (entry.kind !== 'txn' || !entry.sign) return acc
      acc.count += 1
      if (entry.sign > 0) acc.totalIn += entry.amount
      else acc.totalOut += entry.amount
      return acc
    }, { count: 0, totalIn: 0, totalOut: 0 })

    return {
      results: scored.slice(0, 50).map(({ entry }) => entry),
      totals: totals.count > 0 ? { ...totals, net: totals.totalIn - totals.totalOut, matchCount: scored.length } : null,
      chips: filters.chips,
    }
  }, [index, query_])
}

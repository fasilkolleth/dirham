// Pure calculators over credit-card transactions — no Firestore/React deps,
// so both useCreditCards (data layer) and its self-check can import this
// directly. Mirrors the alertCalculators.js split.

const inMonth = (iso, year, month) => {
  if (!iso) return false
  const d = new Date(iso)
  return d.getFullYear() === year && d.getMonth() === month
}

// This-month purchase summary for a currency-scoped set of cards — shared by
// the Trackers page header and the Dashboard widget so the "spent this month"
// number can't drift between the two.
//
// `excludeFlagged: true` additionally drops purchases marked
// `excludeFromBudget` (e.g. a bill charged to the card then paid off the same
// day) — used by the Budget/Dashboard group rollups, which ask "how much of
// my discretionary spend is this", a different question from the credit
// limit headroom the Trackers/Dashboard card widgets show (they keep every
// purchase, default behaviour, unchanged).
export function summarizeCardSpend(cards, allTxns, referenceDate = new Date(), { excludeFlagged = false } = {}) {
  const cardIds = new Set(cards.map(c => c.id))
  const purchases = allTxns.filter(t =>
    cardIds.has(t.cardId) && t.type === 'purchase' && !(excludeFlagged && t.excludeFromBudget))

  const y = referenceDate.getFullYear()
  const m = referenceDate.getMonth()
  const prev = new Date(y, m - 1, 1)

  const thisMonth = purchases.filter(t => inMonth(t.date, y, m))
  const lastMonth = purchases.filter(t => inMonth(t.date, prev.getFullYear(), prev.getMonth()))
  const sum = (rows) => rows.reduce((s, t) => s + (Number(t.amount) || 0), 0)

  const merchantTotals = {}
  thisMonth.forEach(t => {
    const key = t.merchant?.trim() || 'Other'
    merchantTotals[key] = (merchantTotals[key] || 0) + (Number(t.amount) || 0)
  })
  const topMerchants = Object.entries(merchantTotals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, amount]) => ({ name, amount }))

  return {
    spent: sum(thisMonth),
    spentLastMonth: sum(lastMonth),
    limit: cards.reduce((s, c) => s + (Number(c.creditLimit) || 0), 0),
    count: thisMonth.length,
    topMerchants,
  }
}

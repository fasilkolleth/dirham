// Runnable self-check: `node src/utils/summarizeCardSpend.selfcheck.js`
import assert from 'node:assert'
import { summarizeCardSpend } from './cardSpend.js'

const cards = [{ id: 'c1', creditLimit: 10000 }, { id: 'c2', creditLimit: 5000 }]
const ref = new Date('2026-09-23')

const txns = [
  { cardId: 'c1', type: 'purchase', amount: 940, merchant: 'Talabat', date: '2026-09-05' },
  { cardId: 'c1', type: 'purchase', amount: 610, merchant: 'Noon', date: '2026-09-10' },
  { cardId: 'c2', type: 'purchase', amount: 480, merchant: 'Carrefour', date: '2026-09-20' },
  { cardId: 'c1', type: 'payment', amount: 500, date: '2026-09-15' },       // payments don't count as spend
  { cardId: 'c1', type: 'purchase', amount: 300, merchant: 'Talabat', date: '2026-08-30' }, // last month
  { cardId: 'other-card', type: 'purchase', amount: 9999, date: '2026-09-01' }, // not one of ours
]

const r = summarizeCardSpend(cards, txns, ref)
assert.strictEqual(r.spent, 2030) // 940 + 610 + 480, excludes payment and other card
assert.strictEqual(r.spentLastMonth, 300)
assert.strictEqual(r.limit, 15000)
assert.strictEqual(r.count, 3)
assert.deepStrictEqual(r.topMerchants, [
  { name: 'Talabat', amount: 940 },
  { name: 'Noon', amount: 610 },
  { name: 'Carrefour', amount: 480 },
])

// No cards → no spend, no crash on empty limit
const empty = summarizeCardSpend([], txns, ref)
assert.deepStrictEqual(empty, { spent: 0, spentLastMonth: 0, limit: 0, count: 0, topMerchants: [] })

console.log('summarizeCardSpend: ok')

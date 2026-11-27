// Runnable self-check: `node src/utils/budgetGroups.selfcheck.js`
import assert from 'node:assert'
import { groupItems, groupTotals, applyCardPayments, cardForItem, isUnpaid, OTHER_GROUP } from './budgetGroups.js'

const groups = [
  { id: 'g1', name: 'Credit Cards', fixed: false, rollover: false, cardLinked: true, monthlyLimit: { AED: 1100, INR: 50000 } },
  { id: 'g2', name: 'Rent', fixed: true, rollover: false, cardLinked: false },
]

// groupItems: buckets by groupId, unmatched items land in a trailing "Other" bucket
const items = [
  { id: 'i1', groupId: 'g1', type: 'expense', planned: 1100, actual: 200 },
  { id: 'i2', groupId: 'g2', type: 'expense', planned: 1600, actual: 1600 },
  { id: 'i3', groupId: 'missing', type: 'expense', planned: 50, actual: 50 },
]
const buckets = groupItems(items, groups)
assert.strictEqual(buckets.length, 3) // g1, g2, Other
assert.strictEqual(buckets[2].group.id, OTHER_GROUP.id)
assert.deepStrictEqual(groupTotals(buckets[0]), { planned: 1100, actual: 200 })

// cardForItem: a distinctive shared word links a line to a card; generic
// words don't; an explicit cardId (even '') wins.
const cards = [{ id: 'fab', cardName: 'FAB Cashback Card' }, { id: 'nbd', cardName: 'Emirates NBD Go4it' }]
assert.strictEqual(cardForItem({ category: 'Monthly Expenses - FAB' }, cards)?.id, 'fab')
assert.strictEqual(cardForItem({ category: 'Monthly Expenses - NBD' }, cards)?.id, 'nbd')
assert.strictEqual(cardForItem({ category: 'CBD Credit Card - Quick Cash EMIs' }, cards), null)
assert.strictEqual(cardForItem({ category: 'Monthly Expenses - FAB', cardId: '' }, cards), null)
assert.strictEqual(cardForItem({ category: 'Anything', cardId: 'nbd' }, cards)?.id, 'nbd')

// applyCardPayments: card lines show that card's PAYMENTS this month (not
// purchases); typed actuals and other groups are left alone.
const cardItems = [
  { id: 'a', groupId: 'g1', type: 'expense', category: 'Monthly Expenses - FAB', planned: 1000, actual: 0 },
  { id: 'b', groupId: 'g1', type: 'expense', category: 'Monthly Expenses - NBD', planned: 800, actual: 500, manualActual: true },
  { id: 'c', groupId: 'g1', type: 'expense', category: 'CBD Credit Card - Quick Cash EMIs', planned: 2607, actual: 2607 },
  { id: 'd', groupId: 'g2', type: 'expense', category: 'Rent FAB', planned: 1600, actual: 0 },
]
const cardTxns = [
  { cardId: 'fab', type: 'payment', amount: 1200, date: '2026-11-03' },
  { cardId: 'fab', type: 'purchase', amount: 300, date: '2026-11-05' },  // purchase: ignored
  { cardId: 'fab', type: 'payment', amount: 99, date: '2026-10-30' },    // other month
  { cardId: 'nbd', type: 'payment', amount: 800, date: '2026-11-04' },   // overridden by typed 500
]
const shown = applyCardPayments(cardItems, groups, cards, cardTxns, '2026-11')
assert.deepStrictEqual(shown.map(i => i.actual), [1200, 500, 2607, 0])
assert.strictEqual(shown[0].autoActual, true)
assert.strictEqual(shown[1].autoActual, undefined)
assert.strictEqual(shown[1].cardName, 'Emirates NBD Go4it')
assert.strictEqual(shown[2].cardName, undefined)
assert.strictEqual(shown[3], cardItems[3])
// No card group → untouched.
assert.strictEqual(applyCardPayments(cardItems, [groups[1]], cards, cardTxns, '2026-11'), cardItems)

assert.strictEqual(isUnpaid({ planned: 100, actual: 0 }), true)
assert.strictEqual(isUnpaid({ planned: 100, actual: 40 }), false)
assert.strictEqual(isUnpaid({ planned: 0, actual: 0 }), false)

console.log('budgetGroups: ok')

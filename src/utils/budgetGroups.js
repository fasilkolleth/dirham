// Pure helpers for bucketing budget items into their settings-defined groups
// and rolling up totals — no Firestore/React deps, same split as cardSpend.js.

export const OTHER_GROUP = { id: 'other', name: 'Other', fixed: false, rollover: false, cardLinked: false }

// One bucket per group, in the order `groups` is given (Settings persists
// that order directly — no separate order field to keep in sync). Each item
// goes under the group named by its `groupId`; anything unmatched lands in a
// trailing "Other" bucket that only appears when it actually has items.
// Groups with zero items still appear (so a freshly-added "Emergency" group
// shows as 0/0 right away).
export function groupItems(items, groups) {
  const byId = new Map(groups.map(g => [g.id, { group: g, items: [] }]))
  const other = { group: OTHER_GROUP, items: [] }

  for (const item of items) {
    const bucket = byId.get(item.groupId)
    if (bucket) bucket.items.push(item)
    else other.items.push(item)
  }

  const buckets = groups.map(g => byId.get(g.id))
  return other.items.length > 0 ? [...buckets, other] : buckets
}

export function groupTotals(bucket) {
  const planned = bucket.items.reduce((s, i) => s + (Number(i.planned) || 0), 0)
  const actual  = bucket.items.reduce((s, i) => s + (Number(i.actual)  || 0), 0)
  return { planned, actual }
}

// Words too generic to tie a budget line to one card ("Monthly Expenses -
// FAB" ↔ "FAB Cashback Card" share "fab"; "card" alone proves nothing).
const GENERIC = new Set(['card', 'cards', 'credit', 'monthly', 'expenses', 'expense', 'bank', 'cashback',
  'bill', 'bills', 'payment', 'payments', 'the', 'and', 'for', 'emi', 'emis', 'quick', 'cash'])
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !GENERIC.has(w))

// The card a budget line fills its actual from. An explicit cardId wins
// ('' = the user chose "typed by hand"); with none saved yet, a distinctive
// shared word picks the card, but only when exactly one card matches.
export function cardForItem(item, cards) {
  if (item.cardId !== undefined) return cards.find(c => c.id === item.cardId) || null
  const w = new Set(words(item.category))
  const hits = cards.filter(c => words(c.cardName).some(x => w.has(x)))
  return hits.length === 1 ? hits[0] : null
}

// Card-bill lines: in the cardLinked group, an expense line tied to a card
// shows that card's bill payments in the month as its actual — the
// statement actually paid, compared with the line's own planned amount.
// Typing an actual by hand (manualActual) overrides it, for a payment the
// SMS didn't catch. Purchases don't count here: the same money would
// otherwise be counted twice (once swiped, once paid off).
// Display-only, like before: the persisted items keep their stored actual.
// Mirrored in functions/mcp.js for the Claude connector's snapshot.
export function applyCardPayments(items, groups, cards, txns, monthKey) {
  const g = groups.find(x => x.cardLinked)
  if (!g) return items
  return items.map(item => {
    if (item.groupId !== g.id || item.type !== 'expense') return item
    const card = cardForItem(item, cards)
    if (!card) return item
    if (item.manualActual) return { ...item, cardName: card.cardName }
    const actual = txns
      .filter(t => t.cardId === card.id && t.type === 'payment' && String(t.date || '').slice(0, 7) === monthKey)
      .reduce((s, t) => s + (Number(t.amount) || 0), 0)
    return { ...item, actual, cardName: card.cardName, autoActual: true }
  })
}

// Lines still waiting for their money: planned set, nothing recorded yet.
export const isUnpaid = (item) => (Number(item.planned) || 0) > 0 && !(Number(item.actual) || 0)

// Matching bank SMS to budget lines and loans. The banks' SMS carry no
// payee name ("Telegraphic Transfer", "instant transfer", "DirectRemit", or
// nothing), so the signal is direction + the bank's own wording + amount:
//
//   rules       — the user confirmed once that "this kind of payment is
//                 <budget line>"; the webhook applies matching SMS from then
//                 on, with no tap (config/sms_rules).
//   suggestions — one-tap guesses in the app's Review list: a budget line
//                 still waiting for about this amount, or a loan whose
//                 remaining (or original) amount is exactly this.
//
// Pure and dependency-free: imported by the webhook (functions/index.js)
// and by the app (via the @sms alias), like the SMS parsers.

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
const num = (v) => Number(v) || 0

// Same payment, give or take an exchange-rate wobble or a small fee
// (DirectRemit 1,295.01 vs 1,300.15 for the same monthly transfer).
export const near = (amount, target) => Math.abs(amount - target) <= Math.max(2, target * 0.03)

// Card bill payments already reach the budget through the card's own lines.
export const isCardBill = (txn) => /credit card/i.test(txn?.description || '')

export const typeFor = (txn) => (txn.direction === 'credit' ? 'income' : 'expense')

export const makeRule = (txn, category) => ({
  id: `${txn.direction}:${norm(txn.description)}:${Math.round(num(txn.amount))}`,
  direction: txn.direction, desc: norm(txn.description), amount: num(txn.amount),
  category, type: typeFor(txn),
})

export function findRule(rules = [], txn) {
  if (isCardBill(txn)) return null
  const d = norm(txn.description)
  return rules.find((r) => r.direction === txn.direction && r.desc === d && near(num(txn.amount), num(r.amount))) || null
}

// The one unpaid line this amount fits; none when zero or several fit.
export function suggestBudgetLine(items = [], txn) {
  if (isCardBill(txn)) return null
  const type = typeFor(txn)
  const hits = items.filter((i) => {
    const left = num(i.planned) - num(i.actual)
    return i.type === type && num(i.planned) > 0 && left > 0 && near(num(txn.amount), left)
  })
  return hits.length === 1 ? hits[0] : null
}

// The one line already paid with about this amount (ticked by hand before
// the SMS was sorted). Nothing to add — confirming it only teaches the rule.
export function suggestCountedLine(items = [], txn) {
  if (isCardBill(txn)) return null
  const type = typeFor(txn), a = num(txn.amount)
  const hits = items.filter((i) => i.type === type && num(i.planned) > 0 && num(i.actual) >= num(i.planned) &&
    (near(a, num(i.planned)) || near(a, num(i.actual))))
  return hits.length === 1 ? hits[0] : null
}

// loans: [{ id, kind: 'lending'|'borrowing', name, amount, remaining, date }].
// Money in can only repay a lending; money out, a borrowing. Exact amounts
// only — any amount could be a partial repayment of anything — and never a
// loan made after the money moved (1 Nov money can't repay a 24 Nov loan).
export function suggestLoan(loans = [], txn) {
  const kind = txn.direction === 'credit' ? 'lending' : 'borrowing'
  const a = num(txn.amount)
  const day = String(txn.date || '').slice(0, 10)
  const hits = loans.filter((l) => l.kind === kind && num(l.remaining) > 0 &&
    !(l.date && day && String(l.date).slice(0, 10) > day) &&
    (Math.abs(num(l.remaining) - a) < 0.01 || Math.abs(num(l.amount) - a) < 0.01))
  return hits.length === 1 ? hits[0] : null
}

// Rent cheques and maintenance fees have exact, known amounts, so a bank SMS
// for that amount settles one outright (Undo puts it back).
//   items: pending ones only — [{ kind: 'cheque'|'fee', path, propId, label,
//          amount, due 'YYYY-MM-DD', chequeNumber?, direction }]
// A cheque number on the SMS wins; otherwise same amount (±1) and, for a
// cheque, within 20 days of its date. Fees are often paid late, so any
// pending one counts and the oldest goes first. Hits on two different
// properties → no guess.
export function matchPropertyItem(items = [], txn) {
  const a = num(txn.amount)
  const day = String(txn.date || '').slice(0, 10)
  const gap = (d) => Math.abs(Date.parse(d) - Date.parse(day)) / 86400000
  const sameCheque = (i) => txn.chequeNumber && i.chequeNumber && Number(i.chequeNumber) === Number(txn.chequeNumber)
  const mine = items.filter((i) => i.direction === txn.direction)
  const byNumber = mine.filter(sameCheque)
  const hits = byNumber.length ? byNumber : mine.filter((i) => Math.abs(num(i.amount) - a) < 1 &&
    (i.kind === 'fee' || (i.due && gap(i.due) <= 20)))
  if (!hits.length || new Set(hits.map((h) => h.propId)).size > 1) return null
  return [...hits].sort((x, y) => String(x.due).localeCompare(String(y.due)))[0]
}

// Adds a bank amount to the line of that name (or a new one). The SMS IS
// the bank movement, so an account-linked line counts it as already posted
// and the app's save never posts it to the balance a second time.
export function addSmsToBudget(items, { category, type, amount, newId }) {
  const i = items.findIndex((x) => x.type === type && norm(x.category) === norm(category))
  if (i < 0) {
    const item = { id: newId, category, type, planned: 0, actual: amount, notes: 'From bank SMS', accountId: '', groupId: '', postedAmount: 0 }
    return { items: [...items, item], item }
  }
  const prev = items[i]
  const item = {
    ...prev, actual: num(prev.actual) + amount,
    ...(prev.accountId ? { postedAmount: num(prev.postedAmount) + amount } : {}),
  }
  return { items: items.map((x, k) => (k === i ? item : x)), item }
}

export function removeSmsFromBudget(items, { itemId, amount }) {
  return items.map((x) => (x.id !== itemId ? x : {
    ...x, actual: Math.max(0, num(x.actual) - amount),
    ...(x.accountId ? { postedAmount: Math.max(0, num(x.postedAmount) - amount) } : {}),
  }))
}

// A month's first budget: the template's lines, nothing paid yet.
export const monthFromTemplate = (template = [], newId) =>
  template.map((t) => ({ ...t, id: newId(), actual: 0, postedAmount: 0 }))

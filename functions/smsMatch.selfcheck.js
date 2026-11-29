// Run: node functions/smsMatch.selfcheck.js
import assert from 'node:assert/strict'
import { near, isCardBill, makeRule, findRule, suggestBudgetLine, suggestCountedLine, suggestLoan, matchPropertyItem, addSmsToBudget, removeSmsFromBudget, monthFromTemplate } from './smsMatch.js'

const tt = (amount, description = 'Telegraphic Transfer', direction = 'debit') => ({ amount, description, direction })

assert.ok(near(1300.15, 1295))      // remittance FX wobble
assert.ok(near(790, 790))
assert.ok(!near(1000, 790))
assert.ok(near(101, 100))           // small amounts: ±2
assert.ok(isCardBill(tt(765, 'payment of your Credit Card ending 7159')))

// Rules: same direction + wording + amount within tolerance.
const rule = makeRule(tt(4827), 'Gold Settlement')
assert.deepEqual(rule, { id: 'debit:telegraphic transfer:4827', direction: 'debit', desc: 'telegraphic transfer', amount: 4827, category: 'Gold Settlement', type: 'expense' })
const rules = [rule, makeRule(tt(790, ''), 'Car Loan'), makeRule(tt(1295.01, 'DirectRemit'), 'Transfer to India')]
assert.equal(findRule(rules, tt(4827))?.category, 'Gold Settlement')
assert.equal(findRule(rules, tt(790, ''))?.category, 'Car Loan')
assert.equal(findRule(rules, tt(1300.15, 'DirectRemit'))?.category, 'Transfer to India')
assert.equal(findRule(rules, tt(4827, 'instant transfer')), null)        // other wording
assert.equal(findRule(rules, tt(4827, 'Telegraphic Transfer', 'credit')), null) // other direction
assert.equal(findRule(rules, tt(2000)), null)                              // other amount
assert.equal(findRule([makeRule(tt(765, 'payment of your Credit Card ending 7159'), 'X')], tt(765, 'payment of your Credit Card ending 7159')), null)

// Suggestions: one unpaid line of about this amount.
const items = [
  { id: 'car', category: 'Car Loan', type: 'expense', planned: 790, actual: 0 },
  { id: 'india', category: 'Transfer to India', type: 'expense', planned: 1295, actual: 0 },
  { id: 'wifi', category: 'Wifi Share', type: 'expense', planned: 100, actual: 100 },  // already paid
  { id: 'em', category: 'Emergency Fund', type: 'expense', planned: 1000, actual: 0 },
  { id: 'meals', category: 'Monthly Meals', type: 'expense', planned: 1000, actual: 0 },
  { id: 'sal', category: 'Salary', type: 'income', planned: 13787, actual: 0 },
]
assert.equal(suggestBudgetLine(items, tt(790, ''))?.id, 'car')
assert.equal(suggestBudgetLine(items, tt(1300.15, 'DirectRemit'))?.id, 'india')
assert.equal(suggestBudgetLine(items, tt(100)), null)        // the only 100 line is paid
assert.equal(suggestBudgetLine(items, tt(1000)), null)       // two lines fit → no guess
assert.equal(suggestBudgetLine(items, tt(13787, 'salary', 'credit'))?.id, 'sal')
assert.equal(suggestBudgetLine(items, tt(790, '', 'credit')), null) // money in never pays an expense
assert.equal(suggestBudgetLine([{ ...items[0], actual: 400 }], tt(390, ''))?.id, 'car') // what's left of it

// Already-paid lines: learn the rule, add nothing.
assert.equal(suggestCountedLine(items, tt(100))?.id, 'wifi')
assert.equal(suggestCountedLine(items, tt(790, '')), null)          // car isn't paid yet
assert.equal(suggestCountedLine([{ id: 'd', category: 'Divorce', type: 'expense', planned: 4827, actual: 4827 }], tt(4827))?.id, 'd')
assert.equal(suggestCountedLine([{ id: 'd', category: 'Divorce', type: 'expense', planned: 4827, actual: 4827 }], tt(4827, '', 'credit')), null)

// Loans: exact remaining or original amount, right direction, one match.
const loans = [
  { id: 'av', kind: 'lending', name: 'Avinash', amount: 200, remaining: 200 },
  { id: 'jo', kind: 'lending', name: 'Josmy', amount: 3000, remaining: 1000 },
  { id: 'ku', kind: 'borrowing', name: 'Kunhu', amount: 5700, remaining: 700 },
]
assert.equal(suggestLoan(loans, tt(200, 'instant transfer', 'credit'))?.id, 'av')
assert.equal(suggestLoan(loans, tt(1000, '', 'credit'))?.id, 'jo')
assert.equal(suggestLoan(loans, tt(3000, '', 'credit'))?.id, 'jo')
assert.equal(suggestLoan(loans, tt(700))?.id, 'ku')
assert.equal(suggestLoan(loans, tt(200)), null)              // money out can't repay a lending
assert.equal(suggestLoan(loans, tt(150, '', 'credit')), null)
// Money that arrived before the loan was made can't be its repayment.
const josmy = [{ id: 'j', kind: 'lending', name: 'Josmy', amount: 3000, remaining: 3000, date: '2026-11-24' }]
assert.equal(suggestLoan(josmy, { ...tt(3000, '', 'credit'), date: '2026-11-01' }), null)
assert.equal(suggestLoan(josmy, { ...tt(3000, '', 'credit'), date: '2026-11-24' })?.id, 'j')

// Property: rent cheques in (owned), rent cheques out (rented), maintenance out.
const prop = [
  { kind: 'cheque', path: 'o/1', propId: 'p1', amount: 14250, due: '2026-12-07', direction: 'credit' },
  { kind: 'cheque', path: 'o/2', propId: 'p1', amount: 14250, due: '2027-03-07', direction: 'credit' },
  { kind: 'fee', path: 'f/q4', propId: 'p1', amount: 2042.41, due: '2026-10-01', direction: 'debit' },
  { kind: 'fee', path: 'f/q1', propId: 'p1', amount: 2042.41, due: '2027-01-01', direction: 'debit' },
  { kind: 'cheque', path: 'r/1', propId: 'p2', amount: 8500, due: '2027-01-25', chequeNumber: '000123', direction: 'debit' },
]
const on = (amount, date, direction, extra = {}) => ({ amount, date, direction, description: '', ...extra })
assert.equal(matchPropertyItem(prop, on(14250, '2026-12-08', 'credit'))?.path, 'o/1')        // nearest cheque by date
assert.equal(matchPropertyItem(prop, on(14250, '2027-03-05', 'credit'))?.path, 'o/2')
assert.equal(matchPropertyItem(prop, on(14250, '2026-11-01', 'credit')), null)                // too far from any cheque
assert.equal(matchPropertyItem(prop, on(14250, '2026-12-08', 'debit')), null)                 // wrong direction
assert.equal(matchPropertyItem(prop, on(2042.41, '2026-12-20', 'debit'))?.path, 'f/q4')      // oldest pending fee first
assert.equal(matchPropertyItem(prop, on(2000, '2026-12-20', 'debit')), null)
assert.equal(matchPropertyItem(prop, on(8400, '2027-02-20', 'debit', { chequeNumber: '123' }))?.path, 'r/1') // cheque number wins
assert.equal(matchPropertyItem([...prop, { ...prop[2], propId: 'p9', path: 'x' }], on(2042.41, '2026-12-20', 'debit')), null) // two flats → ask

// Budget writes: onto the named line, counted as already posted when linked.
let r = addSmsToBudget(items, { category: 'car loan', type: 'expense', amount: 790, newId: 'n1' })
assert.equal(r.item.id, 'car')
assert.equal(r.item.actual, 790)
assert.equal(r.item.postedAmount, undefined)
const linked = [{ id: 'r', category: 'Rent', type: 'expense', planned: 1600, actual: 0, accountId: 'dib', postedAmount: 0 }]
r = addSmsToBudget(linked, { category: 'Rent', type: 'expense', amount: 1600, newId: 'n1' })
assert.equal(r.item.postedAmount, 1600)
assert.deepEqual(removeSmsFromBudget(r.items, { itemId: 'r', amount: 1600 })[0], { ...linked[0] })
r = addSmsToBudget([], { category: 'Gym', type: 'expense', amount: 150, newId: 'n1' })
assert.deepEqual(r.items.map((i) => [i.id, i.category, i.actual, i.planned]), [['n1', 'Gym', 150, 0]])

let k = 0
assert.deepEqual(monthFromTemplate([{ id: 't', category: 'Rent', planned: 1600, type: 'expense' }], () => `m${++k}`),
  [{ id: 'm1', category: 'Rent', planned: 1600, type: 'expense', actual: 0, postedAmount: 0 }])

console.log('smsMatch selfcheck ok')

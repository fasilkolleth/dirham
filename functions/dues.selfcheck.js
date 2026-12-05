// Run: node functions/dues.selfcheck.js
import assert from 'node:assert/strict'
import { openDues, lowBalance, plan, alertAt, dayKey } from './dues.js'

const today = '2026-11-27'
const nineAm = Date.parse('2026-11-27T09:00:00+04:00')
const data = {
  cards: [
    { id: 'c1', cardName: 'FAB', paymentDueDay: 3, currency: 'AED' },
    { id: 'c2', cardName: 'ENBD', paymentDueDay: 25 },            // next is 25 Dec: outside 7-day card window
    { id: 'c3', cardName: 'Paid', paymentDueDay: 1 },
  ],
  cardTxns: [
    { cardId: 'c1', type: 'purchase', amount: 400, date: '2026-11-10' },
    { cardId: 'c1', type: 'purchase', amount: 99, date: '2026-10-10' },  // wrong month
    { cardId: 'c1', type: 'payment', amount: 400, date: '2026-11-02' },  // paid the OCTOBER bill, not this one
    { cardId: 'c3', type: 'purchase', amount: 50, date: '2026-11-02' },
    { cardId: 'c3', type: 'payment', amount: 50, date: '2026-11-25' },   // paid early → no reminder
  ],
  emis: [
    { id: 'e1', purpose: 'Car', lender: 'ADCB', monthlyAmount: 1200, startDate: '2025-01-04' },
    { id: 'e2', purpose: 'Old', startDate: '2024-01-05', endDate: '2026-11-30' }, // ended before 5 Dec
    { id: 'e3', purpose: 'Closed', status: 'closed', startDate: '2025-01-05' },
  ],
  lending: [
    { id: 'l1', borrowerName: 'Avinash', amountLent: 300, totalRepaid: 100, agreedDueDate: { toDate: () => new Date('2026-11-29T00:00:00+04:00') } },
    { id: 'l2', borrowerName: 'Far', amountLent: 1, agreedDueDate: '2027-02-01' },
    { id: 'l3', borrowerName: 'Done', amountLent: 50, totalRepaid: 50, agreedDueDate: '2026-11-29' },
    { id: 'l4', borrowerName: 'Late', amountLent: 70, agreedDueDate: '2026-11-20' },   // overdue
    { id: 'l5', borrowerName: 'Ancient', amountLent: 70, agreedDueDate: '2026-08-01' }, // older than BACK
  ],
  borrowing: [{ id: 'b1', lenderName: 'Rahul', amountBorrowed: 10000, currency: 'INR', agreedDueDate: '2026-11-27' }],
  owned: [{ id: 'p1', buildingName: 'Marina', cheques: [
    { id: 'q1', chequeNumber: '12', amount: 5000, dueDate: '2026-12-15' },
    { id: 'q2', amount: 5000, dueDate: '2026-12-01', status: 'cleared' },
  ] }],
  rented: [{ id: 'p2', name: 'Flat', cheques: [{ id: 'q3', amount: 3000, dueDate: '2026-12-02', accountId: 'a1' }] }],
}

const dues = openDues(data, today)
assert.deepEqual(dues.map((x) => x.key), [
  'lending:l4:2026-11-20', 'borrowing:b1:2026-11-27', 'lending:l1:2026-11-29', 'cheque:p2:q3:2026-12-02',
  'card:c1:2026-12-03', 'emi:e1:2026-12-04', 'cheque:p1:q1:2026-12-15',
])

// A bill SMS (dueDate + dueAmount) sets the exact day and amount; a past one falls back to the due day.
const billed = openDues({ cards: [{ id: 'b', cardName: 'FAB', paymentDueDay: 25, dueDate: '2026-11-30', dueAmount: 1440.07, dueAmountMonth: '2026-11' }] }, today)
assert.deepEqual(billed.map((x) => [x.key, x.what]), [['card:b:2026-11-30', 'Pay FAB bill AED 1,440']])
assert.equal(openDues({ cards: [{ id: 'b', cardName: 'FAB', paymentDueDay: 1, dueDate: '2026-10-26' }] }, today)[0].due, '2026-12-01')

// Low balance: per account, only EMIs and rent cheques paid from it.
const low = lowBalance(dues, [{ id: 'a1', bankName: 'DIB', currency: 'AED', balance: 2000 }], today)
assert.equal(low.length, 1)
assert.equal(low[0].key, 'low:a1:2026-12-02')
assert.equal(low[0].what, '⚠️ DIB: Rent cheque (Flat) AED 3,000 (2 Dec). Balance AED 2,000. Top up AED 1,000')
assert.equal(lowBalance(dues, [{ id: 'a1', balance: 3000 }], today).length, 0)
// Money elsewhere doesn't cover it; borrowing and card bills never count.
const split = openDues({
  emis: [
    { id: 'm', purpose: 'Mortgage', monthlyAmount: 3627, startDate: '2024-06-05', accountId: 'dib' },
    { id: 'n', purpose: 'No account', monthlyAmount: 900, startDate: '2024-06-05' },
  ],
  borrowing: [{ id: 'b', lenderName: 'Rahul', amountBorrowed: 4000, agreedDueDate: '2026-12-07' }],
  cards: [{ id: 'c', cardName: 'FAB', paymentDueDay: 6, dueAmount: 500, dueAmountMonth: '2026-12' }],
}, '2026-12-01')
const banks = [{ id: 'dib', bankName: 'DIB', balance: 1.34 }, { id: 'nbd', bankName: 'NBD', balance: 9000 }]
assert.deepEqual(lowBalance(split, banks, '2026-12-01').map((x) => x.what),
  ['⚠️ DIB: Mortgage AED 3,627 (5 Dec). Balance AED 1. Top up AED 3,626'])
// Not first added on the due date; one already handed out stays open (not done).
const onDue = lowBalance(split.filter((x) => x.due >= '2026-12-05'), banks, '2026-12-05')
assert.deepEqual(plan(onDue, {}, '2026-12-05').add, [])
assert.deepEqual(plan(onDue, {}, '2026-12-05').sent, {})
const kept = plan(onDue, { 'low:dib:2026-12-05': '2026-12-05' }, '2026-12-05')
assert.deepEqual([kept.add, kept.done], [[], []])

// First run: everything upcoming added once, overdue one gets the Overdue form.
const open = [...dues, ...low]
const r1 = plan(open, {}, today, nineAm)
assert.deepEqual(r1.done, [])
assert.equal(r1.add.length, 8)
assert.equal(r1.add[0].title, '⏰ Overdue: Collect AED 70 from Late (was due 20 Nov)')
assert.equal(r1.add[1].title, 'Repay ₹10,000 to Rahul · 27 Nov')
assert.equal(r1.add[2].title, 'Collect AED 200 from Avinash · 29 Nov')
assert.equal(r1.add[2].alert, '2026-11-28T09:00:00+04:00')
assert.equal(r1.add[2].notes, 'Done? Tell Claude: "Avinash repaid AED 200"\nhttps://claude.ai/new?q=Avinash%20repaid%20AED%20200\n\nRef: lending:l1:2026-11-29')
assert.equal(r1.add[4].title, 'Pay FAB bill AED 400 · 3 Dec')
assert.equal(r1.add[4].notes, 'Ref: card:c1:2026-12-03')
assert.equal(r1.add.at(-1).alert, '2026-11-27T05:02:00Z')  // low-balance alerts right away

// Second run, nothing changed: nothing new, nothing done.
const r2 = plan(open, r1.sent, today, nineAm)
assert.deepEqual([r2.add, r2.done], [[], []])

// Avinash repays, FAB bill paid, balance topped up → those three come back as done.
const paidData = { ...data,
  lending: data.lending.map((l) => (l.id === 'l1' ? { ...l, totalRepaid: 300 } : l)),
  cardTxns: [...data.cardTxns, { cardId: 'c1', type: 'payment', amount: 400, date: '2026-11-28' }] }
const r3 = plan(openDues(paidData, today), r2.sent, today, nineAm)
assert.deepEqual(r3.add, [])
assert.deepEqual(r3.done.sort(), ['card:c1:2026-12-03', 'lending:l1:2026-11-29', 'low:a1:2026-12-02'])

// Days later, Rahul still unpaid → one Overdue reminder; the EMI date passed → done.
const later = '2026-12-06'
// Next runs keep resending them (a run may have failed) for RESEND days.
const r3b = plan(openDues(paidData, today), r3.sent, today, nineAm, r3.closed)
assert.deepEqual(r3b.done.sort(), r3.done.sort())
const day6 = '2026-12-03'
assert.ok(plan(openDues(paidData, day6), r3.sent, day6, nineAm, r3.closed).done.includes('lending:l1:2026-11-29'))
// Reopened (repayment deleted) → no longer sent as done.
const reopened = plan(open, r3.sent, today, nineAm, r3.closed)
assert.ok(!reopened.done.includes('lending:l1:2026-11-29'))

const r4 = plan(openDues(paidData, later), r3.sent, later, Date.parse('2026-12-06T09:00:00+04:00'), r3.closed)
assert.ok(r4.add.some((a) => a.title === '⏰ Overdue: Repay ₹10,000 to Rahul (was due 27 Nov)'))
assert.ok(r4.add.some((a) => a.notes.endsWith('Ref: borrowing:b1:2026-11-27:overdue')))
assert.ok(r4.done.includes('emi:e1:2026-12-04'))
assert.ok(!r4.done.includes('lending:l1:2026-11-29'))          // RESEND days passed
assert.ok(!r4.done.some((k) => k.endsWith(':overdue')))
const r5 = plan(openDues(paidData, later), r4.sent, later)
assert.ok(!r5.add.some((a) => a.title.includes('Rahul')))     // overdue nudge only once

// Due day 31 clamps to the month's last day.
assert.equal(openDues({ cards: [{ id: 'x', cardName: 'X', paymentDueDay: 31 }] }, today)[0].due, '2026-11-30')

assert.equal(alertAt('2026-12-03', nineAm), '2026-12-02T09:00:00+04:00')
assert.equal(alertAt('2026-11-28', nineAm + 60e3), '2026-11-28T09:00:00+04:00')
assert.equal(alertAt('2026-11-27', nineAm + 60e3), '2026-11-27T05:03:00Z')
assert.equal(dayKey('2026-01-02T22:00:00Z'), '2026-01-03')
// EMIs are first sent 7 days ahead; one sent earlier is kept, not ticked off.
const far = openDues({ emis: [{ id: 'm', purpose: 'Mortgage', monthlyAmount: 1, startDate: '2024-06-05' }] }, '2026-12-06')
assert.equal(far[0].due, '2027-01-05')
assert.deepEqual(plan(far, {}, '2026-12-06').add, [])
assert.deepEqual(plan(far, {}, '2026-12-06').sent, {})
const early = plan(far, { 'emi:m:2027-01-05': '2027-01-05' }, '2026-12-06')
assert.deepEqual([early.add, early.done], [[], []])
const near = openDues({ emis: [{ id: 'm', purpose: 'Mortgage', monthlyAmount: 1, startDate: '2024-06-05' }] }, '2026-12-29')
assert.equal(plan(near, {}, '2026-12-29').add.length, 1)

console.log('dues selfcheck ok')

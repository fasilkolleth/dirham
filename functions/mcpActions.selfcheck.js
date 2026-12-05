// Run: node functions/mcpActions.selfcheck.js
// The connector's write actions and their undo, against an in-memory Firestore.
import assert from 'node:assert/strict'
import admin from 'firebase-admin'

const store = new Map() // 'collection/id[/sub/id]' → data
let n = 0
const INC = Symbol('inc')
const apply = (old, patch) => {
  const out = { ...old }
  for (const [k, v] of Object.entries(patch)) out[k] = v?.[INC] != null ? (Number(old[k]) || 0) + v[INC] : v
  return out
}
const doc = (path) => ({
  id: path.split('/').pop(),
  get ref() { return this },
  get: async () => ({ exists: store.has(path), id: path.split('/').pop(), data: () => store.get(path) && { ...store.get(path) } }),
  set: async (d) => { store.set(path, { ...d }) },
  update: async (d) => { assert.ok(store.has(path), `update of missing ${path}`); store.set(path, apply(store.get(path), d)) },
  delete: async () => { store.delete(path) },
  collection: (name) => collection(`${path}/${name}`),
})
const collection = (path) => ({
  doc: (id) => doc(`${path}/${id}`),
  add: async (d) => { const id = `auto${++n}`; store.set(`${path}/${id}`, { ...d }); return doc(`${path}/${id}`) },
  get: async () => {
    const docs = [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/'))
      .map((k) => ({ id: k.split('/').pop(), ref: doc(k), data: () => ({ ...store.get(k) }) }))
    return { docs, empty: !docs.length }
  },
})
const firestore = () => ({ collection, doc })
firestore.FieldValue = { serverTimestamp: () => 'now', increment: (v) => ({ [INC]: v }) }
Object.defineProperty(admin, 'firestore', { value: firestore, configurable: true })

const { HANDLERS: h, todayDubai } = await import('./mcp.js')
const get = (p) => store.get(p)
const put = (p, d) => store.set(p, d)
const rejects = (p, re) => assert.rejects(p, re)
const today = todayDubai()

put('bank_accounts/dib', { bankName: 'Dubai Islamic Bank', currency: 'AED', balance: 1.34, accountNumber: '111' })
put('bank_accounts/sav', { bankName: 'Emirates NBD Savings', currency: 'AED', balance: 5000, accountNumber: '222' })
put('bank_accounts/cur', { bankName: 'Emirates NBD Current', currency: 'AED', balance: 100 })
put('bank_accounts/inr', { bankName: 'Federal Bank', currency: 'INR', balance: 500 })

// Balance, by initials; undo restores it unless it changed since.
assert.match(await h.set_balance({ account: 'DIB', balance: 4000 }), /1\.34 → 4000 AED/)
assert.equal(get('bank_accounts/dib').balance, 4000)
await h.undo()
assert.equal(get('bank_accounts/dib').balance, 1.34)
await h.set_balance({ account: 'DIB', balance: 4000 })
put('bank_accounts/dib', { ...get('bank_accounts/dib'), balance: 3999 })
assert.match(await h.undo(), /Could not undo/)
assert.equal(get('bank_accounts/dib').balance, 3999)
await rejects(h.set_balance({ account: 'Emirates NBD', balance: 1 }), /several accounts/)
await rejects(h.set_balance({ account: 'DIB', balance: '' }), /number/)

// Transfer: a numbered account waits for its SMS, an unnumbered one moves now.
const t = await h.transfer({ from: 'Emirates NBD Savings', to: 'Emirates NBD Current', amount: 300 })
assert.equal(get('bank_accounts/sav').balance, 5000)
assert.equal(get('bank_accounts/cur').balance, 400)
assert.match(t, /NOT changed yet for: Emirates NBD Savings/)
await h.undo()
assert.equal(get('bank_accounts/cur').balance, 100)
assert.ok(![...store.keys()].some((k) => k.startsWith('transfers/')))
await rejects(h.transfer({ from: 'DIB', to: 'Federal', amount: 1 }), /same currency/)

// Cheque and maintenance fee.
put('property_owned/o1', { buildingName: 'Etlala 1', roomNumber: '1015', currency: 'AED' })
put('property_owned/o1/cheques/c1', { amount: 14250, dueDate: '2026-12-07', status: 'pending', accountId: 'cur', chequeNumber: '2' })
put('property_owned/o1/cheques/c2', { amount: 14250, dueDate: '2027-03-07', status: 'pending' })
put('property_owned/o1/maintenance_fees/f4', { year: 2026, quarter: 'Q4', amount: 2000, status: 'pending' })
put('property_rented/r1', { buildingName: 'Al Wazir', currency: 'AED' })
await h.property_payment({ kind: 'cheque', property: 'Etlala' })
assert.equal(get('property_owned/o1/cheques/c1').status, 'cleared')
assert.equal(get('property_owned/o1/cheques/c2').status, 'pending')
assert.equal(get('bank_accounts/cur').balance, 14350)
await h.undo()
assert.equal(get('property_owned/o1/cheques/c1').status, 'pending')
assert.equal(get('property_owned/o1/cheques/c1').postedAmount, 0)
assert.equal(get('bank_accounts/cur').balance, 100)
await h.property_payment({ kind: 'maintenance', property: 'etlala', quarter: 'Q4', account: 'Emirates NBD Current' })
assert.equal(get('property_owned/o1/maintenance_fees/f4').datePaid, today)
assert.equal(get('bank_accounts/cur').balance, -1900)
await h.undo()
assert.equal(get('bank_accounts/cur').balance, 100)
await rejects(h.property_payment({ kind: 'cheque', property: 'Al Wazir' }), /No pending cheque/)
await rejects(h.property_payment({ kind: 'cheque', property: '' }), /Several properties/)

// Loan edit: never guesses between several loans.
put('lending/l1', { borrowerName: 'Vipin Roommate', amountLent: 1700, agreedDueDate: '2026-12-10', reason: 'November rent' })
put('lending/l2', { borrowerName: 'Vipin Roommate', amountLent: 331.5, agreedDueDate: '2026-12-10', reason: 'November SEWA bill' })
await rejects(h.edit_loan({ person: 'Vipin', dueDate: '2026-12-15' }), /NOT CHANGED/)
await h.edit_loan({ person: 'Vipin', match: 'rent', dueDate: '2026-12-15' })
assert.equal(get('lending/l1').agreedDueDate, '2026-12-15')
assert.equal(get('lending/l2').agreedDueDate, '2026-12-10')
await h.undo()
assert.equal(get('lending/l1').agreedDueDate, '2026-12-10')
await h.edit_loan({ person: 'Vipin', all: true, dueDate: '2026-12-20' })
assert.equal(get('lending/l2').agreedDueDate, '2026-12-20')
await h.undo()
assert.equal(get('lending/l2').agreedDueDate, '2026-12-10')

// EMI add / close.
await rejects(h.emi({ action: 'add', name: 'CBD Quick Cash', lender: 'CBD', monthly: 2638.66 }), /missing/)
await h.emi({ action: 'add', name: 'CBD Quick Cash', lender: 'CBD', monthly: 2638.66, startDate: '2026-01-20', endDate: '2030-01-20', account: 'Emirates NBD Current' })
const key = [...store.keys()].find((k) => k.startsWith('emi_tracker/'))
assert.equal(get(key).accountId, 'cur')
await rejects(h.emi({ action: 'add', name: 'cbd quick cash', lender: 'CBD', monthly: 1, startDate: '2026-01-20', endDate: '2030-01-20' }), /already exists/)
await h.emi({ action: 'close', name: 'quick cash' })
assert.ok(get(key).endDate < today)
await h.undo()
assert.equal(get(key).endDate, '2030-01-20')
await h.undo()
assert.equal(get(key), undefined)

console.log('mcp actions self-check passed')

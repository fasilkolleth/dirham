// Runnable self-check: `node mcp.selfcheck.js`
import assert from 'node:assert'
import { pkceOk, cur, budgetDocId, todayDubai, matchName, addToBudget, undoBudget } from './mcp.js'

// PKCE: challenge cross-checked with `openssl dgst -sha256 -binary | base64url`.
assert.ok(pkceOk('dBjftJeZ4CVP-mJ0kq0ZQfGr4qWxq8l79Dg6S-7TZJ0', 'GdQx9Xjv2YxrT0OjJnGxcum_Rf_pP7iZpmimhEHn_Ko'))
assert.ok(!pkceOk('wrong', 'GdQx9Xjv2YxrT0OjJnGxcum_Rf_pP7iZpmimhEHn_Ko'))
assert.ok(!pkceOk(undefined, undefined))

// Currency worlds + budget doc ids (must match useBudget).
assert.strictEqual(cur('inr'), 'INR')
assert.strictEqual(cur(''), 'AED')
assert.strictEqual(budgetDocId('2026-11', 'AED'), '2026-11')
assert.strictEqual(budgetDocId('2026-11', 'INR'), '2026-11__INR')
assert.match(todayDubai(), /^\d{4}-\d{2}-\d{2}$/)

// Name matching.
const people = [{ name: 'Rahul Kumar' }, { name: 'Anas' }, { name: 'Rahul Kumar' }]
assert.strictEqual(matchName(people, 'anas').length, 1)
assert.strictEqual(matchName(people, 'Rahul').length, 2) // same person, two loans
assert.strictEqual(matchName(people, 'Rahul P').length, 0) // full name never loosens
assert.strictEqual(matchName([{ name: 'Rahul Kumar' }, { name: 'Rahul Nair' }], 'rahul').length, 2) // caller rejects: 2 people

// Budget: new category, then add to it, then undo both.
let r = addToBudget([], { type: 'expense', category: 'Fuel', amount: 45, newId: 'f1' })
assert.ok(r.created)
assert.strictEqual(r.posted, 0)
assert.strictEqual(r.items[0].actual, 45)
r = addToBudget(r.items, { type: 'expense', category: ' fuel ', amount: 30, newId: 'unused' })
assert.ok(!r.created)
assert.strictEqual(r.items.length, 1)
assert.strictEqual(r.items[0].actual, 75)
let u = undoBudget(r.items, { itemId: 'f1', amount: 30, created: false })
assert.strictEqual(u.items[0].actual, 45)
u = undoBudget(u.items, { itemId: 'f1', amount: 45, created: true })
assert.strictEqual(u.items.length, 0) // created by us and now empty → removed

// Income with the same name is a different item from the expense.
r = addToBudget([{ id: 'e', type: 'expense', category: 'Salary', actual: 0, planned: 0 }], { type: 'income', category: 'Salary', amount: 9000, newId: 's' })
assert.ok(r.created)

// Account-linked item: postedAmount follows actual (useBudget's reconcile rule).
const linked = [{ id: 'g', type: 'expense', category: 'Groceries', planned: 1000, actual: 200, accountId: 'acc', postedAmount: 200 }]
r = addToBudget(linked, { type: 'expense', category: 'Groceries', amount: 50 })
assert.strictEqual(r.posted, 50)
assert.strictEqual(r.item.postedAmount, 250)
u = undoBudget(r.items, { itemId: 'g', amount: 50, created: false })
assert.strictEqual(u.posted, -50)
assert.strictEqual(u.item.actual, 200)
assert.strictEqual(u.items[0].postedAmount, 200)

// A new item linked to a named account posts its whole amount.
r = addToBudget([], { type: 'expense', category: 'Rent', amount: 5000, accountId: 'acc', newId: 'r' })
assert.strictEqual(r.posted, 5000)
u = undoBudget(r.items, { itemId: 'r', amount: 5000, created: true })
assert.strictEqual(u.posted, -5000)
assert.strictEqual(u.items.length, 0)

console.log('mcp self-check passed')

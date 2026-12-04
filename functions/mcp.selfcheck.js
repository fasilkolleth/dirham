// Runnable self-check: `node mcp.selfcheck.js`
import assert from 'node:assert'
import { pkceOk, cur, budgetDocId, todayDubai, matchName, soundsLike, mergePeople, slimCard, slimEmis, addToBudget, undoBudget, changeBudget, revertBudget, findLine, applyCardPayments, CALLBACKS, redirectBack, slimLoan } from './mcp.js'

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

// Misheard names: flagged against known people, different names are not.
{
  const known = ['Josmy', 'Shakeel', 'Thasneem', 'Vipin Roommate', 'Aslam', 'Arshad', 'Avinash', 'Siva Samsung', 'Sairam Samsung', 'Sajila', 'Kunhu', 'Geethu', 'Ajmal Jamal'].map((name) => ({ name }))
  const like = (n) => soundsLike(known, n).map((p) => p.name)
  assert.deepEqual(like('Josni'), ['Josmy'])
  assert.deepEqual(like('Josmi'), ['Josmy'])
  assert.deepEqual(like('Jasmi'), ['Josmy'])
  assert.deepEqual(like('Shakil'), ['Shakeel'])
  assert.deepEqual(like('Tasnim'), ['Thasneem'])
  assert.deepEqual(like('Vipan'), ['Vipin Roommate'])
  assert.deepEqual(like('Arshid'), ['Arshad'])
  assert.deepEqual(like('Githu'), ['Geethu'])
  for (const n of ['Rahul', 'Anas', 'Osama', 'Jobin', 'Siva Kumar', 'Ali', '']) assert.deepEqual(like(n), [], n)
  // Known names never flag one another.
  for (const { name } of known) assert.deepEqual(like(name), [name])

  // People include loan-only names (settled too), once each, with a renamed contact's current name.
  assert.deepEqual(
    mergePeople(
      [{ id: 'c1', name: 'Sajila' }, { id: 'c2', name: 'Arshad' }],
      [{ borrowerName: 'Josmy', contactId: '' }, { borrowerName: 'josmy ' }, { borrowerName: 'Sajla', contactId: 'c1' },
        { lenderName: 'Arshad', contactId: '' }, { lenderName: 'Old', contactId: 'gone' }, {}],
    ),
    [{ name: 'Sajila', contactId: 'c1' }, { name: 'Arshad', contactId: 'c2' }, { name: 'Josmy', contactId: '' }, { name: 'Old', contactId: 'gone' }],
  )
}

// Snapshot shapes drop ids, timestamps, empty fields and ended EMIs.
assert.deepEqual(
  slimCard({ id: 'x', cardName: 'FAB', last4: '7208', creditLimit: 10000, currency: '', availableBalance: 7696.84, createdAt: 't', dueDate: '', minDue: null }),
  { name: 'FAB', last4: '7208', currency: 'AED', limit: 10000, available: 7696.84 },
)
assert.deepEqual(
  slimEmis([
    { id: 'a', purpose: 'Car Loan', lender: 'DIB', monthlyAmount: 790, currency: 'AED', startDate: '2022-06-22', endDate: '2027-09-24', autoPay: true, accountId: 'acc', calendarEventId: 'c', payments: [{ month: '2026-05' }, { month: '2026-04' }] },
    { purpose: 'iPhone', monthlyAmount: 391.58, endDate: '2026-09-22' },
    { purpose: 'RD', monthlyAmount: 5000, currency: 'INR', autoPay: false, endDate: '2026-11-29' },
  ], [{ id: 'acc', bankName: 'Emirates NBD Current' }], '2026-11-29'),
  [
    { name: 'Car Loan', lender: 'DIB', monthly: 790, currency: 'AED', start: '2022-06-22', end: '2027-09-24', autoPay: true, account: 'Emirates NBD Current' },
    { name: 'RD', monthly: 5000, currency: 'INR', end: '2026-11-29' },
  ],
)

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

// ── budget tool: SET planned/actual, paid as planned, template, undo ─────────
{
  const groups = [
    { id: 'cc', name: 'Credit Cards', cardLinked: true },
    { id: 'wm', name: 'Wifi & Mobile', fixed: true },
    { id: 'ln', name: 'Loans', fixed: true },
  ]
  const cards = [{ id: 'fab', cardName: 'FAB Cashback Card' }]
  const items = [
    { id: 'w', category: 'Wifi Share', type: 'expense', groupId: 'wm', planned: 100, actual: 0 },
    { id: 'd', category: 'Du Postpaid Bill', type: 'expense', groupId: 'wm', planned: 225, actual: 0 },
    { id: 'car', category: 'Car Loan - Dubai Islamic Bank', type: 'expense', groupId: 'ln', planned: 790, actual: 0, accountId: 'dib', postedAmount: 0 },
    { id: 'f', category: 'Monthly Expenses - FAB', type: 'expense', groupId: 'cc', planned: 1000, actual: 0 },
    { id: 'x', category: 'Monthly Transfer to India', type: 'expense', groupId: '', planned: 1295, actual: 0 },
  ]
  let n = 0
  const newId = () => `new${++n}`
  const shown = applyCardPayments(items, groups, cards, [], '2026-11')

  assert.deepEqual(findLine(items, 'wifi').map((i) => i.id), ['w'])
  assert.deepEqual(findLine(items, 'monthly').length, 2) // ambiguous

  // "all fixed bills paid as planned": Wifi, Du and the car loan; the FAB card line waits for its SMS.
  let r = changeBudget(items, { shown, groups, paidGroups: ['fixed'], newId })
  assert.deepEqual(r.items.map((i) => i.actual), [100, 225, 790, 0, 0])
  assert.deepEqual(r.posts, [{ accountId: 'dib', delta: -790, category: 'Car Loan - Dubai Islamic Bank', id: 'car' }])
  assert.equal(r.items[2].postedAmount, 790)
  assert.equal(r.touched.length, 3)

  // Set planned + exact actual; "paid" on a card line overrides its payment figure.
  r = changeBudget(items, { shown, groups, newId, changes: [
    { category: 'Transfer to India', planned: 1000, actual: 900 },
    { category: 'monthly expenses - fab', paid: true },
    { category: 'monthly', paid: true },             // ambiguous → refused
    { category: 'Gym', planned: 150 },                // new line
  ] })
  assert.equal(r.items[4].planned, 1000)
  assert.equal(r.items[4].actual, 900)
  assert.equal(r.items[3].actual, 1000)
  assert.equal(r.items[3].manualActual, true)
  assert.equal(r.items[4].manualActual, undefined)
  assert.ok(r.lines[2].startsWith('✗'))
  assert.equal(r.items.at(-1).category, 'Gym')
  assert.deepEqual(r.touched.find((t) => t.id === 'new1'), { id: 'new1', before: null })

  // Template: only missing categories, actual 0.
  r = changeBudget(items, { groups, newId, loadTemplate: true, template: [
    { id: 't1', category: 'wifi share', planned: 100 }, { id: 't2', category: 'Emergency Fund', planned: 1000 }] })
  assert.equal(r.items.length, 6)
  assert.equal(r.items[5].category, 'Emergency Fund')
  assert.equal(r.items[5].actual, 0)

  // Undo restores only the touched lines and reverses the posting; a line
  // edited in the app meanwhile (Du) keeps the app's value... unless touched.
  const done = changeBudget(items, { shown, groups, paidGroups: ['Loans'], changes: [{ category: 'Gym', planned: 150 }], newId })
  const appEdited = done.items.map((i) => (i.id === 'x' ? { ...i, actual: 50 } : i))
  const back = revertBudget(appEdited, done.touched)
  assert.equal(back.items.find((i) => i.id === 'car').actual, 0)
  assert.equal(back.items.find((i) => i.id === 'x').actual, 50)
  assert.equal(back.items.some((i) => i.category === 'Gym'), false)
  assert.deepEqual(back.posts, [{ accountId: 'dib', delta: 790, category: 'Car Loan - Dubai Islamic Bank', id: 'car' }])
}

// ChatGPT sign-in: its fixed callback is allowed, and gets our issuer back.
{
  const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect'
  assert.ok(CALLBACKS.includes(redirectUri))
  const url = new URL(redirectBack({ redirectUri, state: 's1', iss: 'https://nest.example' }, 'c1'))
  assert.equal(url.origin + url.pathname, redirectUri)
  assert.deepEqual(Object.fromEntries(url.searchParams), { code: 'c1', state: 's1', iss: 'https://nest.example' })
}

// Open loans keep their description; the automatic note is noise.
{
  const l = slimLoan({ id: 'a', name: 'Rahul', amount: 100, remaining: 100, date: '2026-11-27', reason: 'November rent', notes: 'Added via Claude' })
  assert.equal(l.for, 'November rent')
  assert.equal(l.notes, undefined)
  assert.equal(slimLoan({ notes: 'Total bill 690' }).notes, 'Total bill 690')
}

console.log('mcp self-check passed')

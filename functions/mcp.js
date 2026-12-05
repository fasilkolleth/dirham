// Claude / ChatGPT connector: a remote MCP server (Streamable HTTP, JSON responses only)
// plus the minimal OAuth 2.1 authorization server they need to connect to it.
// Served through Firebase Hosting rewrites (firebase.json) so the MCP endpoint,
// the OAuth endpoints and the /.well-known metadata all share the app's domain.
//
// Sign-in reuses the app's own login: /mcp/authorize sends the browser to the
// /connect-claude page, where the signed-in owner taps Allow and the
// approveClaudeConnect callable (index.js) issues the one-time code.
//
// Writes mirror the app's own hooks (useLending, useBorrowing, useBudget) with
// the admin SDK, the same way cardSmsWebhook mirrors firestore.js.
import admin from 'firebase-admin'
import crypto from 'node:crypto'
import { HttpsError } from 'firebase-functions/v2/https'

const db = () => admin.firestore()
const now = () => admin.firestore.FieldValue.serverTimestamp()

// Hosted Claude apps (web, desktop, mobile) and ChatGPT. ChatGPT uses its fixed
// address only because we send `iss` back (RFC 9207, see redirectBack).
export const CALLBACKS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  'https://chatgpt.com/connector_platform_oauth_redirect',
]
// Never readable through the query tool: OAuth state, tokens, the FCM token.
const HIDDEN = new Set(['user_calendar', 'mcp_auth', 'mcp_codes', 'mcp_tokens'])

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('base64url')
const randomToken = () => crypto.randomBytes(32).toString('base64url')
export const pkceOk = (verifier, challenge) => !!verifier && !!challenge && sha256(verifier) === challenge

// ── Pure helpers (covered by mcp.selfcheck.js) ───────────────────────────────

// An open loan as the snapshot shows it. `for` is the app's description field
// (`reason`); notes only when the user wrote something there.
export const slimLoan = (l) => ({
  id: l.id, person: l.name, amount: l.amount, remaining: l.remaining, currency: cur(l.currency),
  date: l.date, dueDate: l.agreedDueDate || '',
  for: l.reason || undefined,
  notes: l.notes && l.notes !== 'Added via Claude' ? l.notes : undefined,
})

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
// Same two-world rule as src/utils/currencies.js normCurrency.
export const cur = (c) => (String(c || '').toUpperCase() === 'INR' ? 'INR' : 'AED')
// Same doc ids as budgetDocId() in src/hooks/useBudget.js.
export const budgetDocId = (month, currency) => (cur(currency) === 'AED' ? month : `${month}__${cur(currency)}`)
export const todayDubai = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

// Exact name first; a bare first name also matches a full one ("Rahul" ↔
// "Rahul Kumar"), but a full name never loosens ("Rahul P" is someone else).
// Returns every candidate; the caller rejects them if they're different people.
export const matchName = (rows, name) => {
  const n = norm(name)
  const exact = rows.filter((r) => norm(r.name) === n)
  if (exact.length || n.includes(' ')) return exact
  return rows.filter((r) => norm(r.name).split(' ')[0] === n)
}

// Letters voice typing tends to swap, folded together: Josni/Josmy, Shakil/Shakeel, Tasnim/Thasneem.
const soundKey = (s) => norm(s).replace(/[^a-z]/g, '')
  .replace(/ph/g, 'f').replace(/([a-z])h/g, (m, c) => ('aeiou'.includes(c) ? m : c))
  .replace(/ee|ea|y/g, 'i').replace(/oo/g, 'u').replace(/m/g, 'n').replace(/w/g, 'v').replace(/z/g, 's')
  .replace(/(.)\1+/g, '$1')

// True when one insert, delete or swap of a letter (or none) turns a into b.
const oneEditApart = (a, b) => {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
}

// Known people whose name sounds like `name`. Loose on purpose: a hit only
// makes Claude check the name before saving, it never changes one by itself.
export const soundsLike = (rows, name) => {
  const first = (s) => norm(s).split(' ')[0]
  return rows.filter((r) => {
    const whole = norm(name).includes(' ') && norm(r.name).includes(' ')
    const [a, b] = (whole ? [name, r.name] : [first(name), first(r.name)]).map(soundKey)
    if (!a || !b) return false
    return Math.min(a.length, b.length) >= 4 ? oneEditApart(a, b) : a === b
  })
}

// Everyone Nest knows: contacts, plus names that exist only on loans, settled
// ones included (older loans were saved without a contact).
export const mergePeople = (contacts, loans) => {
  const ids = new Set(contacts.map((c) => c.id))
  const people = new Map()
  const add = (name, contactId) => {
    if (norm(name) && !people.has(norm(name))) people.set(norm(name), { name: name.trim(), contactId })
  }
  contacts.forEach((c) => add(c.name, c.id))
  loans.filter((l) => !ids.has(l.contactId)).forEach((l) => add(l.borrowerName || l.lenderName, l.contactId || ''))
  return [...people.values()]
}

// Adds `amount` to the month's item for that category, or appends a new item.
// Mirrors reconcileItemPosting in useBudget: an account-linked item's
// postedAmount follows actual, and `posted` is how much that moved, so the
// app's next save of the item doesn't post it a second time.
export const addToBudget = (items, { type, category, amount, accountId, newId }) => {
  const i = items.findIndex((it) => it.type === type && norm(it.category) === norm(category))
  if (i < 0) {
    const item = {
      id: newId, category, type, planned: 0, actual: amount, notes: 'Added via Claude',
      accountId: accountId || '', groupId: '', postedAmount: accountId ? amount : 0,
    }
    return { items: [...items, item], item, created: true, posted: item.postedAmount }
  }
  const prev = items[i]
  const actual = (Number(prev.actual) || 0) + amount
  const item = { ...prev, actual, postedAmount: prev.accountId ? actual : 0 }
  const posted = item.postedAmount - (Number(prev.postedAmount) || 0)
  return { items: items.map((x, k) => (k === i ? item : x)), item, created: false, posted }
}

// Reverses addToBudget. Drops the item only if this connector created it and
// nothing else has been put on it since.
export const undoBudget = (items, { itemId, amount, created }) => {
  const prev = items.find((x) => x.id === itemId)
  if (!prev) return { items, item: null, posted: 0 }
  const prevPosted = Number(prev.postedAmount) || 0
  const actual = (Number(prev.actual) || 0) - amount
  if (created && actual <= 0 && !Number(prev.planned)) {
    return { items: items.filter((x) => x.id !== itemId), item: prev, posted: -prevPosted }
  }
  const item = { ...prev, actual, postedAmount: prev.accountId ? actual : 0 }
  return { items: items.map((x) => (x.id === itemId ? item : x)), item, posted: item.postedAmount - prevPosted }
}

// Mirror of cardForItem / applyCardPayments in src/utils/budgetGroups.js:
// a credit-card bill line shows that card's payments in the month as its
// actual, unless one was typed by hand (manualActual).
const GENERIC = new Set(['card', 'cards', 'credit', 'monthly', 'expenses', 'expense', 'bank', 'cashback',
  'bill', 'bills', 'payment', 'payments', 'the', 'and', 'for', 'emi', 'emis', 'quick', 'cash'])
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !GENERIC.has(w))
export const cardForItem = (item, cards) => {
  if (item.cardId !== undefined) return cards.find((c) => c.id === item.cardId) || null
  const w = new Set(words(item.category))
  const hits = cards.filter((c) => words(c.cardName).some((x) => w.has(x)))
  return hits.length === 1 ? hits[0] : null
}
export const applyCardPayments = (items, groups, cards, txns, month) => {
  const g = groups.find((x) => x.cardLinked)
  if (!g) return items
  return items.map((item) => {
    if (item.groupId !== g.id || item.type !== 'expense') return item
    const card = cardForItem(item, cards)
    if (!card) return item
    if (item.manualActual) return { ...item, cardName: card.cardName }
    const actual = txns.filter((t) => t.cardId === card.id && t.type === 'payment' && String(t.date || '').slice(0, 7) === month)
      .reduce((s, t) => s + (Number(t.amount) || 0), 0)
    return { ...item, actual, cardName: card.cardName, autoActual: true }
  })
}

// The line a spoken category means: exact name, else lines whose name
// contains it (or is contained in it). The caller rejects several.
export const findLine = (items, category) => {
  const n = norm(category)
  const exact = items.filter((i) => norm(i.category) === n)
  if (exact.length) return exact
  return items.filter((i) => norm(i.category).includes(n) || (norm(i.category).length >= 3 && n.includes(norm(i.category))))
}

// Pure: applies SET-style budget changes. `shown` = the same items as the
// app displays them (card lines with their payment actual). Returns the new
// items, every touched line's previous state (null = added) for undo, the
// bank postings to make, and one line of text per change.
export function changeBudget(items, { shown = items, groups = [], template = [], loadTemplate, changes = [], paidGroups = [], newId }) {
  const out = items.map((i) => ({ ...i }))
  const shownById = new Map(shown.map((i) => [i.id, i]))
  const touched = new Map()
  const lines = []
  const cardGroupId = groups.find((g) => g.cardLinked)?.id
  const isCardLine = (it) => !!shownById.get(it.id)?.cardName
  const touch = (it) => { if (!touched.has(it.id)) touched.set(it.id, items.find((x) => x.id === it.id) || null) }
  const setActual = (it, v) => {
    touch(it)
    it.actual = v
    if (isCardLine(it) || (it.groupId === cardGroupId && it.cardId)) it.manualActual = true
  }

  if (loadTemplate) {
    const have = new Set(out.map((i) => norm(i.category)))
    const add = template.filter((t) => !have.has(norm(t.category)))
    for (const t of add) {
      const it = { ...t, id: newId(), actual: 0, postedAmount: 0 }
      touched.set(it.id, null)
      out.push(it)
    }
    lines.push(add.length ? `✓ Added ${add.length} line${add.length > 1 ? 's' : ''} from the template` : '✓ Every template line is already in this month')
  }

  for (const c of changes) {
    const hits = findLine(out, c.category || '')
    if (hits.length > 1) { lines.push(`✗ "${c.category}" matches several lines: ${hits.map((h) => h.category).join(', ')}`); continue }
    let it = hits[0]
    if (!it) {
      if (c.planned == null && c.actual == null) { lines.push(`✗ No budget line called "${c.category}"`); continue }
      it = { id: newId(), category: String(c.category).trim(), type: c.type === 'income' ? 'income' : 'expense', planned: 0, actual: 0, notes: 'Added via Claude', accountId: '', groupId: '', postedAmount: 0 }
      touched.set(it.id, null)
      out.push(it)
    }
    const said = []
    if (c.planned != null) { touch(it); it.planned = Number(c.planned) || 0; said.push(`planned ${it.planned}`) }
    if (c.actual != null) { setActual(it, Number(c.actual) || 0); said.push(`${it.type === 'income' ? 'received' : 'paid'} ${it.actual}`) }
    else if (c.paid) { setActual(it, Number(it.planned) || 0); said.push(`${it.type === 'income' ? 'received' : 'paid'} ${it.actual} as planned`) }
    lines.push(said.length ? `✓ ${it.category}: ${said.join(', ')}` : `✗ ${it.category}: nothing to change`)
  }

  for (const name of paidGroups) {
    const gs = norm(name) === 'fixed' ? groups.filter((g) => g.fixed)
      : groups.filter((g) => norm(g.name) === norm(name) || norm(g.name).includes(norm(name)))
    if (!gs.length) { lines.push(`✗ No budget group called "${name}"`); continue }
    const ids = new Set(gs.map((g) => g.id))
    // Card lines still waiting for their payment SMS are left for the SMS.
    const due = out.filter((it) => {
      const sh = shownById.get(it.id) || it
      return ids.has(it.groupId) && (Number(it.planned) || 0) > 0 && !(Number(sh.actual) || 0) && !sh.autoActual
    })
    for (const it of due) setActual(it, Number(it.planned) || 0)
    lines.push(due.length
      ? `✓ Marked paid as planned: ${due.map((it) => `${it.category} ${it.actual}`).join(', ')}`
      : `✓ Nothing unpaid in ${gs.map((g) => g.name).join(', ')}`)
  }

  // Account-linked lines post their actual, as reconcileItemPosting does.
  const posts = []
  for (const [id, before] of touched) {
    const it = out.find((x) => x.id === id)
    if (!it) continue
    const posted = it.accountId ? Number(it.actual) || 0 : 0
    const delta = posted - (Number(before?.postedAmount) || 0)
    it.postedAmount = posted
    if (it.accountId && delta) posts.push({ accountId: it.accountId, delta: (it.type === 'income' ? 1 : -1) * delta, category: it.category, id })
  }
  return { items: out, touched: [...touched].map(([id, before]) => ({ id, before })), posts, lines }
}

// Pure: reverses changeBudget's touched lines on the current items, leaving
// anything else edited in the app since alone.
export function revertBudget(items, touched) {
  let out = items.map((i) => ({ ...i }))
  const posts = []
  for (const { id, before } of touched) {
    const cur = out.find((x) => x.id === id)
    if (!cur) continue // deleted in the app: its posting was reversed there
    const sign = cur.type === 'income' ? 1 : -1
    const delta = (Number(before?.postedAmount) || 0) - (Number(cur.postedAmount) || 0)
    if (cur.accountId && delta) posts.push({ accountId: cur.accountId, delta: sign * delta, category: cur.category, id })
    out = before ? out.map((x) => (x.id === id ? before : x)) : out.filter((x) => x.id !== id)
  }
  return { items: out, posts }
}

// ── Firestore helpers ────────────────────────────────────────────────────────

// Timestamps → ISO strings, raw SMS text dropped (noise for the model).
const clean = (data) => Object.fromEntries(Object.entries(data)
  .filter(([k]) => k !== 'rawText')
  .map(([k, v]) => [k, typeof v?.toDate === 'function' ? v.toDate().toISOString() : v]))

const all = async (name) => (await db().collection(name).get()).docs.map((d) => clean({ id: d.id, ...d.data() }))

// Mirror of adjustAccountBalance (firestore.js): SMS-tracked accounts (account
// number on file) keep the bank's balance, only the posting is logged.
async function adjust(accountId, delta, reason, sourceType, sourceId) {
  if (!accountId || !delta) return
  const acc = db().collection('bank_accounts').doc(accountId)
  if (!(await acc.get()).data()?.accountNumber) {
    await acc.update({ balance: admin.firestore.FieldValue.increment(delta) })
  }
  await db().collection('bank_balance_history').add({
    accountId, delta, reason, sourceType, sourceId, date: new Date().toISOString(), updatedAt: now(),
  })
}

async function findAccount(name, currency) {
  if (!name) return null
  const n = norm(name)
  const hits = (await all('bank_accounts')).filter((a) => cur(a.currency) === currency && (
    a.id === name || norm(a.bankName).includes(n) || (n.length >= 3 && String(a.accountNumber || '').endsWith(n))))
  if (hits.length === 1) return hits[0]
  throw new Error(hits.length
    ? `"${name}" matches several ${currency} accounts: ${hits.map((a) => a.bankName).join(', ')}`
    : `No ${currency} bank account matches "${name}"`)
}

const LOANS = {
  lending: { person: 'borrowerName', amount: 'amountLent', date: 'dateLent' },
  borrowing: { person: 'lenderName', amount: 'amountBorrowed', date: 'dateBorrowed' },
}

async function openLoans(kind) {
  const f = LOANS[kind]
  return (await all(kind))
    .map((l) => ({ ...l, name: l[f.person], amount: Number(l[f.amount]) || 0, date: l[f.date] || '' }))
    .map((l) => ({ ...l, remaining: Math.max(0, l.amount - (Number(l.totalRepaid) || 0)) }))
    .filter((l) => l.remaining > 0)
}

async function knownPeople() {
  const [contacts, lending, borrowing] = await Promise.all([all('contacts'), all('lending'), all('borrowing')])
  return mergePeople(contacts, [...lending, ...borrowing])
}

async function recomputeRepaid(loanRef) {
  const snap = await loanRef.collection('repayments').get()
  await loanRef.update({ totalRepaid: snap.docs.reduce((s, d) => s + (d.data().amount || 0), 0) })
}

const onePerson = (hits, name) => {
  const names = [...new Set(hits.map((h) => h.name))]
  if (names.length > 1) throw new Error(`"${name}" matches several people: ${names.join(', ')}. Use the full name.`)
  return hits
}

// ── record / undo ────────────────────────────────────────────────────────────

// "gave" / "received" pick the loan direction themselves: money back to
// someone you owe is a repayment, otherwise it's a new loan.
async function recordLoan(e, amount, date) {
  if (!e.person?.trim()) throw new Error('person is required')
  const gave = e.kind === 'gave'
  const repayKind = gave ? 'borrowing' : 'lending'
  const delta = gave ? -amount : amount

  let loans = await openLoans(repayKind)
  if (e.currency) loans = loans.filter((l) => cur(l.currency) === cur(e.currency))
  const hits = onePerson(matchName(loans, e.person), e.person)

  if (hits.length) {
    // ponytail: oldest open loan first; an overpayment just settles it (the app clamps remaining at 0).
    const loan = hits.sort((a, b) => String(a.date).localeCompare(String(b.date)))[0]
    const currency = cur(loan.currency)
    const account = await findAccount(e.account, currency)
    const loanRef = db().collection(repayKind).doc(loan.id)
    const rep = await loanRef.collection('repayments').add({
      amount, date, notes: e.note || 'Added via Claude', accountId: account?.id || '', createdAt: now(),
    })
    await recomputeRepaid(loanRef)
    await adjust(account?.id, delta, gave ? 'Loan repayment paid' : 'Loan repayment received',
      gave ? 'borrow_repayment' : 'lending_repayment', loan.id)
    return {
      text: `Repayment ${gave ? 'to' : 'from'} ${loan.name}: ${amount} ${currency}, ${Math.max(0, loan.remaining - amount)} left${account ? ` (${account.bankName})` : ''}`,
      undo: { op: 'repayment', kind: repayKind, loanId: loan.id, repaymentId: rep.id, accountId: account?.id || '', delta },
    }
  }

  const kind = gave ? 'lending' : 'borrowing'
  const f = LOANS[kind]
  const currency = cur(e.currency)
  const account = await findAccount(e.account, currency)
  // Reuse the known name and contact so the app groups it with that person's other loans.
  const people = await knownPeople()
  const known = onePerson(matchName(people, e.person), e.person)[0]
  const alike = known || e.newPerson === true ? [] : soundsLike(people, e.person)
  if (alike.length) {
    throw new Error(`NOT SAVED. Nobody is called "${e.person.trim()}", but it sounds like ${alike.map((p) => p.name).join(' or ')} (names are often misheard). Send only this entry again now: with the known name if it is most likely them, and tell the user which name you used; or with newPerson: true if the user clearly means someone new.`)
  }
  const name = known?.name || e.person.trim()
  const ref = await db().collection(kind).add({
    contactId: known?.contactId || '', [f.person]: name, [f.amount]: amount, [f.date]: date,
    reason: e.note || '', repaymentPlan: 'lump_sum', agreedDueDate: e.dueDate || '',
    notes: 'Added via Claude', accountId: account?.id || '', currency, createdAt: now(),
  })
  await adjust(account?.id, delta, `${gave ? 'Lent to' : 'Borrowed from'} ${name}`, kind, ref.id)
  return {
    text: `New ${kind === 'lending' ? 'lending to' : 'borrowing from'} ${name}: ${amount} ${currency}${account ? ` (${account.bankName})` : ''}`,
    undo: { op: 'loan', kind, id: ref.id, accountId: account?.id || '', delta },
  }
}

async function recordBudget(e, amount, date) {
  if (!e.category?.trim()) throw new Error('category is required')
  const currency = cur(e.currency)
  const month = date.slice(0, 7)
  const docId = budgetDocId(month, currency)
  // ponytail: a named account only links a NEW item; an existing item keeps its own link.
  const account = await findAccount(e.account, currency)
  const ref = db().collection('budgets').doc(docId)
  const snap = await ref.get()
  const r = addToBudget(snap.data()?.items || [], {
    type: e.kind, category: e.category.trim(), amount, accountId: account?.id, newId: crypto.randomUUID(),
  })
  await ref.set({ items: r.items, ...(snap.exists ? {} : { month, createdAt: new Date().toISOString() }) }, { merge: true })
  await adjust(r.item.accountId, (e.kind === 'income' ? 1 : -1) * r.posted, r.item.category, 'budget', r.item.id)
  return {
    text: `${e.kind === 'income' ? 'Income' : 'Expense'} ${amount} ${currency} → ${r.item.category} (${month})${r.created ? ', new category' : ''}: ${r.item.actual} of ${r.item.planned || 0} planned`,
    undo: { op: 'budget', docId, itemId: r.item.id, amount, created: r.created },
  }
}

async function recordOne(e) {
  const amount = Number(e.amount)
  if (!(amount > 0)) throw new Error('amount must be a positive number')
  const date = e.date || todayDubai()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('date must be YYYY-MM-DD')
  if (e.kind === 'gave' || e.kind === 'received') return recordLoan(e, amount, date)
  if (e.kind === 'expense' || e.kind === 'income') return recordBudget(e, amount, date)
  throw new Error(`unknown kind "${e.kind}"`)
}

const undoRef = () => db().collection('config').doc('claude_undo')

async function record({ entries }) {
  if (!Array.isArray(entries) || !entries.length) throw new Error('entries must be a non-empty array')
  const lines = [], ops = []
  for (const e of entries) {
    try {
      const r = await recordOne(e)
      lines.push(`✓ ${r.text}`)
      ops.push(r.undo)
    } catch (err) {
      lines.push(`✗ ${e.kind} ${e.amount ?? ''} ${e.person || e.category || ''}: ${err.message}`)
    }
  }
  await pushUndo(lines, ops)
  return lines.join('\n')
}

async function pushUndo(lines, ops) {
  if (!ops.length) return
  const stack = (await undoRef().get()).data()?.stack || []
  // ponytail: last 20 messages are undoable; older ones are fixed in the app.
  await undoRef().set({ stack: [...stack, { at: new Date().toISOString(), summary: lines.filter((l) => l.startsWith('✓')).map((l) => l.slice(2)).join('; '), ops }].slice(-20) })
}

const groupsOf = async () => (await db().collection('config').doc('budget_groups').get()).data()?.groups || []
const cardsOf = async (currency) => {
  const [cards, txns] = await Promise.all([all('credit_cards'), all('credit_card_transactions')])
  return { cards: cards.filter((c) => cur(c.currency) === currency), txns }
}

async function budget({ currency, month, load_template: loadTemplate, changes = [], paid_groups: paidGroups = [] }) {
  const c = cur(currency)
  const m = month || todayDubai().slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(m)) throw new Error('month must be YYYY-MM')
  const docId = budgetDocId(m, c)
  const ref = db().collection('budgets').doc(docId)
  const [snap, groups, { cards, txns }, tmpl] = await Promise.all([
    ref.get(), groupsOf(), cardsOf(c),
    loadTemplate ? db().collection('config').doc(c === 'AED' ? 'budget_template' : `budget_template__${c}`).get() : null,
  ])
  const items = snap.data()?.items || []
  const r = changeBudget(items, {
    shown: applyCardPayments(items, groups, cards, txns, m), groups, template: tmpl?.data()?.items || [],
    loadTemplate, changes, paidGroups, newId: () => crypto.randomUUID(),
  })
  if (r.touched.length) {
    await ref.set({ items: r.items, ...(snap.exists ? {} : { month: m, createdAt: new Date().toISOString() }) }, { merge: true })
    for (const p of r.posts) await adjust(p.accountId, p.delta, p.category, 'budget', p.id)
  }
  const lines = r.lines.map((l) => (l.startsWith('✓') ? `${l} (${c} ${m})` : l))
  await pushUndo(lines, r.touched.length ? [{ op: 'budgetEdit', docId, touched: r.touched }] : [])
  return lines.join('\n')
}

// ── balance, transfer, property payments, loan edits, EMIs ───────────────────

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
const money = (n) => Math.round((Number(n) || 0) * 100) / 100

// By id, name, initials ("DIB") or last digits; any currency unless given.
async function anyAccount(name, currency) {
  const n = norm(name)
  if (!n) throw new Error('account is required')
  const list = (await all('bank_accounts')).filter((a) => !currency || cur(a.currency) === cur(currency))
  const initials = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean).map((w) => w[0]).join('')
  let hits = list.filter((a) => a.id === name || norm(a.bankName) === n)
  if (!hits.length) {
    hits = list.filter((a) => norm(a.bankName).includes(n) || initials(a.bankName) === n
      || (n.length >= 3 && String(a.accountNumber || '').endsWith(n)))
  }
  if (hits.length === 1) return hits[0]
  throw new Error(hits.length
    ? `"${name}" matches several accounts: ${hits.map((a) => a.bankName).join(', ')}`
    : `No bank account matches "${name}". Accounts: ${list.map((a) => a.bankName).join(', ')}`)
}

// Same effect as editing the balance in the app (Bank Balances), history included.
async function writeBalance(account, balance) {
  await db().collection('bank_accounts').doc(account.id).update({ balance })
  await db().collection('bank_balance_history').add({
    accountId: account.id, accountName: account.bankName, oldBalance: Number(account.balance) || 0,
    newBalance: balance, date: new Date().toISOString(), updatedAt: now(),
  })
}

async function setBalance({ account, balance, currency }) {
  const value = Number(balance)
  if (balance === '' || balance == null || !Number.isFinite(value)) throw new Error('balance must be a number')
  const a = await anyAccount(account, currency)
  const old = Number(a.balance) || 0
  if (old === value) return `${a.bankName} is already ${value} ${cur(a.currency)}.`
  await writeBalance(a, value)
  const line = `✓ ${a.bankName} balance: ${money(old)} → ${money(value)} ${cur(a.currency)}`
  await pushUndo([line], [{ op: 'balance', accountId: a.id, old, new: value }])
  return line
}

async function transfer({ from, to, amount, date, note }) {
  const value = Number(amount)
  if (!(value > 0)) throw new Error('amount must be a positive number')
  const day = date || todayDubai()
  if (!isDate(day)) throw new Error('date must be YYYY-MM-DD')
  const src = await anyAccount(from)
  const dst = await anyAccount(to)
  if (src.id === dst.id) throw new Error('from and to are the same account')
  if (cur(src.currency) !== cur(dst.currency)) throw new Error('both accounts must be in the same currency')
  const ref = await db().collection('transfers').add({
    fromAccountId: src.id, toAccountId: dst.id, fromName: src.bankName, toName: dst.bankName,
    amount: value, note: note || '', date: day, createdAt: now(),
  })
  await adjust(src.id, -value, `Transfer to ${dst.bankName}`, 'transfer', ref.id)
  await adjust(dst.id, value, `Transfer from ${src.bankName}`, 'transfer', ref.id)
  const line = `✓ Transfer ${value} ${cur(src.currency)}: ${src.bankName} → ${dst.bankName}`
  await pushUndo([line], [{ op: 'transfer', id: ref.id }])
  // adjust() leaves numbered accounts to the bank's SMS, as the app does.
  const waiting = [src, dst].filter((a) => a.accountNumber).map((a) => `${a.bankName} (still ${money(a.balance)})`)
  return waiting.length
    ? `${line}\nBalance NOT changed yet for: ${waiting.join(', ')}. It updates when the bank SMS arrives; if that account gets no SMS here, offer set_balance. Tell the user this.`
    : line
}

const propName = (p) => [p.buildingName, p.roomNumber].filter(Boolean).join(' ') || p.name || 'property'

async function findProperty(name) {
  const lists = await Promise.all(['property_owned', 'property_rented'].map(async (c) =>
    (await all(c)).map((p) => ({ ...p, collection: c, owned: c === 'property_owned', label: propName(p) }))))
  const props = lists.flat()
  const words = norm(name).split(' ').filter(Boolean)
  const hits = words.length ? props.filter((p) => words.every((w) => norm(p.label).includes(w))) : props
  if (hits.length === 1) return hits[0]
  throw new Error(`${hits.length ? 'Several properties match' : `No property matches "${name}"`}: ${(hits.length ? hits : props).map((p) => p.label).join(', ')}`)
}

// Marks a rent cheque cleared or a maintenance fee paid, posting to the
// account the way ChequeModal / the fee form do.
async function propertyPayment({ kind, property, dueDate, quarter, year, account, date }) {
  const fee = kind === 'maintenance'
  if (!fee && kind !== 'cheque') throw new Error('kind must be "cheque" or "maintenance"')
  const day = date || todayDubai()
  if (!isDate(day)) throw new Error('date must be YYYY-MM-DD')
  const p = await findProperty(property)
  if (fee && !p.owned) throw new Error('maintenance fees are only on owned properties')
  const sub = fee ? 'maintenance_fees' : 'cheques'
  const col = db().collection(p.collection).doc(p.id).collection(sub)
  const rows = (await col.get()).docs.map((d) => clean({ id: d.id, ...d.data() }))
  const order = (x) => (fee ? `${x.year}-${x.quarter}` : String(x.dueDate || ''))
  const pending = rows
    .filter((x) => (x.status || 'pending') === 'pending')
    .filter((x) => (fee
      ? (!quarter || x.quarter === quarter) && (!year || Number(x.year) === Number(year))
      : !dueDate || String(x.dueDate || '').slice(0, 10) === dueDate))
    .sort((a, b) => order(a).localeCompare(order(b)))
  const item = pending[0]
  if (!item) throw new Error(`No pending ${fee ? 'maintenance fee' : 'cheque'} like that for ${p.label}`)

  const a = account ? await anyAccount(account, p.currency) : null
  const accountId = a?.id || item.accountId || ''
  const amount = Number(item.amount) || 0
  const sign = !fee && p.owned ? 1 : -1
  const status = fee ? 'paid' : 'cleared'
  const label = fee ? `Maintenance fee ${item.quarter} ${item.year}` : `Rent cheque #${item.chequeNumber || ''}`.trim()
  const sourceType = fee ? 'maintenance_fee' : p.owned ? 'owned_cheque' : 'rented_cheque'
  const before = {
    status: item.status || 'pending', accountId: item.accountId || '', postedAccountId: item.postedAccountId || '',
    postedAmount: Number(item.postedAmount) || 0, ...(fee ? { datePaid: item.datePaid || '' } : {}),
  }
  await col.doc(item.id).update({ status, accountId, postedAccountId: accountId, postedAmount: accountId ? amount : 0, ...(fee ? { datePaid: day } : {}) })
  await adjust(accountId, sign * amount, label, sourceType, item.id)

  const when = fee ? `${item.quarter} ${item.year}` : `due ${String(item.dueDate || '').slice(0, 10)}`
  const line = `✓ ${p.label}: ${fee ? 'maintenance fee' : 'rent cheque'} ${amount} ${cur(p.currency)} (${when}) marked ${status}`
  await pushUndo([line], [{ op: 'property', collection: p.collection, propId: p.id, sub, itemId: item.id, status, before, delta: accountId ? sign * amount : 0, accountId, label, sourceType }])
  const acc = accountId ? (await all('bank_accounts')).find((x) => x.id === accountId) : null
  return [
    line,
    !acc ? 'No account was linked, so no bank balance changed.'
      : acc.accountNumber ? `${acc.bankName}'s balance follows bank SMS, so it was not changed here.` : `Posted to ${acc.bankName}.`,
    item.calendarEventId ? 'Its Google Calendar reminder is not removed from here.' : '',
  ].filter(Boolean).join('\n')
}

async function editLoan({ person, kind, amount, match, all: every, dueDate, description }) {
  if (!person?.trim()) throw new Error('person is required')
  if (dueDate == null && description == null) throw new Error('give a new dueDate or description')
  if (dueDate && !isDate(dueDate)) throw new Error('dueDate must be YYYY-MM-DD')
  const kinds = kind ? [kind] : ['lending', 'borrowing']
  if (kinds.some((k) => !LOANS[k])) throw new Error('kind must be "lending" or "borrowing"')
  let loans = (await Promise.all(kinds.map(async (k) => (await openLoans(k)).map((l) => ({ ...l, kind: k }))))).flat()
  loans = onePerson(matchName(loans, person), person)
  if (amount != null) loans = loans.filter((l) => l.amount === Number(amount) || l.remaining === Number(amount))
  if (match) loans = loans.filter((l) => norm(l.reason).includes(norm(match)))
  if (!loans.length) throw new Error(`No open loan like that for "${person}"`)
  if (loans.length > 1 && every !== true) {
    throw new Error(`NOT CHANGED. ${loans[0].name} has several open loans: ${loans.map((l) => `${l.kind} ${l.remaining} (${l.reason || 'no description'}, due ${l.agreedDueDate || 'none'})`).join('; ')}. Ask which, or send all: true if the user means all of them.`)
  }
  const patch = { ...(dueDate != null ? { agreedDueDate: dueDate } : {}), ...(description != null ? { reason: description } : {}) }
  const ops = [], lines = []
  for (const l of loans) {
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, l[k] || '']))
    await db().collection(l.kind).doc(l.id).update(patch)
    ops.push({ op: 'loanEdit', kind: l.kind, id: l.id, before, after: patch })
    lines.push(`✓ ${l.name} ${l.remaining} ${cur(l.currency)}:${dueDate != null ? ` due ${l.agreedDueDate || 'none'} → ${dueDate || 'none'}` : ''}${description != null ? ` description → ${description}` : ''}`)
  }
  await pushUndo(lines, ops)
  const calendar = dueDate != null && loans.some((l) => l.calendarEventId) ? '\nThe Google Calendar reminder keeps the old date; tell the user.' : ''
  return lines.join('\n') + calendar
}

// The app derives "closed" from endDate (useEMI), so closing means ending it
// yesterday, and a new EMI needs an end date or it shows as closed.
async function emi({ action, name, lender, monthly, startDate, endDate, total, account, currency }) {
  if (!name?.trim()) throw new Error('name is required')
  const today = todayDubai()
  const running = (await all('emi_tracker')).filter((e) => e.endDate && String(e.endDate).slice(0, 10) >= today)
  if (action === 'add') {
    const value = Number(monthly)
    if (!lender?.trim() || !(value > 0) || !isDate(startDate) || !isDate(endDate)) {
      throw new Error('add needs lender, monthly, startDate and endDate (YYYY-MM-DD; startDate\'s day is the monthly due day). Ask the user for what is missing, do not guess.')
    }
    if (endDate < today) throw new Error('endDate is in the past')
    if (running.some((e) => norm(e.purpose) === norm(name))) throw new Error(`A running EMI called "${name}" already exists`)
    const a = account ? await anyAccount(account, currency) : null
    const ref = await db().collection('emi_tracker').add({
      lender: lender.trim(), purpose: name.trim(), startDate, endDate, monthlyAmount: value, totalAmount: Number(total) || 0,
      notes: 'Added via Claude', currency: cur(currency || a?.currency), accountId: a?.id || '', createdAt: now(),
    })
    const line = `✓ New EMI ${name.trim()}: ${value} ${cur(currency || a?.currency)} on day ${+startDate.slice(8)} until ${endDate}${a ? `, paid from ${a.bankName}` : ''}`
    await pushUndo([line], [{ op: 'emiAdd', id: ref.id }])
    return line
  }
  if (action !== 'close') throw new Error('action must be "add" or "close"')
  const words = norm(name).split(' ')
  const hits = running.filter((e) => words.every((w) => norm(`${e.purpose} ${e.lender}`).includes(w)))
  if (hits.length !== 1) {
    throw new Error(`${hits.length ? 'Several running EMIs match' : `No running EMI matches "${name}"`}: ${(hits.length ? hits : running).map((e) => e.purpose).join(', ')}`)
  }
  const end = new Date(Date.parse(`${today}T00:00:00Z`) - 86400e3).toISOString().slice(0, 10)
  await db().collection('emi_tracker').doc(hits[0].id).update({ endDate: end })
  const line = `✓ EMI ${hits[0].purpose} closed (end date ${String(hits[0].endDate).slice(0, 10)} → ${end})`
  await pushUndo([line], [{ op: 'emiClose', id: hits[0].id, before: hits[0].endDate, after: end }])
  return line
}

// Each branch first checks the record still exists: if it was already deleted
// in the app, the app reversed its posting too, so reversing again would
// move the bank balance twice.
async function undoOp(op) {
  if (op.op === 'balance') {
    const a = (await all('bank_accounts')).find((x) => x.id === op.accountId)
    if (!a) return
    if (Number(a.balance) !== op.new) throw new Error(`${a.bankName}'s balance changed since, set it again instead`)
    await writeBalance(a, op.old)
  } else if (op.op === 'transfer') {
    const ref = db().collection('transfers').doc(op.id)
    const t = (await ref.get()).data()
    if (!t) return
    await adjust(t.fromAccountId, t.amount, `Transfer to ${t.toName} reversed`, 'transfer', op.id)
    await adjust(t.toAccountId, -t.amount, `Transfer from ${t.fromName} reversed`, 'transfer', op.id)
    await ref.delete()
  } else if (op.op === 'property') {
    const ref = db().collection(op.collection).doc(op.propId).collection(op.sub).doc(op.itemId)
    const x = (await ref.get()).data()
    if (!x) return
    if (x.status !== op.status) throw new Error('that payment was changed in the app since')
    await ref.update(op.before)
    await adjust(op.accountId, -op.delta, `${op.label} reversed`, op.sourceType, op.itemId)
  } else if (op.op === 'loanEdit') {
    const ref = db().collection(op.kind).doc(op.id)
    const x = (await ref.get()).data()
    if (!x) return
    if (Object.entries(op.after).some(([k, v]) => x[k] !== v)) throw new Error('that loan was changed in the app since')
    await ref.update(op.before)
  } else if (op.op === 'emiAdd') {
    await db().collection('emi_tracker').doc(op.id).delete()
  } else if (op.op === 'emiClose') {
    const ref = db().collection('emi_tracker').doc(op.id)
    const x = (await ref.get()).data()
    if (!x) return
    if (x.endDate !== op.after) throw new Error('that EMI was changed in the app since')
    await ref.update({ endDate: op.before })
  } else if (op.op === 'loan') {
    const ref = db().collection(op.kind).doc(op.id)
    if (!(await ref.get()).exists) return
    if (!(await ref.collection('repayments').limit(1).get()).empty) {
      throw new Error('that loan has repayments now, delete it in the app')
    }
    await adjust(op.accountId, -op.delta, `${op.kind === 'lending' ? 'Lending' : 'Borrowing'} removed`, op.kind, op.id)
    await ref.delete()
  } else if (op.op === 'repayment') {
    const loanRef = db().collection(op.kind).doc(op.loanId)
    const repRef = loanRef.collection('repayments').doc(op.repaymentId)
    if (!(await repRef.get()).exists || !(await loanRef.get()).exists) return
    await repRef.delete()
    await recomputeRepaid(loanRef)
    await adjust(op.accountId, -op.delta, 'Loan repayment reversed',
      op.kind === 'lending' ? 'lending_repayment' : 'borrow_repayment', op.loanId)
  } else if (op.op === 'budgetEdit') {
    const ref = db().collection('budgets').doc(op.docId)
    const r = revertBudget((await ref.get()).data()?.items || [], op.touched)
    await ref.set({ items: r.items }, { merge: true })
    for (const p of r.posts) await adjust(p.accountId, p.delta, `${p.category} (undo)`, 'budget', p.id)
  } else if (op.op === 'budget') {
    const ref = db().collection('budgets').doc(op.docId)
    const r = undoBudget((await ref.get()).data()?.items || [], op)
    if (!r.item) return
    await ref.set({ items: r.items }, { merge: true })
    await adjust(r.item.accountId, (r.item.type === 'income' ? 1 : -1) * r.posted, `${r.item.category} (undo)`, 'budget', r.item.id)
  }
}

async function undo() {
  const stack = (await undoRef().get()).data()?.stack || []
  const last = stack.pop()
  if (!last) return 'Nothing to undo.'
  await undoRef().set({ stack }) // popped first, so a retry can never undo twice
  const errors = []
  for (const op of [...last.ops].reverse()) {
    try { await undoOp(op) } catch (err) { errors.push(err.message) }
  }
  return `Undid: ${last.summary}${errors.length ? `\nCould not undo: ${errors.join('; ')}` : ''}`
}

// ── read tools ───────────────────────────────────────────────────────────────

const day = (v) => String(v || '').slice(0, 10)

// Owned and rented flats with their cheques and (owned only) quarterly
// maintenance fees, which live in subcollections the model can't guess.
async function properties() {
  const sub = async (ref, name) => (await ref.collection(name).get()).docs.map((d) => d.data())
  const cheques = (list) => list
    .map((c) => ({ amount: Number(c.amount) || 0, dueDate: day(c.dueDate), status: c.status || 'pending' }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const [owned, rented] = await Promise.all(['property_owned', 'property_rented'].map(async (name) =>
    Promise.all((await db().collection(name).get()).docs.map(async (d) => {
      const p = d.data()
      const [chq, fees] = await Promise.all([sub(d.ref, 'cheques'), name === 'property_owned' ? sub(d.ref, 'maintenance_fees') : []])
      return {
        name: [p.buildingName, p.roomNumber].filter(Boolean).join(' '), currency: cur(p.currency),
        ...(name === 'property_owned'
          ? { tenant: p.tenantName || '', loanEMI: Number(p.loanEMI) || 0, loanBalance: Number(p.loanBalance) || 0 }
          : { landlord: p.landlordName || '' }),
        annualRent: Number(p.annualRent) || 0, contractEnd: day(p.contractEndDate),
        cheques: cheques(chq),
        ...(name === 'property_owned' ? {
          maintenanceFees: fees
            .map((f) => ({ year: Number(f.year) || 0, quarter: f.quarter || 'Q1', amount: Number(f.amount) || 0, status: f.status || 'pending', datePaid: day(f.datePaid) }))
            .sort((a, b) => a.year - b.year || a.quarter.localeCompare(b.quarter)),
        } : {}),
      }
    }))))
  return { owned, rented }
}

// Snapshot shapes: only what Claude reasons with (no ids, calendar ids or
// timestamps), empty fields dropped. Full records stay readable via query.
const filled = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null))
export const slimCard = (c) => filled({
  name: c.cardName, last4: c.last4, currency: cur(c.currency), limit: c.creditLimit, available: c.availableBalance,
  billAmount: c.dueAmount, billDue: c.dueDate, minDue: c.minDue, dueDay: c.paymentDueDay,
})
// ponytail: EMIs that ended before today are left out; query emi_tracker for them.
export const slimEmis = (emis, accounts, today) => emis
  .filter((e) => !e.endDate || String(e.endDate).slice(0, 10) >= today)
  .map((e) => filled({
    name: e.purpose, lender: e.lender, monthly: e.monthlyAmount, currency: cur(e.currency),
    start: e.startDate, end: e.endDate, autoPay: e.autoPay || null,
    account: accounts.find((a) => a.id === e.accountId)?.bankName,
  }))

async function snapshot() {
  const today = todayDubai()
  const month = today.slice(0, 7)
  const [accounts, cards, emis, people, lending, borrowing, aed, inr, groups, txns, props] = await Promise.all([
    all('bank_accounts'), all('credit_cards'), all('emi_tracker'), knownPeople(),
    openLoans('lending'), openLoans('borrowing'),
    db().collection('budgets').doc(budgetDocId(month, 'AED')).get(),
    db().collection('budgets').doc(budgetDocId(month, 'INR')).get(),
    groupsOf(), all('credit_card_transactions'), properties(),
  ])
  const groupName = new Map(groups.map((g) => [g.id, g.name]))
  const budget = (snap, c) => applyCardPayments(snap.data()?.items || [], groups, cards.filter((k) => cur(k.currency) === c), txns, month)
    .map((i) => ({
      category: i.category, type: i.type, group: groupName.get(i.groupId) || 'Other',
      planned: Number(i.planned) || 0, actual: Number(i.actual) || 0,
      ...(i.autoActual ? { actualFrom: `${i.cardName} payments` } : {}),
    }))
  return {
    today, month,
    accounts: accounts.map((a) => ({ id: a.id, bank: a.bankName, type: a.accountType, currency: cur(a.currency), balance: a.balance, last4: String(a.accountNumber || '').slice(-4) || null })),
    creditCards: cards.map(slimCard),
    emis: slimEmis(emis, accounts, today),
    people: people.map((p) => p.name),
    openLending: lending.map(slimLoan),
    openBorrowing: borrowing.map(slimLoan),
    budgetGroups: groups.map((g) => ({ name: g.name, fixed: !!g.fixed })),
    budget: { AED: budget(aed, 'AED'), INR: budget(inr, 'INR') },
    properties: props,
  }
}

async function query({ path, where = [], orderBy, desc, limit = 50 }) {
  const segs = String(path || '').split('/').filter(Boolean)
  if (!segs.length || HIDDEN.has(segs[0]) || (segs[0] === 'config' && segs[1] === 'push')) throw new Error(`"${path}" is not readable`)
  if (segs.length % 2 === 0) {
    const d = await db().doc(segs.join('/')).get()
    return d.exists ? clean({ id: d.id, ...d.data() }) : null
  }
  let q = db().collection(segs.join('/'))
  for (const [field, op, value] of where) q = q.where(field, op, value)
  if (orderBy) q = q.orderBy(orderBy, desc ? 'desc' : 'asc')
  q = q.limit(Math.min(Number(limit) || 50, 500))
  return (await q.get()).docs
    .filter((d) => !(segs[0] === 'config' && d.id === 'push'))
    .map((d) => clean({ id: d.id, ...d.data() }))
}

// ── MCP protocol ─────────────────────────────────────────────────────────────

const INSTRUCTIONS = `Nest is the user's personal finance app. AED and INR are fully separate worlds.
- The user writes in English, Malayalam or Manglish. Save names and categories in English, matching existing ones from get_snapshot (transliterate Malayalam names, e.g. രാഹുൽ → Rahul). Reply in the user's language, in simple friendly everyday words, like a helpful friend: a brief natural confirmation per entry, no IDs, field names or jargon. Show money as "AED 1,250" or "₹10,000".
- Names are often misheard by voice typing. If a name sounds like someone in people (get_snapshot), use that person's exact spelling (e.g. Rahool → Rahul) and say in your reply which name you used. Set newPerson only when the user clearly means someone new.
- Do not ask to confirm. Ask only when a tool says something is ambiguous or required details are missing. Defaults: currency AED unless rupees/₹/INR is mentioned; date today; no bank account unless the user names one.
- Answer format: when asked what someone owes (or is owed), or for any list of two or more amounts (pending payments, dues, balances, payment history), start with one line saying who or what it is, then a Markdown table in the user's language with amounts right-aligned: what it was for | amount (payment history: date | what for | amount, newest first). Add a bold total row. One shared due date goes below the table as "📅" and the date in bold, with the days left; different due dates get their own column. End with one short line starting with a bold "Status:". A single amount needs no table. openLending/openBorrowing carry what each was for in their "for" field.
- Call get_snapshot once at the start of a conversation to learn people, budget categories, accounts and properties (owned flats: tenant rent cheques and quarterly maintenance fees, paid or pending; rented: rent cheques).
- get_snapshot is a summary: it lists only EMIs that are still running, and no payment history. For an ended EMI, past payments or any other detail, use query (e.g. emi_tracker, lending/<id>/repayments) before saying something isn't there.
- Credit card and bank spending already arrive automatically from SMS; record them only if the user explicitly asks.
- Budget conventions: Net = cash flow (income − expenses), Remaining = planned − actual, Budget Spent = expenses only.
- Budget: record (expense/income) ADDS new spending to a line. To set a planned amount, correct an actual to an exact figure, mark lines "paid as planned", or start a month from the template, use budget. Credit-card bill lines (actualFrom in get_snapshot) fill from card payments by themselves.
- Bank balance → set_balance; moving money between own accounts → transfer; rent cheque cleared or maintenance paid → property_payment; change a loan's date or description → edit_loan; add or close an EMI → emi.
- "undo", "wrong", "cancel that" → call undo.`

const TOOLS = [
  {
    name: 'get_snapshot',
    description: 'Current state in one call: today, bank balances, credit cards, active EMIs, known people, open lending/borrowing, budget groups, and this month\'s budget lines (AED and INR). Call once at the start of a conversation.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'query',
    description: 'Read any Firestore collection or document for details get_snapshot lacks. Collections: budgets (doc ids "YYYY-MM" for AED, "YYYY-MM__INR" for INR; items[] of {category,type,planned,actual}), lending, borrowing (each with a repayments subcollection), bank_accounts, bank_transactions, bank_balance_history, credit_cards, credit_card_transactions, emi_tracker, transfers, contacts, property_owned (subcollections cheques, maintenance_fees {year,quarter,amount,status paid|pending,datePaid}), property_rented (subcollection cheques), config. A path with an even number of segments reads one document.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'e.g. "credit_card_transactions", "budgets/2026-10__INR", "lending/<id>/repayments"' },
        where: { type: 'array', description: 'Filters as [field, op, value], e.g. [["date", ">=", "2026-10-01"]]', items: { type: 'array' } },
        orderBy: { type: 'string' },
        desc: { type: 'boolean' },
        limit: { type: 'number', description: 'Default 50, max 500' },
      },
      required: ['path'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'record',
    description: 'Save one or more entries at once, immediately. kinds: "gave" = money the user handed to a person (repays what the user owes them, otherwise a new lending); "received" = money a person handed to the user (repays what they owe, otherwise a new borrowing); "expense" / "income" = adds to that month\'s budget category (use an existing category name when one fits). Do not ask to confirm; the user can say undo.',
    inputSchema: {
      type: 'object',
      properties: {
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['gave', 'received', 'expense', 'income'] },
              amount: { type: 'number' },
              person: { type: 'string', description: 'For gave/received, in English, spelled as in get_snapshot people when it sounds like one of them' },
              newPerson: { type: 'boolean', description: 'true only when the user clearly means someone new whose name sounds like a known person' },
              category: { type: 'string', description: 'For expense/income, in English' },
              currency: { type: 'string', enum: ['AED', 'INR'], description: 'Omit for the default (AED, or the loan\'s own currency for a repayment)' },
              date: { type: 'string', description: 'YYYY-MM-DD, omit for today' },
              account: { type: 'string', description: 'Bank name or account id, only if the user named one' },
              dueDate: { type: 'string', description: 'YYYY-MM-DD, new loans only' },
              note: { type: 'string', description: 'What it was for, in English (e.g. "November rent"), whenever the user says' },
            },
            required: ['kind', 'amount'],
          },
        },
      },
      required: ['entries'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'budget',
    description: 'SET values in a month\'s budget (record is for ADDING new spending). Any combination in one call: load_template copies the recurring lines missing from the month; changes sets a line\'s planned and/or actual to an exact figure, or paid: true makes actual equal planned (a line that doesn\'t exist is created when planned/actual is given); paid_groups marks every unpaid line in those groups paid as planned ("fixed" = all fixed-bill groups). Setting a card bill line\'s actual overrides its card-payment figure. Do not ask to confirm; the user can say undo.',
    inputSchema: {
      type: 'object',
      properties: {
        currency: { type: 'string', enum: ['AED', 'INR'], description: 'Omit for AED' },
        month: { type: 'string', description: 'YYYY-MM, omit for this month' },
        load_template: { type: 'boolean' },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: { type: 'string', description: 'Existing line name from get_snapshot (or a new one)' },
              planned: { type: 'number' },
              actual: { type: 'number' },
              paid: { type: 'boolean', description: 'true = actual becomes the planned amount' },
              type: { type: 'string', enum: ['expense', 'income'], description: 'Only for a new line' },
            },
            required: ['category'],
          },
        },
        paid_groups: { type: 'array', items: { type: 'string' }, description: 'Group names, or "fixed"' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'set_balance',
    description: 'Set a bank account\'s current balance to an exact figure ("DIB balance is 4000"). It replaces the balance, it does not add to it.',
    inputSchema: { type: 'object', properties: { account: { type: 'string', description: 'Account name as in get_snapshot' }, balance: { type: 'number' }, currency: { type: 'string', enum: ['AED', 'INR'] } }, required: ['account', 'balance'] },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'transfer',
    description: 'Record money the user moved between two of their own accounts (same currency).',
    inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, amount: { type: 'number' }, date: { type: 'string', description: 'YYYY-MM-DD, omit for today' }, note: { type: 'string' } }, required: ['from', 'to', 'amount'] },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'property_payment',
    description: 'Mark a rent cheque cleared (received from a tenant, or paid to a landlord) or a maintenance fee paid. Takes the earliest pending one unless dueDate (cheque) or quarter/year (maintenance) says which.',
    inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['cheque', 'maintenance'] }, property: { type: 'string', description: 'Property name as in get_snapshot' }, dueDate: { type: 'string', description: 'YYYY-MM-DD of the cheque' }, quarter: { type: 'string', enum: ['Q1', 'Q2', 'Q3', 'Q4'] }, year: { type: 'number' }, account: { type: 'string', description: 'Only if the user named one' }, date: { type: 'string', description: 'Paid date, omit for today' } }, required: ['kind', 'property'] },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'edit_loan',
    description: 'Change the due date or description of an open lending/borrowing. If the person has several, say which with amount or match, or all: true only when the user means all.',
    inputSchema: { type: 'object', properties: { person: { type: 'string' }, kind: { type: 'string', enum: ['lending', 'borrowing'] }, amount: { type: 'number', description: 'Identifies which loan' }, match: { type: 'string', description: 'Words from its current description' }, all: { type: 'boolean' }, dueDate: { type: 'string', description: 'New due date YYYY-MM-DD' }, description: { type: 'string', description: 'New description, in English' } }, required: ['person'] },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'emi',
    description: 'Add a new EMI / bank loan instalment, or close a running one. For add, never guess missing details: ask.',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'close'] }, name: { type: 'string', description: 'e.g. "Car Loan"' }, lender: { type: 'string' }, monthly: { type: 'number' }, startDate: { type: 'string', description: 'YYYY-MM-DD; its day is the monthly due day' }, endDate: { type: 'string', description: 'YYYY-MM-DD' }, total: { type: 'number' }, account: { type: 'string', description: 'Account it is paid from' }, currency: { type: 'string', enum: ['AED', 'INR'] } }, required: ['action', 'name'] },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'undo',
    description: 'Reverse the most recent change made through this connector (all its entries). Call again to go further back.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
]

export const HANDLERS = {
  get_snapshot: snapshot, query, record, budget, undo,
  set_balance: setBalance, transfer, property_payment: propertyPayment, edit_loan: editLoan, emi,
}

async function rpc(msg) {
  if (!msg || msg.id === undefined) return null // notification: nothing to answer
  const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result })
  switch (msg.method) {
    case 'initialize':
      // ponytail: echoes the client's protocol version; tools-only servers are the same across versions.
      return ok({
        protocolVersion: msg.params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'nest-finance', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      })
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: TOOLS })
    case 'tools/call': {
      const fn = HANDLERS[msg.params?.name]
      if (!fn) return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown tool: ${msg.params?.name}` } }
      try {
        const out = await fn(msg.params.arguments || {})
        return ok({ content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] })
      } catch (err) {
        return ok({ content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true })
      }
    }
    default:
      return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } }
  }
}

// ── OAuth ────────────────────────────────────────────────────────────────────

// Reads and deletes a one-time doc in one transaction, so two concurrent
// requests can never both redeem it.
const consume = (ref) => db().runTransaction(async (t) => {
  const snap = await t.get(ref)
  if (snap.exists) t.delete(ref)
  return snap.data()
})

// Where the browser goes after Allow. `iss` must equal the metadata `issuer` exactly.
export const redirectBack = ({ redirectUri, state, iss }, code) => {
  const url = new URL(redirectUri)
  url.searchParams.set('code', code)
  if (state) url.searchParams.set('state', state)
  if (iss) url.searchParams.set('iss', iss)
  return url.toString()
}

// Called by approveClaudeConnect once the owner taps Allow on /connect-claude.
export async function approveAuthRequest(reqId) {
  if (!reqId || reqId.includes('/')) throw new HttpsError('invalid-argument', 'Missing request')
  const r = await consume(db().collection('mcp_auth').doc(reqId))
  if (!r || r.expiresAt < Date.now()) {
    throw new HttpsError('failed-precondition', 'This request expired. Click Connect in your AI app again.')
  }
  const code = randomToken()
  await db().collection('mcp_codes').doc(sha256(code)).set({
    redirectUri: r.redirectUri, codeChallenge: r.codeChallenge, expiresAt: Date.now() + 5 * 60e3,
  })
  return { redirect: redirectBack(r, code) }
}

// Firebase Hosting forwards the public host; that's the URL the AI app was given.
const baseUrl = (req) => `https://${req.get('x-forwarded-host') || req.get('host')}`

export async function handleMcpHttp(req, res) {
  const base = baseUrl(req)
  const p = req.path.replace(/\/+$/, '') || '/'
  res.set('Cache-Control', 'no-store')

  if (p.startsWith('/.well-known/oauth-protected-resource')) {
    return res.json({ resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'] })
  }
  if (p.startsWith('/.well-known/oauth-authorization-server') || p.startsWith('/.well-known/openid-configuration')) {
    return res.json({
      issuer: base,
      authorization_endpoint: `${base}/mcp/authorize`,
      token_endpoint: `${base}/mcp/token`,
      registration_endpoint: `${base}/mcp/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
      token_endpoint_auth_methods_supported: ['none'],
    })
  }

  // Dynamic client registration. Nothing to store: who gets a token is decided
  // by the redirect_uri allowlist + the owner's approval, not the client id.
  if (p === '/mcp/register' && req.method === 'POST') {
    return res.status(201).json({
      client_id: randomToken(),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: req.body?.client_name,
      redirect_uris: req.body?.redirect_uris || [],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
    })
  }

  // ponytail: unauthenticated, so spam could pile up mcp_auth docs; add a TTL policy if that ever happens.
  if (p === '/mcp/authorize') {
    const q = req.query
    if (!CALLBACKS.includes(q.redirect_uri)) {
      console.warn('mcp: unknown redirect_uri', String(q.redirect_uri).slice(0, 200))
      return res.status(400).send('Unknown redirect_uri')
    }
    if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !q.code_challenge) {
      return res.status(400).send('Expected response_type=code with an S256 code_challenge')
    }
    const reqRef = await db().collection('mcp_auth').add({
      // Short on purpose: an Allow link someone else started and sent you
      // goes stale before it's useful to them.
      redirectUri: q.redirect_uri, codeChallenge: q.code_challenge, state: q.state || '', iss: base, expiresAt: Date.now() + 3 * 60e3,
    })
    return res.redirect(302, `${base}/connect-claude?req=${reqRef.id}`)
  }

  if (p === '/mcp/token' && req.method === 'POST') {
    const b = req.body || {}
    if (b.grant_type !== 'authorization_code') return res.status(400).json({ error: 'unsupported_grant_type' })
    // Single use, even when the checks below fail.
    const c = await consume(db().collection('mcp_codes').doc(sha256(String(b.code || ''))))
    if (!c || c.expiresAt < Date.now() || c.redirectUri !== b.redirect_uri || !pkceOk(b.code_verifier, c.codeChallenge)) {
      return res.status(400).json({ error: 'invalid_grant' })
    }
    const token = randomToken()
    // ponytail: non-expiring token, stored hashed. Revoke by deleting the mcp_tokens collection in the Firebase console.
    await db().collection('mcp_tokens').doc(sha256(token)).set({ createdAt: now() })
    return res.json({ access_token: token, token_type: 'Bearer' })
  }

  if (p === '/mcp') {
    if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').end()
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '')
    if (!token || !(await db().collection('mcp_tokens').doc(sha256(token)).get()).exists) {
      return res.status(401)
        .set('WWW-Authenticate', `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`)
        .json({ error: 'invalid_token' })
    }
    const msgs = Array.isArray(req.body) ? req.body : [req.body]
    const replies = []
    for (const m of msgs) { // sequential: record/undo must not interleave
      const r = await rpc(m)
      if (r) replies.push(r)
    }
    if (!replies.length) return res.status(202).end()
    return res.json(Array.isArray(req.body) ? replies : replies[0])
  }

  return res.status(404).end()
}

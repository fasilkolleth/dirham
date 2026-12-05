// Upcoming dues for the iPhone Reminders automation. A daily Shortcut GETs
// /dues with the same x-webhook-secret as cardSmsWebhook and gets back
//   { add: [{ title, alert, notes }], done: [ref, ...] }
// It adds each `add` item to the "Nest Dues" list in Reminders, and marks
// complete every reminder whose notes contain a `done` ref.
//
// Every reminder carries "Ref: <key>" in its notes (key = type:id:date).
// config/dues_sent remembers which keys were handed out, so:
//   - each due is added once (EMIs only from EMI_DAYS before the date);
//   - once it stops being open (repaid, cleared, card paid, EMI date passed,
//     due date changed, balance topped up) its ref comes back in `done`,
//     every run for RESEND days (config/dues_sent.closed), in case a run fails;
//   - a lending/borrowing/cheque still open after its date gets one extra
//     "Overdue" reminder (same ref + ":overdue", completed together);
//   - when a bank account can't cover the next 7 days' loan EMIs and rent
//     cheques paid from it, one "low balance" reminder for that account (never
//     first added on the due date itself), completed once the shortfall is gone.
//
// Mirrors src/utils/alertCalculators.js (EMI due day = start date's day,
// cheques skip cleared/bounced, loans open while amount − totalRepaid > 0)
// and the card "due" in src/pages/Trackers/CreditCards (last month's
// purchases, or the manual override for that month).
import admin from 'firebase-admin'

const DAYS = 30      // look-ahead for everything with a fixed date
const CARD_DAYS = 7  // cards only once the statement amount is known
const LOW_DAYS = 7   // low-balance window
const EMI_DAYS = 7   // EMI reminders are first sent this close to the date
const BACK = 60      // how long an unpaid past due stays tracked
const RESEND = 7     // days a settled ref keeps coming back in `done`, so a missed run catches up
const TZ = '+04:00'  // Asia/Dubai, no DST

const db = () => admin.firestore()
const all = async (path) => (await db().collection(path).get()).docs.map((d) => ({ id: d.id, ...d.data() }))

// Any stored date (YYYY-MM-DD string, ISO string, Timestamp, Date) → YYYY-MM-DD in Dubai.
export const dayKey = (v) => {
  if (!v) return null
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = v.toDate ? v.toDate() : new Date(v)
  if (isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
}
const addDays = (key, n) => {
  const d = new Date(`${key}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const monthKey = (key, n = 0) => {
  const d = new Date(`${key.slice(0, 7)}-01T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 7)
}
// Day `day` of the month, clamped (a due day of 31 lands on 30 Nov / 28 Feb).
const onDay = (month, day) => {
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate()
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`
}
// Next date on or after `today` that falls on `day` of a month.
const nextOnDay = (today, day) => {
  const d = onDay(today.slice(0, 7), day)
  return d >= today ? d : onDay(monthKey(today, 1), day)
}

export const money = (amount, currency) => {
  const n = Math.round(Number(amount) || 0)
  return String(currency).toUpperCase() === 'INR'
    ? `₹${n.toLocaleString('en-IN')}`
    : `AED ${n.toLocaleString('en-US')}`
}
const cur = (c) => (String(c || '').toUpperCase() === 'INR' ? 'INR' : 'AED')
const fmtDay = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

// Pure: every due that is open right now — upcoming within the look-ahead,
// plus unpaid past ones (lending, borrowing, cheques) up to BACK days old.
// `debit` = a loan EMI or rent cheque paid from a chosen bank account, for the
// low-balance check. Personal borrowing and card bills deliberately have none.
// `say` = what to tell Claude once it's settled.
export function openDues({ cards = [], cardTxns = [], emis = [], lending = [], borrowing = [], owned = [], rented = [] }, today) {
  const res = []
  const upcoming = (due, days = DAYS) => due && due >= today && due <= addDays(today, days)
  const tracked = (due) => due && due >= addDays(today, -BACK) && due <= addDays(today, DAYS)
  const push = (key, due, what, extra = {}) => res.push({ key: `${key}:${due}`, due, what, ...extra })

  for (const c of cards) {
    // The bank's own bill SMS (dueDate) beats the usual due day.
    const day = Number(c.paymentDueDay)
    const billDay = dayKey(c.dueDate)
    const due = billDay && billDay >= today ? billDay : day >= 1 && day <= 31 ? nextOnDay(today, day) : null
    if (!upcoming(due, CARD_DAYS)) continue
    const txns = cardTxns.filter((t) => t.cardId === c.id)
    const amount = c.dueAmountMonth === due.slice(0, 7) && c.dueAmount != null
      ? Number(c.dueAmount)
      : txns.filter((t) => t.type === 'purchase' && dayKey(t.date)?.startsWith(monthKey(due, -1)))
        .reduce((s, t) => s + (Number(t.amount) || 0), 0)
    // A payment from 25 days before the due date on counts toward this bill.
    const paid = txns.filter((t) => t.type === 'payment' && dayKey(t.date) >= addDays(due, -25))
      .reduce((s, t) => s + (Number(t.amount) || 0), 0)
    if (amount > 0 && paid >= amount) continue
    push(`card:${c.id}`, due, `Pay ${c.cardName} bill${amount > 0 ? ` ${money(amount, c.currency)}` : ''}`)
  }

  // EMIs are auto-debited: open only until their date, never "overdue".
  for (const e of emis) {
    if (e.status === 'closed') continue
    const start = dayKey(e.startDate)
    const due = nextOnDay(today, start ? +start.slice(8) : 1)
    const end = dayKey(e.endDate)
    if (end && due > end) continue
    if (upcoming(due)) push(`emi:${e.id}`, due, `Pay ${e.purpose || 'EMI'} EMI ${money(e.monthlyAmount, e.currency)} (${e.lender || 'loan'})`,
      { addFrom: addDays(due, -EMI_DAYS), debit: { accountId: e.accountId, amount: Number(e.monthlyAmount) || 0, currency: cur(e.currency), label: e.purpose || 'EMI' } })
  }

  // Remaining is derived, as in useLending/useBorrowing — not stored.
  const left = (total, x) => Math.max(0, (Number(total) || 0) - (Number(x.totalRepaid) || 0))
  for (const l of lending) {
    const due = dayKey(l.agreedDueDate), rest = left(l.amountLent, l), who = l.borrowerName || 'someone'
    if (rest > 0 && tracked(due)) push(`lending:${l.id}`, due, `Collect ${money(rest, l.currency)} from ${who}`,
      { overdue: true, say: `${who} repaid ${money(rest, l.currency)}` })
  }
  for (const b of borrowing) {
    const due = dayKey(b.agreedDueDate), rest = left(b.amountBorrowed, b), who = b.lenderName || 'someone'
    if (rest > 0 && tracked(due)) push(`borrowing:${b.id}`, due, `Repay ${money(rest, b.currency)} to ${who}`,
      { overdue: true, say: `I repaid ${money(rest, b.currency)} to ${who}` })
  }

  const cheques = (props, mine) => {
    for (const p of props) {
      for (const q of p.cheques || []) {
        if (q.status === 'cleared' || q.status === 'bounced') continue
        const due = dayKey(q.dueDate)
        if (!tracked(due)) continue
        const what = `cheque${q.chequeNumber ? ` #${q.chequeNumber}` : ''} ${money(q.amount, p.currency)} (${p.buildingName || p.name || 'property'})`
        push(`cheque:${p.id}:${q.id}`, due, mine ? `Deposit rent ${what}` : `Keep funds for ${what}`,
          mine ? { overdue: true } : { overdue: true, debit: { accountId: q.accountId, amount: Number(q.amount) || 0, currency: cur(p.currency), label: `Rent cheque (${p.buildingName || p.name || 'property'})` } })
      }
    }
  }
  cheques(owned, true)
  cheques(rented, false)

  return res.sort((a, b) => a.due.localeCompare(b.due))
}

// Pure: per bank account, the next LOW_DAYS days' EMIs and rent cheques paid
// from it vs its balance. One open item per short account, keyed by the first
// due the money runs out on.
export function lowBalance(dues, accounts, today) {
  const res = []
  for (const a of accounts) {
    const outs = dues.filter((d) => d.debit?.accountId === a.id && d.debit.amount > 0 && d.debit.currency === cur(a.currency)
      && d.due >= today && d.due <= addDays(today, LOW_DAYS))
    const balance = Number(a.balance) || 0
    let run = 0, first = null
    for (const d of outs) { run += d.debit.amount; if (!first && run > balance) first = d }
    if (!first) continue
    const list = outs.map((d) => `${d.debit.label} ${money(d.debit.amount, a.currency)} (${fmtDay(d.due)})`).join(' + ')
    res.push({
      key: `low:${a.id}:${first.due}`, due: first.due,
      what: `⚠️ ${a.bankName || 'Bank account'}: ${list}. Balance ${money(balance, a.currency)}. Top up ${money(run - balance, a.currency)}`,
      soon: true,
    })
  }
  return res
}

// 9 AM the day before; if that has passed, 9 AM on the day; else in 2 minutes.
export const alertAt = (due, nowMs = Date.now()) => {
  for (const day of [addDays(due, -1), due]) {
    const t = `${day}T09:00:00${TZ}`
    if (Date.parse(t) > nowMs) return t
  }
  return soon(nowMs)
}
const soon = (nowMs) => new Date(nowMs + 2 * 60e3).toISOString().replace(/\.\d+Z$/, 'Z')

const notes = (d, ref) => [
  d.say && `Done? Tell Claude: "${d.say}"\nhttps://claude.ai/new?q=${encodeURIComponent(d.say)}`,
  `Ref: ${ref}`,
].filter(Boolean).join('\n\n')

// Pure: given the open items, what was already handed out and what closed
// recently, what to add, what to mark done, and the new sent ({ key: due })
// and closed ({ key: day it closed }) maps.
export function plan(open, sent, today, nowMs = Date.now(), closed = {}) {
  const add = []
  const next = {}
  const openKeys = new Set(open.map((d) => d.key))
  for (const d of open) {
    // On the due date the bank may already have taken it (and the balance been
    // updated), which would count it twice: don't start a warning that day.
    if (d.soon && d.due === today && !sent[d.key]) continue
    // Too early to send. Still open, so one sent earlier isn't ticked off.
    if (d.addFrom > today && !sent[d.key]) continue
    const past = d.due < today
    if (!past && !sent[d.key]) {
      add.push({ title: `${d.what} · ${fmtDay(d.due)}`, alert: d.soon ? soon(nowMs) : alertAt(d.due, nowMs), notes: notes(d, d.key) })
    }
    if (past && d.overdue && !sent[`${d.key}:overdue`]) {
      add.push({ title: `⏰ Overdue: ${d.what} (was due ${fmtDay(d.due)})`, alert: soon(nowMs), notes: notes(d, `${d.key}:overdue`) })
      next[`${d.key}:overdue`] = d.due
    }
    next[d.key] = d.due
    if (sent[`${d.key}:overdue`]) next[`${d.key}:overdue`] = d.due
  }
  // Handed out before, not open now → done (unless it just aged out), and
  // again on later runs until RESEND days pass. Reopened ones stop.
  const keep = Object.fromEntries(Object.entries(closed)
    .filter(([k, day]) => !openKeys.has(k) && day > addDays(today, -RESEND)))
  for (const [k, due] of Object.entries(sent)) {
    if (!k.endsWith(':overdue') && !openKeys.has(k) && due >= addDays(today, -BACK)) keep[k] ??= today
  }
  return { add, done: Object.keys(keep), sent: next, closed: keep }
}

const withCheques = async (path) => Promise.all((await all(path)).map(async (p) => ({ ...p, cheques: await all(`${path}/${p.id}/cheques`) })))

export async function handleDuesHttp(req, res) {
  if (req.method !== 'GET') return res.status(405).send('Method not allowed')
  const secret = process.env.CARD_SMS_WEBHOOK_SECRET
  if (!secret || req.get('x-webhook-secret') !== secret) return res.status(401).send('Unauthorized')

  const today = dayKey(new Date())
  const [cards, cardTxns, emis, lending, borrowing, owned, rented, accounts] = await Promise.all([
    all('credit_cards'), all('credit_card_transactions'), all('emi_tracker'), all('lending'), all('borrowing'),
    withCheques('property_owned'), withCheques('property_rented'), all('bank_accounts'),
  ])
  const dues = openDues({ cards, cardTxns, emis, lending, borrowing, owned, rented }, today)
  const open = [...dues, ...lowBalance(dues, accounts, today)]

  const sentRef = db().collection('config').doc('dues_sent')
  const out = await db().runTransaction(async (t) => {
    const prev = req.query.all ? {} : (await t.get(sentRef)).data() || {}
    const p = plan(open, prev.keys || {}, today, Date.now(), prev.closed || {})
    t.set(sentRef, { keys: p.sent, closed: p.closed, lastRun: admin.firestore.FieldValue.serverTimestamp() })
    return p
  })

  res.set('Cache-Control', 'no-store')
  res.json({ add: out.add, done: out.done })
}

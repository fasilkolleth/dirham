// Parses bank ACCOUNT (not credit card) SMS into a transaction.
// Every sample from ENBD + DIB shares one grammar:
//   AED <amount> ... <verb> from|to ... account|A/C <mask>
// so one regex covers all of them — add verbs here, not new branches.

const toNumber = (s) => Number(String(s).replace(/,/g, ''))
const todayISO = () => new Date().toISOString().slice(0, 10)

const DEBIT_VERBS = ['deducted', 'drawn', 'debited', 'withdrawn', 'cleared']
const CREDIT_VERBS = ['credited', 'transferred', 'deposited', 'received']

const MAIN_RE = new RegExp(
  String.raw`AED\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has\s+been\s+)?` +
  String.raw`(${[...DEBIT_VERBS, ...CREDIT_VERBS].join('|')})\s+(?:from|to|into)\s+` +
  String.raw`(?:your\s+)?(?:A\/C\s*(?:No\.?)?|account)\s*([\dXx*\-]{4,})`,
  'i'
)

// Balance phrasings seen: "The available balance is AED 17,602.69." /
// "The available balance of your account is AED 4,600.54." /
// "Available Balance AED 533.92" / DIB's "Available balance is  21,532.89" (no AED).
const BALANCE_RE = /Avail(?:able)?\s+Balance(?:\s+of\s+your\s+account)?\s*(?:is)?\s*(?:AED)?\s*([\d,]+\.\d{2})/i

const CHEQUE_RE = /cheque\s+number\s+(\d+)/i
const DATE_RE = /\bon\s+(\d{2})-([A-Za-z]{3}|\d{2})-(\d{4})/
const DESC_RE = /^\s*(?:for\s+(?:issuance\s+of\s+)?|as\s+|towards\s+|through\s+(?:the\s+)?)([A-Za-z][^.\n]*?)\s*(?:\.|$)/i

const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }

function parseDate(text) {
  const m = DATE_RE.exec(text)
  if (!m) return todayISO()
  const [, dd, mon, yyyy] = m
  const mm = MONTHS[mon.toLowerCase()] || mon
  return `${yyyy}-${mm}-${dd}`
}

function parseBankSms(text) {
  if (!text) return null

  const m = MAIN_RE.exec(text)
  if (!m) return null

  const [, amount, verb, mask] = m
  const direction = DEBIT_VERBS.includes(verb.toLowerCase()) ? 'debit' : 'credit'
  const balance = BALANCE_RE.exec(text)
  const cheque = CHEQUE_RE.exec(text)

  // The reason follows the mask ("for issuance of Telegraphic Transfer",
  // "as FAMILY SUPPORT", "towards instant transfer", "through the deposit machine").
  const tail = text.slice(m.index + m[0].length)
  const desc = DESC_RE.exec(tail)

  let description = desc ? desc[1].trim() : ''
  if (!description && cheque) description = `Cheque #${cheque[1]}`
  if (!description && /salary/i.test(text)) description = 'Salary'

  return {
    direction,
    amount: toNumber(amount),
    mask: mask.toUpperCase().replace(/[^0-9X*]/g, ''),
    description,
    chequeNumber: cheque ? cheque[1] : null,
    date: parseDate(text),
    // null when the SMS carries no balance — caller treats it as a delta instead.
    balanceAfter: balance ? toNumber(balance[1]) : null,
  }
}

// Does an SMS mask refer to this stored account number?
//   long mask  → positional compare, X/* are wildcards (DIB varies its masking
//                between messages for the same account, so equality won't do)
//   short mask → last-N digits ("deducted from your account 9501")
function maskMatches(mask, accountNumber) {
  if (!mask || !accountNumber) return false
  const acc = String(accountNumber).replace(/[^0-9]/g, '')
  const m = String(mask).toUpperCase().replace(/[^0-9X*]/g, '')
  if (!acc || !m) return false

  if (m.length <= 6 && !/[X*]/.test(m)) return acc.endsWith(m)
  if (m.length !== acc.length) return false
  return [...m].every((ch, i) => ch === 'X' || ch === '*' || ch === acc[i])
}

const MATCH_DAYS_BACK = 14   // cheques clear late; matching only labels a row, never moves money
const MATCH_DAYS_AHEAD = 2

const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000)

// Find the unconfirmed posting this SMS is the proof of: same account, same
// direction, same exact amount, close in date. Closest date wins; oldest breaks
// a tie (FIFO).
// ponytail: exact-amount only. Fuzzy matching (bank fees changing the figure)
// can wait until the Review list actually fills up.
function findPendingMatch(rows, parsed) {
  const sign = parsed.direction === 'credit' ? 1 : -1
  const candidates = rows.filter((r) => {
    if (r.confirmedAt || !r.delta) return false
    if (Math.sign(r.delta) !== sign) return false
    if (Math.abs(Math.abs(r.delta) - parsed.amount) > 0.005) return false
    const d = dayDiff(parsed.date, r.date)
    return d >= -MATCH_DAYS_AHEAD && d <= MATCH_DAYS_BACK
  })
  if (!candidates.length) return null

  candidates.sort((a, b) =>
    Math.abs(dayDiff(parsed.date, a.date)) - Math.abs(dayDiff(parsed.date, b.date)) ||
    Date.parse(a.date) - Date.parse(b.date)
  )
  return { row: candidates[0], confidence: candidates.length === 1 ? 'high' : 'low' }
}

module.exports = { parseBankSms, maskMatches, findPendingMatch }

// Runnable self-check: `node bankSmsParser.js`  (real ENBD + DIB samples)
if (require.main === module) {
  const assert = require('assert')
  const today = todayISO()
  const p = parseBankSms

  // ── DIB ──────────────────────────────────────────────────────────────────
  assert.deepStrictEqual(
    p('Salary amount of AED  13,971.22 credited to your A/C no. 023-520-2816***-01 on 21-AUG-2026. Available balance is  21,532.89'),
    { direction: 'credit', amount: 13971.22, mask: '0235202816***01', description: 'Salary',
      chequeNumber: null, date: '2026-08-21', balanceAfter: 21532.89 }
  )
  assert.deepStrictEqual(
    p('AED 13,970.00 has been drawn from A/C No. 023-520-281XXXX-01 as FAMILY SUPPORT. Available balance is  7,562.39'),
    { direction: 'debit', amount: 13970, mask: '023520281XXXX01', description: 'FAMILY SUPPORT',
      chequeNumber: null, date: today, balanceAfter: 7562.39 }
  )
  // Installment *warning* is not a transaction — must never post.
  assert.strictEqual(p('Your AUTO FINANCE installment for AED 790 is due on 22/08/2026. Please ensure sufficient funds are available in your A/c to avoid Late Payment Donation'), null)

  // ── ENBD Savings (…501) ──────────────────────────────────────────────────
  assert.deepStrictEqual(
    p('AED 2,042.21 has been deducted from your account  021XXX29XXX01 for issuance of Telegraphic Transfer. The available balance is AED 3,747.48.'),
    { direction: 'debit', amount: 2042.21, mask: '021XXX29XXX01', description: 'Telegraphic Transfer',
      chequeNumber: null, date: today, balanceAfter: 3747.48 }
  )
  // No available balance in this one → balanceAfter null, caller falls back to a delta.
  assert.deepStrictEqual(
    p('Dear Customer, AED 5,000.00 has been deducted from your account 9501 for Fund Transfer through Online Banking.'),
    { direction: 'debit', amount: 5000, mask: '9501', description: 'Fund Transfer through Online Banking',
      chequeNumber: null, date: today, balanceAfter: null }
  )
  assert.deepStrictEqual(
    p('AED 499.87 has been deducted from your account 021XXX29XXX01 for issuance of DirectRemit. The available balance is AED 17,602.69.'),
    { direction: 'debit', amount: 499.87, mask: '021XXX29XXX01', description: 'DirectRemit',
      chequeNumber: null, date: today, balanceAfter: 17602.69 }
  )
  assert.deepStrictEqual(
    p('AED 14,250.00 has been transferred to your account 021XXX29XXX01. The available balance is AED 17,602.56.'),
    { direction: 'credit', amount: 14250, mask: '021XXX29XXX01', description: '',
      chequeNumber: null, date: today, balanceAfter: 17602.56 }
  )

  // ── ENBD Current (…502) ──────────────────────────────────────────────────
  assert.deepStrictEqual(
    p('Dear Customer, the cheque number 000021 for AED 2000.00 has been cleared from account 101-XXX29XXX-02 on 26-08-2026 12:21:53 PM.Available Balance AED 533.92'),
    { direction: 'debit', amount: 2000, mask: '101XXX29XXX02', description: 'Cheque #000021',
      chequeNumber: '000021', date: '2026-08-26', balanceAfter: 533.92 }
  )
  assert.deepStrictEqual(
    p('AED 2,500.00 has been deducted from your account  101XXX29XXX02 for issuance of Telegraphic Transfer. The available balance is AED 3,351.00.'),
    { direction: 'debit', amount: 2500, mask: '101XXX29XXX02', description: 'Telegraphic Transfer',
      chequeNumber: null, date: today, balanceAfter: 3351 }
  )
  assert.deepStrictEqual(
    p('AED 2,500.00 has been deposited to your account 021XXX29XXX01 through the deposit machine. The available balance of your account is AED 4,600.54.'),
    { direction: 'credit', amount: 2500, mask: '021XXX29XXX01', description: 'deposit machine',
      chequeNumber: null, date: today, balanceAfter: 4600.54 }
  )
  assert.deepStrictEqual(
    p('Dear Customer, AED 7,500.00 has been credited to your account 101XXX29XXX02 towards instant transfer. The available balance is AED 7,934.02.'),
    { direction: 'credit', amount: 7500, mask: '101XXX29XXX02', description: 'instant transfer',
      chequeNumber: null, date: today, balanceAfter: 7934.02 }
  )

  // ── Mask matching ────────────────────────────────────────────────────────
  // DIB masks the SAME account two different ways — both must resolve.
  assert.ok(maskMatches('0235202816***01', '023520281612301'))
  assert.ok(maskMatches('023520281XXXX01', '023520281612301'))
  assert.ok(!maskMatches('0235202816***01', '023520281712301')) // revealed digit differs
  // ENBD 13-char masks distinguish savings from current.
  assert.ok(maskMatches('101XXX29XXX02', '1012342912502'))
  assert.ok(!maskMatches('101XXX29XXX02', '1012342912501'))
  // Short last-4 mask.
  assert.ok(maskMatches('9501', '1012342919501'))
  assert.ok(!maskMatches('9501', '1012342919502'))
  assert.ok(!maskMatches('101XXX29XXX02', '')) // no account number stored yet

  console.log('bankSmsParser: all checks passed')
}

// Matcher self-check: `node bankSmsParser.js` runs these too.
if (require.main === module) {
  const assert = require('assert')
  const rent = { id: 'a', delta: -5000, date: '2026-09-01', confirmedAt: null }
  const salary = { id: 'b', delta: 13971.22, date: '2026-08-20', confirmedAt: null }
  const done = { id: 'c', delta: -2000, date: '2026-08-26', confirmedAt: 'x' }
  const manualEdit = { id: 'd', date: '2026-08-26', oldBalance: 10, newBalance: 20 } // no delta

  const sms = (o) => ({ direction: 'debit', amount: 5000, date: '2026-09-10', ...o })

  // Cheque cleared 9 days after we marked it — inside the generous window.
  assert.strictEqual(findPendingMatch([rent], sms())?.row.id, 'a')
  assert.strictEqual(findPendingMatch([rent], sms())?.confidence, 'high')
  // Wrong direction never matches (a 5,000 credit is not the rent going out).
  assert.strictEqual(findPendingMatch([rent], sms({ direction: 'credit' })), null)
  // Already confirmed, and manual balance edits, are not candidates.
  assert.strictEqual(findPendingMatch([done, manualEdit], sms({ amount: 2000 })), null)
  // Too old — 40 days past the posting.
  assert.strictEqual(findPendingMatch([rent], sms({ date: '2026-10-11' })), null)
  // Amounts must be exact.
  assert.strictEqual(findPendingMatch([rent], sms({ amount: 5015 })), null)
  assert.strictEqual(findPendingMatch([salary], { direction: 'credit', amount: 13971.22, date: '2026-08-21' })?.row.id, 'b')

  // Two identical 5,000 cheques: closest date wins, flagged low so it can be relinked.
  const near = { id: 'e', delta: -5000, date: '2026-09-09', confirmedAt: null }
  const got = findPendingMatch([rent, near], sms())
  assert.strictEqual(got.row.id, 'e')
  assert.strictEqual(got.confidence, 'low')

  console.log('findPendingMatch: all checks passed')
}

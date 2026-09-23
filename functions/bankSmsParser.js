// Parses bank ACCOUNT (not credit card) SMS into a transaction.
// Every sample from ENBD + DIB shares one grammar:
//   AED <amount> ... <verb> from|to ... account|A/C <mask>
// so one regex covers all of them — add verbs here, not new branches.
// Pure, dependency-free JS on purpose — this file is imported by BOTH the
// Cloud Function (functions/index.js) and the web app (via the @sms alias
// in vite.config.js), so it can never touch a Node-only or browser-only API.
// Runnable self-check lives in bankSmsParser.selfcheck.js, not here.

const toNumber = (s) => Number(String(s).replace(/,/g, ''))
const todayISO = () => new Date().toISOString().slice(0, 10)

const DEBIT_VERBS = ['deducted', 'drawn', 'debited', 'withdrawn', 'cleared']
const CREDIT_VERBS = ['credited', 'transferred', 'deposited', 'received']

const MAIN_RE = new RegExp(
  String.raw`AED\s*([\d,]+(?:\.\d{1,2})?)\s+(?:has\s+been\s+)?` +
  String.raw`(${[...DEBIT_VERBS, ...CREDIT_VERBS].join('|')})\s+(?:from|to|into)\s+` +
  // "No." can follow either "A/C" or the plain word "account" ("account no. X"
  // is a real ENBD phrasing, not just "A/C No. X" — both must work).
  String.raw`(?:your\s+)?(?:A\/C|account)\s*(?:No\.?)?\s*([\dXx*\-]{4,})`,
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

export function parseBankSms(text) {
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
export function maskMatches(mask, accountNumber) {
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
export function findPendingMatch(rows, parsed) {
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

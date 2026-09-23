// Tiny query-operator parser for the global search palette. Recognizes an
// amount comparison, a direction word, and a month/year — strips each from
// the string as it's found, so what's left over is the plain-text part.
// Deliberately simple, single-pass regex matching: this is a personal
// command palette, not a query language, so one comparison / one date range
// per search is enough.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH_RE = MONTHS.join('|')

function monthRange(year, monthIdx) {
  const pad = (n) => String(n).padStart(2, '0')
  const from = `${year}-${pad(monthIdx + 1)}-01`
  const nextY = monthIdx === 11 ? year + 1 : year
  const nextM = monthIdx === 11 ? 0 : monthIdx + 1
  const to = `${nextY}-${pad(nextM + 1)}-01`
  return { dateFrom: from, dateTo: to }
}

export function parseSearchQuery(raw) {
  let text = raw || ''
  const chips = []
  let min = null, max = null, direction = null, dateFrom = null, dateTo = null

  const amountMatch = text.match(/(>=|<=|>|<)\s*([\d,]+(?:\.\d+)?)/)
  if (amountMatch) {
    const n = parseFloat(amountMatch[2].replace(/,/g, ''))
    if (amountMatch[1] === '>') min = n + 0.01
    else if (amountMatch[1] === '>=') min = n
    else if (amountMatch[1] === '<') max = Math.max(0, n - 0.01)
    else if (amountMatch[1] === '<=') max = n
    chips.push({ raw: amountMatch[0], label: amountMatch[0].replace(/\s+/g, '') })
    text = text.replace(amountMatch[0], ' ')
  }

  // ponytail: "in"/"out" as bare words will false-positive on ordinary text
  // ("built in", "check-in"). Acceptable in a filter-oriented palette;
  // revisit with a leading-operator syntax (e.g. "dir:in") if it annoys.
  const dirMatch = text.match(/\b(in|credit|income|out|debit|expense)\b/i)
  if (dirMatch) {
    direction = /^(in|credit|income)$/i.test(dirMatch[1]) ? 'in' : 'out'
    chips.push({ raw: dirMatch[0], label: direction === 'in' ? 'Money in' : 'Money out' })
    text = text.replace(dirMatch[0], ' ')
  }

  const isoMatch = text.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/)
  const monthYearMatch = !isoMatch && text.match(new RegExp(`\\b(${MONTH_RE})[a-z]*\\s+(20\\d{2})\\b`, 'i'))
  const monthOnlyMatch = !isoMatch && !monthYearMatch && text.match(new RegExp(`\\b(${MONTH_RE})[a-z]*\\b`, 'i'))
  const yearOnlyMatch = !isoMatch && !monthYearMatch && !monthOnlyMatch && text.match(/\b(20\d{2})\b/)

  if (isoMatch) {
    const r = monthRange(Number(isoMatch[1]), Number(isoMatch[2]) - 1)
    dateFrom = r.dateFrom; dateTo = r.dateTo
    chips.push({ raw: isoMatch[0], label: isoMatch[0] })
    text = text.replace(isoMatch[0], ' ')
  } else if (monthYearMatch) {
    const idx = MONTHS.indexOf(monthYearMatch[1].slice(0, 3).toLowerCase())
    const r = monthRange(Number(monthYearMatch[2]), idx)
    dateFrom = r.dateFrom; dateTo = r.dateTo
    chips.push({ raw: monthYearMatch[0], label: monthYearMatch[0] })
    text = text.replace(monthYearMatch[0], ' ')
  } else if (monthOnlyMatch) {
    const idx = MONTHS.indexOf(monthOnlyMatch[1].slice(0, 3).toLowerCase())
    const r = monthRange(new Date().getFullYear(), idx)
    dateFrom = r.dateFrom; dateTo = r.dateTo
    chips.push({ raw: monthOnlyMatch[0], label: monthOnlyMatch[0] })
    text = text.replace(monthOnlyMatch[0], ' ')
  } else if (yearOnlyMatch) {
    dateFrom = `${yearOnlyMatch[1]}-01-01`
    dateTo = `${Number(yearOnlyMatch[1]) + 1}-01-01`
    chips.push({ raw: yearOnlyMatch[0], label: yearOnlyMatch[0] })
    text = text.replace(yearOnlyMatch[0], ' ')
  }

  text = text.replace(/\s+/g, ' ').trim()
  return { text, min, max, direction, dateFrom, dateTo, chips }
}

export function hasActiveFilters(f) {
  return f.min != null || f.max != null || !!f.direction || !!f.dateFrom
}

// entry.amount is stored non-negative for every txn-kind entry; entry.sign
// carries the direction. entry.date is an ISO 'yyyy-mm-dd' string or null.
export function matchesFilters(entry, f) {
  const amt = Math.abs(Number(entry.amount) || 0)
  if (f.min != null && amt < f.min) return false
  if (f.max != null && amt > f.max) return false
  if (f.direction === 'in' && !(entry.sign > 0)) return false
  if (f.direction === 'out' && !(entry.sign < 0)) return false
  if ((f.dateFrom || f.dateTo) && !entry.date) return false
  if (f.dateFrom && entry.date < f.dateFrom) return false
  if (f.dateTo && entry.date >= f.dateTo) return false
  return true
}

// ── Self-check ────────────────────────────────────────────────────────────
// Run directly: `node src/utils/searchQuery.js`
function demo() {
  const assert = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg) }

  let f = parseSearchQuery('carrefour')
  assert(f.text === 'carrefour' && !hasActiveFilters(f), 'plain text passes through untouched')

  f = parseSearchQuery('rent >1000')
  assert(f.text === 'rent' && f.min === 1000.01 && f.max === null, '">1000" sets min')
  assert(matchesFilters({ amount: 1500, sign: -1 }, f), '1500 > 1000 passes')
  assert(!matchesFilters({ amount: 900, sign: -1 }, f), '900 > 1000 fails')

  f = parseSearchQuery('<=500 fuel')
  assert(f.text === 'fuel' && f.max === 500, '"<=500" sets max')

  f = parseSearchQuery('salary in')
  assert(f.direction === 'in' && f.text === 'salary', '"in" parsed as direction')
  assert(matchesFilters({ amount: 10, sign: 1 }, f), 'sign>0 passes "in"')
  assert(!matchesFilters({ amount: 10, sign: -1 }, f), 'sign<0 fails "in"')

  f = parseSearchQuery('netflix out')
  assert(f.direction === 'out', '"out" parsed as direction')

  f = parseSearchQuery('groceries sep 2026')
  assert(f.text === 'groceries' && f.dateFrom === '2026-09-01' && f.dateTo === '2026-10-01', 'month + year range')
  assert(matchesFilters({ date: '2026-09-15' }, f), 'mid-september matches')
  assert(!matchesFilters({ date: '2026-10-01' }, f), 'october excluded (half-open range)')

  f = parseSearchQuery('2026-05')
  assert(f.dateFrom === '2026-05-01' && f.dateTo === '2026-06-01', 'iso yyyy-mm range')

  f = parseSearchQuery('rent >1000 in sep')
  assert(f.text === 'rent' && f.min === 1000.01 && f.direction === 'in' && f.dateFrom === `${new Date().getFullYear()}-09-01`, 'combined filters + text')

  console.log('searchQuery.js: all checks passed')
}

if (typeof globalThis.process !== 'undefined' && import.meta.url === `file://${globalThis.process.argv[1]}`) {
  demo()
}

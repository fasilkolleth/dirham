// Runnable self-check: `node bankSmsParser.selfcheck.js`  (real ENBD + DIB samples)
import assert from 'node:assert'
import { parseBankSms, maskMatches, findPendingMatch } from './bankSmsParser.js'

const todayISO = () => new Date().toISOString().slice(0, 10)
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

// ── ENBD "account no." phrasing (the regression this session found and fixed) ──
assert.deepStrictEqual(
  p('AED 790.00 has been debited from your account no. 021XXX29XXX01 DDR-2120XXX03XXX-22. The available balance is AED 0.00.'),
  { direction: 'debit', amount: 790, mask: '021XXX29XXX01', description: '',
    chequeNumber: null, date: today, balanceAfter: 0 }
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

// ── findPendingMatch ─────────────────────────────────────────────────────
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

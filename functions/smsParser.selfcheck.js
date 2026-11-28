// Runnable self-check: `node smsParser.selfcheck.js`
import assert from 'node:assert'
import { parseCardSms, parseCardNotice, cardNoticeUpdate } from './smsParser.js'

const todayISO = () => new Date().toISOString().slice(0, 10)

const fabPurchase = parseCardSms(
  `Credit Card Purchase \nCard No XXXX7208 \nAED 5.00 \nGRANDIOSE CATERING LLC DUBAI ARE \n10/09/26 07:51 \nAvl Bal AED 4807.85\nSeptember statement due on 26/09/2026\nPay school fees in 12 instalments at 0% interest with no fees. Conditions apply.`
)
assert.deepStrictEqual(fabPurchase, {
  bank: 'FAB', type: 'purchase', last4: '7208', amount: 5, originalAmount: 5, originalCurrency: 'AED',
  merchant: 'GRANDIOSE CATERING LLC DUBAI ARE', date: '2026-09-10', availableBalance: 4807.85,
})

const fabPurchase2 = parseCardSms(
  `Credit Card Purchase \nCard No XXXX7208 \nAED 47.65 \nLULU HPMKT-AL NAHDA SHARJAH ARE \n09/09/26 19:22 \nAvl Bal AED 4875.84\nSeptember statement due on 26/09/2026`
)
assert.strictEqual(fabPurchase2.amount, 47.65)
assert.strictEqual(fabPurchase2.merchant, 'LULU HPMKT-AL NAHDA SHARJAH ARE')

const fabPayment = parseCardSms(
  `Dear Customer, Your Payment of AED 3899.00 for card 5492XXXXXXXX7208 has been processed on 26/08/2026`
)
assert.deepStrictEqual(fabPayment, {
  bank: 'FAB', type: 'payment', last4: '7208', amount: 3899, originalAmount: 3899, originalCurrency: 'AED',
  merchant: 'Payment', date: '2026-08-26',
})

const today = todayISO()

const enbdMerchantAed = parseCardSms(
  `Payment of AED 1,050.00 to BNKNT UTLTY PYMNT-SEWA with Credit Card ending 7159. Avl Cr. Limit is AED 101.27.`
)
assert.deepStrictEqual(enbdMerchantAed, {
  bank: 'ENBD', type: 'purchase', last4: '7159', amount: 1050, originalAmount: 1050, originalCurrency: 'AED',
  merchant: 'BNKNT UTLTY PYMNT-SEWA', date: today, availableBalance: 101.27,
})

const enbdMerchantUsd = parseCardSms(
  `Payment of USD 21.00 to ANTHROPIC* CLAUDE SUB with Credit Card ending 7159. Avl Cr. Limit is AED 1,151.27. Pls refer stmt for exact amt`
)
assert.deepStrictEqual(enbdMerchantUsd, {
  bank: 'ENBD', type: 'purchase', last4: '7159', amount: null, originalAmount: 21, originalCurrency: 'USD',
  merchant: 'ANTHROPIC* CLAUDE SUB', date: today, availableBalance: 1151.27,
})

const enbdPurchaseAt = parseCardSms(
  `Purchase of AED 2.00 with Credit Card ending 7159 at SHARJAH FINANCE DEPART, SHARJAH. Avl Cr. Limit is AED 1,235.84`
)
assert.deepStrictEqual(enbdPurchaseAt, {
  bank: 'ENBD', type: 'purchase', last4: '7159', amount: 2, originalAmount: 2, originalCurrency: 'AED',
  merchant: 'SHARJAH FINANCE DEPART, SHARJAH', date: today, availableBalance: 1235.84,
})

const enbdBillPayment = parseCardSms(
  `AED 766.00 has been deducted from your account 101XXX29XXX02 towards payment of your Credit Card ending 7159.`
)
assert.deepStrictEqual(enbdBillPayment, {
  bank: 'ENBD', type: 'payment', last4: '7159', amount: 766, originalAmount: 766, originalCurrency: 'AED',
  merchant: 'Payment', date: today,
})

// ENBD savings/current account SMS (no "Credit Card ending") must never match.
assert.strictEqual(parseCardSms('AED 5,000.00 has been credited to your account 101XXX29XXX02.'), null)
assert.strictEqual(parseCardSms('random unrelated text'), null)

// Bills and limit notices (not transactions).
const fab = parseCardNotice('Dear Customer, the payment due date of your FAB Credit Card ending with 7208 is 26-11-2026. The total amount due is AED 1,440.07 and the Minimum due amount is AED 100.00. Please ignore the message, if already paid.')
assert.deepStrictEqual(fab, { kind: 'statement', last4: '7208', dueDate: '2026-11-26', amount: 1440.07, minDue: 100 })
const enbd = parseCardNotice('Payment for Emirates NBD card ending 7159 is due on 27/11/26 and will be deducted from your bank account per your standing instruction. Please ensure the account is funded. Total Amt Due AED 2612.91, Min Amt Due AED 130.65.')
assert.deepStrictEqual(enbd, { kind: 'statement', last4: '7159', dueDate: '2026-11-27', amount: 2612.91, minDue: 130.65 })
assert.deepStrictEqual(parseCardNotice('Payment of AED 765.00 towards your Credit Card ending 7159 on 27/11/2026 was received through Online / Mobile Banking. Your available limit is AED 4,267.28.'),
  { kind: 'limit', last4: '7159', availableBalance: 4267.28 })
assert.strictEqual(parseCardNotice('Purchase of AED 10.00 with Debit Card ending 3582 at Digital Dubai, Dubai. Avl Balance is AED 4,921.96.'), null)
assert.strictEqual(parseCardSms('Payment for Emirates NBD card ending 7159 is due on 27/11/26 and will be deducted. Total Amt Due AED 2612.91, Min Amt Due AED 130.65.'), null)
assert.deepStrictEqual(cardNoticeUpdate(fab, {}), { dueAmount: 1440.07, dueAmountMonth: '2026-11', dueDate: '2026-11-26', minDue: 100, dueFromSms: true, paymentDueDay: 26 })
assert.strictEqual(cardNoticeUpdate(fab, { paymentDueDay: 25 }).paymentDueDay, undefined) // never overwrites the user's

console.log('smsParser: all checks passed')

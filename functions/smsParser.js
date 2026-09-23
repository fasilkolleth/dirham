// Parses bank credit card SMS text into a transaction.
// ponytail: regex per bank's fixed template — add a branch here per new bank.
// Pure, dependency-free JS on purpose — this file is imported by BOTH the
// Cloud Function (functions/index.js) and the web app (via the @sms alias
// in vite.config.js), so it can never touch a Node-only or browser-only API.
// Runnable self-check lives in smsParser.selfcheck.js, not here, so a `node`-
// only test runner is never part of what the browser bundle has to resolve.

const toNumber = (s) => Number(String(s).replace(/,/g, ''))
const todayISO = () => new Date().toISOString().slice(0, 10)

// ── FAB (First Abu Dhabi Bank) ─────────────────────────────────────────────
const FAB_PURCHASE_RE = /Credit Card Purchase[\s\S]*?Card No\s+X*(\d{4})\s+AED\s*([\d,]+\.\d{2})\s+([^\n]+?)\s*\n\s*(\d{2})\/(\d{2})\/(\d{2})\s+\d{2}:\d{2}[\s\S]*?Avl Bal AED\s*([\d,]+\.\d{2})/i
const FAB_PAYMENT_RE = /Payment of AED\s*([\d,]+\.\d{2})\s+for card\s+[\dX]*?(\d{4})\s+has been processed on\s+(\d{2})\/(\d{2})\/(\d{4})/i

// ── Emirates NBD ─────────────────────────────────────────────────────────────
// Anchored on "Credit Card ending" so the user's savings/current account SMS
// (same sender number) never match — those never contain that phrase.
const ENBD_PURCHASE_RE = /Purchase of AED\s*([\d,]+\.\d{2})\s+with Credit Card ending\s*(\d{4})\s+at\s+([^\n]+?)\.\s*Avl Cr\.?\s*Limit is AED\s*([\d,]+\.\d{2})/i
const ENBD_MERCHANT_SPEND_RE = /Payment of ([A-Z]{3})\s*([\d,]+\.\d{2})\s+to\s+([^\n]+?)\s+with Credit Card ending\s*(\d{4})\.\s*Avl Cr\.?\s*Limit is AED\s*([\d,]+\.\d{2})/i
const ENBD_BILL_PAYMENT_RE = /AED\s*([\d,]+\.\d{2})\s+has been deducted from your account[\s\S]*?towards payment of your Credit Card ending\s*(\d{4})/i

export function parseCardSms(text) {
  if (!text) return null

  let m = FAB_PURCHASE_RE.exec(text)
  if (m) {
    const [, last4, amount, merchant, dd, mm, yy, availableBalance] = m
    return {
      bank: 'FAB', type: 'purchase', last4,
      amount: toNumber(amount), originalAmount: toNumber(amount), originalCurrency: 'AED',
      merchant: merchant.trim(), date: `20${yy}-${mm}-${dd}`,
      availableBalance: toNumber(availableBalance),
    }
  }

  m = FAB_PAYMENT_RE.exec(text)
  if (m) {
    const [, amount, last4, dd, mm, yyyy] = m
    return {
      bank: 'FAB', type: 'payment', last4,
      amount: toNumber(amount), originalAmount: toNumber(amount), originalCurrency: 'AED',
      merchant: 'Payment', date: `${yyyy}-${mm}-${dd}`,
    }
  }

  m = ENBD_PURCHASE_RE.exec(text)
  if (m) {
    const [, amount, last4, merchant, availableBalance] = m
    return {
      bank: 'ENBD', type: 'purchase', last4,
      amount: toNumber(amount), originalAmount: toNumber(amount), originalCurrency: 'AED',
      merchant: merchant.trim(), date: todayISO(),
      availableBalance: toNumber(availableBalance),
    }
  }

  m = ENBD_MERCHANT_SPEND_RE.exec(text)
  if (m) {
    const [, currency, amount, merchant, last4, availableBalance] = m
    const cur = currency.toUpperCase()
    return {
      bank: 'ENBD', type: 'purchase', last4,
      // Foreign-currency spend: the exact AED amount (incl. the bank's forex
      // markup) isn't in the SMS — the caller derives it from the available
      // credit limit delta instead. null here signals "resolve me".
      amount: cur === 'AED' ? toNumber(amount) : null,
      originalAmount: toNumber(amount), originalCurrency: cur,
      merchant: merchant.trim(), date: todayISO(),
      availableBalance: toNumber(availableBalance),
    }
  }

  m = ENBD_BILL_PAYMENT_RE.exec(text)
  if (m) {
    const [, amount, last4] = m
    return {
      bank: 'ENBD', type: 'payment', last4,
      amount: toNumber(amount), originalAmount: toNumber(amount), originalCurrency: 'AED',
      merchant: 'Payment', date: todayISO(),
    }
  }

  return null
}

// A foreign-currency ENBD spend never states the AED amount in the SMS (the
// forex markup varies per transaction) — parseCardSms signals this with
// amount: null. Resolve it from how much the available credit limit actually
// dropped, falling back to a peg-rate estimate when there's no usable
// baseline (fresh card, or the first foreign spend ever seen for it — a real
// purchase is never AED 0, so a derived amount that's zero or negative means
// "no baseline", not "free").
export function resolveCardAmount(parsed, prevAvailableBalance) {
  if (parsed.amount != null) return parsed.amount
  const prevAvailable = Number(prevAvailableBalance) || 0
  const derived = prevAvailable - parsed.availableBalance
  if (prevAvailable > 0 && derived > 0) return derived
  return parsed.originalAmount * 3.6725
}

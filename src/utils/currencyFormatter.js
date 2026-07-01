export const formatCurrency = (amount, currency = 'AED') => {
  if (amount === null || amount === undefined || isNaN(amount)) return '—'
  const num = Number(amount)
  if (currency === 'AED') {
    return `AED ${num.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
  if (currency === 'INR') {
    return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(num)
}

export const formatCompact = (amount, currency = 'AED') => {
  if (!amount || isNaN(amount)) return '—'
  const num = Number(amount)
  const abs = Math.abs(num)
  let formatted
  if (abs >= 1_000_000) formatted = `${(num / 1_000_000).toFixed(1)}M`
  else if (abs >= 1_000) formatted = `${(num / 1_000).toFixed(1)}K`
  else formatted = num.toFixed(0)
  return currency === 'AED' ? `AED ${formatted}` : `₹${formatted}`
}

/* Shows decimals only when the fractional part is non-zero.
   "AED 600.00" → "AED 600"   |   "AED 3,354.80" → "AED 3,354.80" */
export const formatCurrencySmart = (amount, currency = 'AED') => {
  if (amount === null || amount === undefined || isNaN(amount)) return '—'
  const num  = Number(amount)
  const dec  = num % 1 !== 0 ? 2 : 0
  if (currency === 'AED') return `AED ${num.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`
  if (currency === 'INR') return `₹${num.toLocaleString('en-IN',  { minimumFractionDigits: dec, maximumFractionDigits: dec })}`
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: dec, maximumFractionDigits: dec }).format(num)
}

export const formatCurrencyInt = (amount, currency = 'AED') => {
  if (amount === null || amount === undefined || isNaN(amount)) return '—'
  const n = Math.round(Number(amount))
  if (currency === 'INR') return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
  if (currency === 'AED') return `AED ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n)
}

export const parseAmount = (str) => {
  const cleaned = String(str).replace(/[^0-9.-]/g, '')
  return parseFloat(cleaned) || 0
}

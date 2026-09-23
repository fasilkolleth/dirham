// A repayment/cheque/etc. dated in the past, posted to an SMS-tracked account,
// risks creating a "pending" entry that no future bank SMS will ever confirm —
// the confirming message already arrived and was consumed before this record
// existed. Not wrong, just a dangling prediction. Callers show a soft nudge:
// leave the account blank and link the existing bank transaction instead.
export const isBackdatedSmsRisk = (date, accountId, accounts = []) => {
  if (!date || !accountId) return false
  const acc = accounts.find(a => a.id === accountId)
  return !!acc?.accountNumber && date < new Date().toISOString().slice(0, 10)
}

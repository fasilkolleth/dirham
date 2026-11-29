import {
  collection, collectionGroup, doc, getDoc, getDocs, setDoc, addDoc,
  updateDoc, deleteDoc, query, orderBy, where, onSnapshot,
  serverTimestamp, increment, deleteField, writeBatch
} from 'firebase/firestore'
import { db } from './firebase'
import { maskMatches, findPendingMatch } from '@sms/bankSmsParser.js'
import { resolveCardAmount } from '@sms/smsParser.js'
import { addSmsToBudget, removeSmsFromBudget, makeRule } from '@sms/smsMatch.js'

// ── Helpers ──────────────────────────────────────────────────────────────────
const col = (path) => collection(db, path)
const ref = (path, id) => doc(db, path, id)

// ── Push Notifications ────────────────────────────────────────────────────────
export const saveFcmToken = (token) =>
  setDoc(doc(db, 'config', 'push'), { token, updatedAt: new Date().toISOString() }, { merge: true })

// ── Settings & Templates ──────────────────────────────────────────────────────
export const getSettings = () => getDoc(doc(db, 'config', 'settings'))
export const saveSettings = (data) => setDoc(doc(db, 'config', 'settings'), data, { merge: true })

export const getBudgetTemplate = (docId = 'budget_template') => getDoc(doc(db, 'config', docId))
export const saveBudgetTemplate = (docId, data) => setDoc(doc(db, 'config', docId), data, { merge: true })

// Shared across currencies — group names ("Rent", "Credit Cards") aren't currency-specific.
export const getBudgetGroups = () => getDoc(doc(db, 'config', 'budget_groups'))
export const saveBudgetGroups = (data) => setDoc(doc(db, 'config', 'budget_groups'), data, { merge: true })

// ── Budget ────────────────────────────────────────────────────────────────────
export const getBudget = (monthKey) => getDoc(doc(db, 'budgets', monthKey))
export const saveBudget = (monthKey, data) => setDoc(doc(db, 'budgets', monthKey), data, { merge: true })
export const listBudgets = () => getDocs(query(col('budgets'), orderBy('__name__', 'desc')))

// ── EMI ───────────────────────────────────────────────────────────────────────
export const listEMIs = () => getDocs(query(col('emi_tracker'), orderBy('createdAt', 'desc')))
export const addEMI = (data) => addDoc(col('emi_tracker'), { ...data, createdAt: serverTimestamp() })
export const updateEMI = (id, data) => updateDoc(ref('emi_tracker', id), data)
export const deleteEMI = (id) => deleteDoc(ref('emi_tracker', id))

// ── Bank Accounts ─────────────────────────────────────────────────────────────
export const listBankAccounts = () => getDocs(query(col('bank_accounts'), orderBy('createdAt', 'desc')))
export const addBankAccount = (data) => addDoc(col('bank_accounts'), { ...data, createdAt: serverTimestamp() })
export const updateBankAccount = (id, data) => updateDoc(ref('bank_accounts', id), data)
export const deleteBankAccount = (id) => deleteDoc(ref('bank_accounts', id))

export const addBalanceHistory = (data) => addDoc(col('bank_balance_history'), { ...data, updatedAt: serverTimestamp() })
// No orderBy → only needs the auto-created single-field index (no composite
// index to configure). Caller sorts client-side.
export const getBalanceHistory = (accountId) =>
  getDocs(query(col('bank_balance_history'), where('accountId', '==', accountId)))

// ── Credit Cards ──────────────────────────────────────────────────────────────
export const addCreditCard = (data) => addDoc(col('credit_cards'), { ...data, createdAt: serverTimestamp() })
export const updateCreditCard = (id, data) => updateDoc(ref('credit_cards', id), data)
export const deleteCreditCard = (id) => deleteDoc(ref('credit_cards', id))

export const addCardTransaction = (data) => addDoc(col('credit_card_transactions'), { ...data, createdAt: serverTimestamp() })
export const updateCardTransaction = (id, data) => updateDoc(ref('credit_card_transactions', id), data)
export const deleteCardTransaction = (id) => deleteDoc(ref('credit_card_transactions', id))

// ── Bank transactions (SMS feed) ──────────────────────────────────────────────
export const deleteBankTransaction = (id) => deleteDoc(ref('bank_transactions', id))
export const updateBankTransaction = (id, data) => updateDoc(ref('bank_transactions', id), data)
export const relinkBankTransaction = (id, historyId) =>
  updateDoc(ref('bank_transactions', id), { matchedHistoryId: historyId, matchConfidence: 'manual' })
export const dismissBankTransaction = (id) => updateDoc(ref('bank_transactions', id), { dismissed: true })

// Sets one flag on many rows at once: bulk Dismiss/Clear, and its Undo.
// ponytail: one batch, max 500 rows; chunk it if a list ever gets that long.
export const setFlagOn = (collName, ids, field, value) => {
  const b = writeBatch(db)
  ids.forEach(id => b.update(ref(collName, id), { [field]: value }))
  return b.commit()
}

// ── Unrecognized SMS (safety net for messages neither parser understood) ─────
export const listUnrecognizedSms = () => getDocs(query(col('unrecognized_sms'), orderBy('createdAt', 'desc')))
export const resolveUnrecognizedSms = (id) => updateDoc(ref('unrecognized_sms', id), { resolved: true })

// Finds the unconfirmed posting (cheque, budget item, lending repayment, ...)
// this bank transaction is the proof of, and marks it confirmed — same check
// the webhook runs, so a manually-recorded transaction doesn't leave a
// phantom "pending" entry behind it forever.
const confirmPendingPosting = async (accountId, matchInput) => {
  const histSnap = await getDocs(query(col('bank_balance_history'), where('accountId', '==', accountId)))
  const rows = histSnap.docs.map(d => ({ id: d.id, ...d.data() }))
  const match = findPendingMatch(rows, matchInput)
  if (match) {
    await updateDoc(ref('bank_balance_history', match.row.id), { confirmedAt: serverTimestamp(), confirmedBySmsId: null })
  }
  return match
}

// ── Paste-an-SMS ingestion (mirrors the cardSmsWebhook Cloud Function, using
// the client SDK) — for messages days-old that never hit the live webhook, or
// resending one that did. Same shared parsers, same resolution rules, so the
// result is identical to what the automation would have produced.
//
// Adds a credit card transaction and applies its balance effect — the
// composite the "Add from SMS" flow calls once the user confirms a preview.
// Every field is explicit (not re-derived from a parsed SMS) so an edit the
// user made to the preview — a corrected date, a manually-picked card because
// auto-detection missed — is exactly what gets written.
export const addCardTransactionFromSms = async ({ cardId, last4, bank, type, amount, originalAmount, originalCurrency, merchant, date, availableBalance, rawText }) => {
  await addCardTransaction({
    cardId: cardId || null, last4, bank, type, amount,
    originalAmount, originalCurrency, merchant, date, rawText: rawText || '',
  })
  if (cardId) {
    if (availableBalance != null) await updateCreditCard(cardId, { availableBalance })
    else if (type === 'payment') await updateCreditCard(cardId, { availableBalance: increment(amount) })
  }
  return { matched: !!cardId }
}

// Same idea for a bank transaction — used directly by the "Add from SMS"
// flow, and by recordManualBankTransaction below (the unrecognized-SMS
// fallback), so both paths get pending-match confirmation for free.
export const addBankTransactionFromSms = async ({ accountId, mask, direction, amount, description, chequeNumber, date, balanceAfter, rawText }) => {
  const match = accountId ? await confirmPendingPosting(accountId, { direction, amount, date }) : null
  await addDoc(col('bank_transactions'), {
    accountId: accountId || null,
    mask: mask || null,
    direction, amount,
    description: description || '',
    chequeNumber: chequeNumber || null,
    date,
    balanceAfter: balanceAfter ?? null,
    matchedHistoryId: match?.row.id || null,
    matchConfidence: match?.confidence || null,
    rawText: rawText || '',
    createdAt: serverTimestamp(),
  })
  if (accountId) {
    if (balanceAfter != null) {
      await updateDoc(ref('bank_accounts', accountId), { balance: balanceAfter, balanceSyncedAt: date })
    } else {
      await updateDoc(ref('bank_accounts', accountId), { balance: increment(direction === 'credit' ? amount : -amount) })
    }
  }
  return { matched: !!accountId, confirmed: !!match }
}

// Manual fallback for a bank SMS the parser couldn't read at all — same write
// as addBankTransactionFromSms, plus marking the unrecognized_sms row resolved.
export const recordManualBankTransaction = async (smsId, accountId, data) => {
  await addBankTransactionFromSms({ accountId, mask: null, ...data })
  if (smsId) await updateDoc(ref('unrecognized_sms', smsId), { resolved: true })
}

// Retroactively record a bank-confirmed repayment against an existing loan —
// no accountId on the repayment, so no posting happens (same "label only"
// principle as addBudgetItemFromTransaction below): the balance already
// reflects it, since it came from the bank in the first place.
export const linkTransactionToLoan = async (txn, kind, loanId) => {
  const isLending = kind === 'lending'
  const add = isLending ? addRepayment : addBorrowRepayment
  const list = isLending ? listRepayments : listBorrowRepayments
  const update = isLending ? updateLending : updateBorrowing
  const loanSnap = await getDoc(ref(isLending ? 'lending' : 'borrowing', loanId))
  const personName = isLending ? loanSnap.data()?.borrowerName : loanSnap.data()?.lenderName

  const rep = await add(loanId, { amount: txn.amount, date: txn.date, note: 'From bank SMS', accountId: '' })
  const snap = await list(loanId)
  const totalRepaid = snap.docs.reduce((s, d) => s + (d.data().amount || 0), 0)
  await update(loanId, { totalRepaid })

  // Label the bank row with what it actually was, not just mark it handled —
  // "Unlabelled" forever would make this Review action pointless in hindsight.
  await updateDoc(ref('bank_transactions', txn.id), {
    dismissed: true,
    description: `Repayment ${isLending ? 'from' : 'to'} ${personName || 'someone'}`,
    loanLink: { kind, loanId, repaymentId: rep.id, person: personName || '', prevDescription: txn.description || '' },
  })
}

// Reverses linkTransactionToLoan: removes that repayment, recounts the loan,
// and puts the bank row back in Review as it was.
export const unlinkTransactionFromLoan = async (txn) => {
  const l = txn.loanLink || (await getDoc(ref('bank_transactions', txn.id))).data()?.loanLink // a toast's Undo has the pre-link row
  if (!l) return
  const isLending = l.kind === 'lending'
  await (isLending ? deleteRepayment : deleteBorrowRepayment)(l.loanId, l.repaymentId)
  const snap = await (isLending ? listRepayments : listBorrowRepayments)(l.loanId)
  const totalRepaid = snap.docs.reduce((s, d) => s + (d.data().amount || 0), 0)
  await (isLending ? updateLending : updateBorrowing)(l.loanId, { totalRepaid })
  await updateDoc(ref('bank_transactions', txn.id), { dismissed: false, description: l.prevDescription, loanLink: deleteField() })
}

// A bank SMS transaction that IS a brand-new loan, not a repayment on an
// existing one — e.g. a debit where you handed cash to a friend (a new
// Lending), or a credit where someone lent money to you (a new Borrowing).
// No accountId on the new record (same "label only" principle as above): the
// balance already reflects it, since it came from the bank in the first place.
export const createLoanFromTransaction = async (txn, kind, personName, currency) => {
  const isLending = kind === 'lending'
  const name = personName.trim()
  const docRef = await (isLending
    ? addLending({ borrowerName: name, amountLent: txn.amount, dateLent: txn.date, accountId: '', currency })
    : addBorrowing({ lenderName: name, amountBorrowed: txn.amount, dateBorrowed: txn.date, accountId: '', currency }))
  await updateDoc(ref('bank_transactions', txn.id), {
    dismissed: true,
    description: `${isLending ? 'Lent to' : 'Borrowed from'} ${name}`,
  })
  return docRef
}

// Labels a bank transaction as the disbursement of a loan you ALREADY
// created in the app by hand (e.g. added the Lending record first, and the
// matching bank transaction showed up separately). No repayment, no new loan
// doc — amountLent/amountBorrowed was already set when the record was
// created; this only stops the transaction looking "Unlabelled".
export const confirmLoanDisbursement = async (txn, kind, loanId) => {
  const isLending = kind === 'lending'
  const loanSnap = await getDoc(ref(isLending ? 'lending' : 'borrowing', loanId))
  const personName = isLending ? loanSnap.data()?.borrowerName : loanSnap.data()?.lenderName
  await updateDoc(ref('bank_transactions', txn.id), {
    dismissed: true,
    description: `${isLending ? 'Lent to' : 'Borrowed from'} ${personName || 'someone'}`,
  })
}

// Add an unreviewed bank SMS to the current month's budget as an actual, without
// re-posting to the account — the balance already reflects it (it came from the
// bank), so this is purely a label. monthKey/currency pick the same doc useBudget
// would; item.postedAmount = item.actual marks it pre-reconciled.
// Files a bank SMS amount into a budget line (adding to a line of that name,
// or a new one) and, with `remember`, saves the pattern so the webhook files
// the same kind of payment on its own next time (functions/smsMatch.js).
// counted = the line already holds this money (ticked by hand): add nothing,
// just learn the rule. Filed with amount 0, so unfileTxn's Undo still works.
export const fileTxnInBudget = async (txn, { docId, category, remember, counted = false }) => {
  const budgetDoc = doc(db, 'budgets', docId)
  const snap = await getDoc(budgetDoc)
  const items = snap.exists() ? (snap.data().items || []) : []
  const type = txn.direction === 'credit' ? 'income' : 'expense'
  const amount = counted ? 0 : txn.amount
  const r = addSmsToBudget(items, { category: category.trim(), type, amount, newId: crypto.randomUUID() })
  if (!counted) await setDoc(budgetDoc, { items: r.items }, { merge: true })
  let ruleId = null
  if (remember) {
    const rule = makeRule(txn, r.item.category)
    ruleId = rule.id
    const rulesDoc = doc(db, 'config', 'sms_rules')
    const rules = (await getDoc(rulesDoc)).data()?.rules || []
    await setDoc(rulesDoc, { rules: [...rules.filter(x => x.id !== rule.id), rule] })
  }
  await updateDoc(ref('bank_transactions', txn.id), {
    dismissed: true, autoApplied: { docId, itemId: r.item.id, category: r.item.category, amount, ruleId },
  })
}

// Reverses fileTxnInBudget (or the webhook's automatic filing): takes the
// amount back off the line, forgets the rule that filed it, and puts the
// transaction back in the Review list.
export const unfileTxn = async (txn) => {
  const a = txn.autoApplied
  if (!a) return
  // A rent cheque / maintenance fee the webhook settled: put it back as it was.
  if (a.path) {
    await updateDoc(doc(db, a.path), { ...a.prev, settledBySms: deleteField() })
    await updateDoc(ref('bank_transactions', txn.id), { dismissed: false, autoApplied: deleteField() })
    return
  }
  const budgetDoc = doc(db, 'budgets', a.docId)
  const snap = await getDoc(budgetDoc)
  if (snap.exists()) {
    await setDoc(budgetDoc, { items: removeSmsFromBudget(snap.data().items || [], { itemId: a.itemId, amount: a.amount }) }, { merge: true })
  }
  if (a.ruleId) {
    const rulesDoc = doc(db, 'config', 'sms_rules')
    const rules = (await getDoc(rulesDoc)).data()?.rules || []
    await setDoc(rulesDoc, { rules: rules.filter(x => x.id !== a.ruleId) })
  }
  await updateDoc(ref('bank_transactions', txn.id), { dismissed: false, autoApplied: deleteField() })
}

export const addBudgetItemFromTransaction = async (docId, item) => {
  const snap = await getDoc(doc(db, 'budgets', docId))
  const items = snap.exists() ? (snap.data().items || []) : []
  await setDoc(doc(db, 'budgets', docId), { items: [...items, item] }, { merge: true })
}

// Atomically move money in/out of an account and log it to history.
// delta > 0 credits (money in), delta < 0 debits (money out). No-op without both args.
export const adjustAccountBalance = async (accountId, delta, meta = {}) => {
  if (!accountId || !delta) return
  // SMS-tracked accounts (account number on file) take their balance from the
  // bank's own "Available balance" instead, so we must NOT move it here — that
  // is what would double-count. The posting is still logged, and shows as
  // *pending* until an incoming SMS confirms it.
  const acc = await getDoc(ref('bank_accounts', accountId))
  if (!acc.data()?.accountNumber) {
    await updateDoc(ref('bank_accounts', accountId), { balance: increment(delta) })
  }
  await addBalanceHistory({
    accountId,
    delta,
    reason: meta.reason || '',
    sourceType: meta.sourceType || '',
    sourceId: meta.sourceId || '',
    date: new Date().toISOString(),
  })
}

// All cheques across every owned & rented property, in one query. Each doc's
// parent path tells us which property (and whether it's owned vs rented).
export const listAllCheques = () => getDocs(collectionGroup(db, 'cheques'))

// ── Transfers (between own accounts) ──────────────────────────────────────────
export const listTransfers = () => getDocs(query(col('transfers'), orderBy('date', 'desc')))
export const addTransfer = (data) => addDoc(col('transfers'), { ...data, createdAt: serverTimestamp() })
export const deleteTransfer = (id) => deleteDoc(ref('transfers', id))

// ── Properties — Owned ────────────────────────────────────────────────────────
export const listOwnedProperties = () => getDocs(query(col('property_owned'), orderBy('createdAt', 'desc')))
export const addOwnedProperty = (data) => addDoc(col('property_owned'), { ...data, createdAt: serverTimestamp() })
export const updateOwnedProperty = (id, data) => updateDoc(ref('property_owned', id), data)
export const deleteOwnedProperty = (id) => deleteDoc(ref('property_owned', id))

export const listOwnedCheques = (propId) =>
  getDocs(query(collection(db, 'property_owned', propId, 'cheques'), orderBy('dueDate', 'asc')))
export const addOwnedCheque = (propId, data) =>
  addDoc(collection(db, 'property_owned', propId, 'cheques'), data)
export const updateOwnedCheque = (propId, chequeId, data) =>
  updateDoc(doc(db, 'property_owned', propId, 'cheques', chequeId), data)
export const deleteOwnedCheque = (propId, chequeId) =>
  deleteDoc(doc(db, 'property_owned', propId, 'cheques', chequeId))

export const listMaintenanceFees = (propId) =>
  getDocs(query(collection(db, 'property_owned', propId, 'maintenance_fees'), orderBy('year', 'desc')))
export const addMaintenanceFee = (propId, data) =>
  addDoc(collection(db, 'property_owned', propId, 'maintenance_fees'), data)
export const updateMaintenanceFee = (propId, feeId, data) =>
  updateDoc(doc(db, 'property_owned', propId, 'maintenance_fees', feeId), data)
export const deleteMaintenanceFee = (propId, feeId) =>
  deleteDoc(doc(db, 'property_owned', propId, 'maintenance_fees', feeId))

// ── Tenant History ────────────────────────────────────────────────────────────
export const listTenantHistory = (propId) =>
  getDocs(query(collection(db, 'property_owned', propId, 'tenant_history'), orderBy('contractEndDate', 'desc')))
export const addTenantHistory = (propId, data) =>
  addDoc(collection(db, 'property_owned', propId, 'tenant_history'), { ...data, archivedAt: serverTimestamp() })
export const updateTenantHistory = (propId, historyId, data) =>
  updateDoc(doc(db, 'property_owned', propId, 'tenant_history', historyId), data)
export const deleteTenantHistory = (propId, historyId) =>
  deleteDoc(doc(db, 'property_owned', propId, 'tenant_history', historyId))

// ── Properties — Rented ───────────────────────────────────────────────────────
export const listRentedProperties = () => getDocs(query(col('property_rented'), orderBy('createdAt', 'desc')))
export const addRentedProperty = (data) => addDoc(col('property_rented'), { ...data, createdAt: serverTimestamp() })
export const updateRentedProperty = (id, data) => updateDoc(ref('property_rented', id), data)
export const deleteRentedProperty = (id) => deleteDoc(ref('property_rented', id))

export const listRentedCheques = (propId) =>
  getDocs(query(collection(db, 'property_rented', propId, 'cheques'), orderBy('dueDate', 'asc')))
export const addRentedCheque = (propId, data) =>
  addDoc(collection(db, 'property_rented', propId, 'cheques'), data)
export const updateRentedCheque = (propId, chequeId, data) =>
  updateDoc(doc(db, 'property_rented', propId, 'cheques', chequeId), data)
export const deleteRentedCheque = (propId, chequeId) =>
  deleteDoc(doc(db, 'property_rented', propId, 'cheques', chequeId))

// ── Rented property documents (sub-collection) ────────────────────────────────
export const addRentedDocument = (propId, data) =>
  addDoc(collection(db, 'property_rented', propId, 'documents'), { ...data, createdAt: serverTimestamp() })
export const deleteRentedDocument = (propId, docId) =>
  deleteDoc(doc(db, 'property_rented', propId, 'documents', docId))
// Delete cheque Firestore record only (no bank reversal) — used for archiving
export const deleteRentedChequeRecord = (propId, chequeId) =>
  deleteDoc(doc(db, 'property_rented', propId, 'cheques', chequeId))

// ── Rented contract history (archive of past rental periods) ──────────────────
export const addRentedContractHistory = (propId, data) =>
  addDoc(collection(db, 'property_rented', propId, 'contract_history'), { ...data, archivedAt: serverTimestamp() })
export const addRentedContractHistoryDocument = (propId, historyId, data) =>
  addDoc(collection(db, 'property_rented', propId, 'contract_history', historyId, 'documents'), { ...data, createdAt: serverTimestamp() })

// ── Owned property documents (sub-collection) ─────────────────────────────────
export const addOwnedDocument = (propId, data) =>
  addDoc(collection(db, 'property_owned', propId, 'documents'), { ...data, createdAt: serverTimestamp() })
export const deleteOwnedDocument = (propId, docId) =>
  deleteDoc(doc(db, 'property_owned', propId, 'documents', docId))
// Delete cheque Firestore record only (no bank reversal) — used for tenant archiving
export const deleteOwnedChequeRecord = (propId, chequeId) =>
  deleteDoc(doc(db, 'property_owned', propId, 'cheques', chequeId))

// ── Owned tenant history documents (per-entry sub-collection) ─────────────────
export const addOwnedHistoryDocument = (propId, historyId, data) =>
  addDoc(collection(db, 'property_owned', propId, 'tenant_history', historyId, 'documents'), { ...data, createdAt: serverTimestamp() })
export const deleteOwnedHistoryDocument = (propId, historyId, docId) =>
  deleteDoc(doc(db, 'property_owned', propId, 'tenant_history', historyId, 'documents', docId))

// ── Contacts (shared between Lending & Borrowing) ────────────────────────────
export const addContact = (data) => addDoc(col('contacts'), { ...data, createdAt: serverTimestamp() })
export const updateContact = (id, data) => updateDoc(ref('contacts', id), data)
export const deleteContact = (id) => deleteDoc(ref('contacts', id))

// ── Lending ───────────────────────────────────────────────────────────────────
export const listLending = () => getDocs(query(col('lending'), orderBy('createdAt', 'desc')))
export const addLending = (data) => addDoc(col('lending'), { ...data, createdAt: serverTimestamp() })
export const updateLending = (id, data) => updateDoc(ref('lending', id), data)
export const deleteLending = (id) => deleteDoc(ref('lending', id))

export const listRepayments = (lendingId) =>
  getDocs(query(collection(db, 'lending', lendingId, 'repayments'), orderBy('date', 'desc')))
export const addRepayment = (lendingId, data) =>
  addDoc(collection(db, 'lending', lendingId, 'repayments'), { ...data, createdAt: serverTimestamp() })
export const deleteRepayment = (lendingId, repaymentId) =>
  deleteDoc(doc(db, 'lending', lendingId, 'repayments', repaymentId))

// ── Borrowing ─────────────────────────────────────────────────────────────────
export const listBorrowing = () => getDocs(query(col('borrowing'), orderBy('createdAt', 'desc')))
export const addBorrowing = (data) => addDoc(col('borrowing'), { ...data, createdAt: serverTimestamp() })
export const updateBorrowing = (id, data) => updateDoc(ref('borrowing', id), data)
export const deleteBorrowing = (id) => deleteDoc(ref('borrowing', id))

export const listBorrowRepayments = (borrowingId) =>
  getDocs(query(collection(db, 'borrowing', borrowingId, 'repayments'), orderBy('date', 'desc')))
export const addBorrowRepayment = (borrowingId, data) =>
  addDoc(collection(db, 'borrowing', borrowingId, 'repayments'), { ...data, createdAt: serverTimestamp() })
export const deleteBorrowRepayment = (borrowingId, repaymentId) =>
  deleteDoc(doc(db, 'borrowing', borrowingId, 'repayments', repaymentId))

// ── Plans (weekend/weekday planner) ───────────────────────────────────────────
export const listPlans = () => getDocs(query(col('plans'), orderBy('date', 'asc')))
export const addPlan = (data) => addDoc(col('plans'), { ...data, createdAt: serverTimestamp() })
export const updatePlan = (id, data) => updateDoc(ref('plans', id), data)
export const deletePlan = (id) => deleteDoc(ref('plans', id))

// ── Real-time listeners ───────────────────────────────────────────────────────
export const onBankAccountsChange = (callback) =>
  onSnapshot(query(col('bank_accounts'), orderBy('createdAt', 'desc')), callback)

export const onEMIsChange = (callback) =>
  onSnapshot(query(col('emi_tracker'), orderBy('createdAt', 'desc')), callback)

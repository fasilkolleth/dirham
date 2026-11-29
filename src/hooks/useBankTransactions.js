import { useState, useEffect } from 'react'
import { useMutation } from '@tanstack/react-query'
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore'
import { db } from '@/services/firebase'
import {
  deleteBankTransaction, updateBankTransaction, relinkBankTransaction, dismissBankTransaction,
  addBudgetItemFromTransaction, linkTransactionToLoan, createLoanFromTransaction, confirmLoanDisbursement,
  resolveUnrecognizedSms, recordManualBankTransaction, addBankTransactionFromSms,
  fileTxnInBudget, unfileTxn, unlinkTransactionFromLoan,
} from '@/services/firestore'

// Every bank SMS the webhook has parsed, newest first. Mirrors
// useCardTransactions — the page filters per-account client-side.
export function useBankTransactions() {
  const [transactions, setTransactions] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const q = query(collection(db, 'bank_transactions'), orderBy('date', 'desc'))
    const unsub = onSnapshot(q, snap => {
      setTransactions(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setIsLoading(false)
    }, err => {
      console.error('bank_transactions listener:', err)
      setIsLoading(false)
    })
    return unsub
  }, [])

  const deleteMutation = useMutation({ mutationFn: deleteBankTransaction })
  const updateMutation = useMutation({ mutationFn: ({ id, data }) => updateBankTransaction(id, data) })
  const relinkMutation = useMutation({ mutationFn: ({ id, historyId }) => relinkBankTransaction(id, historyId) })
  const dismissMutation = useMutation({ mutationFn: dismissBankTransaction })
  const addToBudgetMutation = useMutation({
    mutationFn: async ({ id, docId, item }) => {
      await addBudgetItemFromTransaction(docId, item)
      await dismissBankTransaction(id)
    },
  })
  const linkToLoanMutation = useMutation({
    mutationFn: ({ txn, kind, loanId }) => linkTransactionToLoan(txn, kind, loanId),
  })
  const createLoanMutation = useMutation({
    mutationFn: ({ txn, kind, personName, currency }) => createLoanFromTransaction(txn, kind, personName, currency),
  })
  const confirmDisbursementMutation = useMutation({
    mutationFn: ({ txn, kind, loanId }) => confirmLoanDisbursement(txn, kind, loanId),
  })
  const addFromSmsMutation = useMutation({ mutationFn: addBankTransactionFromSms })
  const fileMutation = useMutation({ mutationFn: ({ txn, ...opts }) => fileTxnInBudget(txn, opts) })
  const unfileMutation = useMutation({ mutationFn: unfileTxn })
  const unlinkLoanMutation = useMutation({ mutationFn: unlinkTransactionFromLoan })

  return { transactions, isLoading, deleteMutation, updateMutation, relinkMutation, dismissMutation, addToBudgetMutation, linkToLoanMutation, createLoanMutation, confirmDisbursementMutation, addFromSmsMutation, fileMutation, unfileMutation, unlinkLoanMutation }
}

// Postings the app made (budget, cheques, lending) that no bank SMS has
// confirmed yet — i.e. money we expect to move but the bank hasn't reported.
// ponytail: listens to the whole history collection and filters here. Fine for
// a personal app; add a `confirmedAt == null` composite index if it ever drags.
export function usePendingPostings() {
  const [pending, setPending] = useState([])

  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'bank_balance_history'), snap => {
      setPending(
        snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(h => h.delta && !h.confirmedAt)
      )
    }, err => console.error('bank_balance_history listener:', err))
    return unsub
  }, [])

  const byAccount = (accountId) => pending.filter(p => p.accountId === accountId)
  const sumFor = (accountId) => byAccount(accountId).reduce((s, p) => s + (Number(p.delta) || 0), 0)

  return { pending, byAccount, sumFor }
}

// Bank SMS neither parser could read — the safety net. Anything not yet
// resolved (dismissed or manually recorded) needs the user's attention.
export function useUnrecognizedSms() {
  const [items, setItems] = useState([])

  useEffect(() => {
    const q = query(collection(db, 'unrecognized_sms'), orderBy('createdAt', 'desc'))
    const unsub = onSnapshot(q, snap => {
      setItems(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    }, err => console.error('unrecognized_sms listener:', err))
    return unsub
  }, [])

  const unresolved = items.filter(i => !i.resolved)

  const resolveMutation = useMutation({ mutationFn: resolveUnrecognizedSms })
  const recordMutation = useMutation({
    mutationFn: ({ smsId, accountId, data }) => recordManualBankTransaction(smsId, accountId, data),
  })

  return { items, unresolved, resolveMutation, recordMutation }
}

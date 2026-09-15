import { useState, useEffect } from 'react'
import { useMutation } from '@tanstack/react-query'
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore'
import { db } from '@/services/firebase'
import { deleteBankTransaction, relinkBankTransaction } from '@/services/firestore'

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
  const relinkMutation = useMutation({ mutationFn: ({ id, historyId }) => relinkBankTransaction(id, historyId) })

  return { transactions, isLoading, deleteMutation, relinkMutation }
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

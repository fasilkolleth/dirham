import { useState, useEffect } from 'react'
import { useMutation } from '@tanstack/react-query'
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore'
import { db } from '@/services/firebase'
import {
  addCreditCard, updateCreditCard, deleteCreditCard,
  addCardTransaction, updateCardTransaction, deleteCardTransaction, addCardTransactionFromSms,
} from '@/services/firestore'

export function useCreditCards() {
  const [cards, setCards] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const q = query(collection(db, 'credit_cards'), orderBy('createdAt', 'desc'))
    const unsub = onSnapshot(q, snap => {
      setCards(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setIsLoading(false)
    }, err => {
      console.error('credit_cards listener:', err)
      setIsLoading(false)
    })
    return unsub
  }, [])

  const addMutation = useMutation({ mutationFn: addCreditCard })
  const updateMutation = useMutation({ mutationFn: ({ id, data }) => updateCreditCard(id, data) })
  const deleteMutation = useMutation({ mutationFn: deleteCreditCard })

  return { cards, isLoading, addMutation, updateMutation, deleteMutation }
}

// All transactions across all cards — the webhook and manual entries both
// land in one collection, so the page filters per-card and per-month client-side.
export function useCardTransactions() {
  const [transactions, setTransactions] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'credit_card_transactions'), snap => {
      setTransactions(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setIsLoading(false)
    }, err => {
      console.error('credit_card_transactions listener:', err)
      setIsLoading(false)
    })
    return unsub
  }, [])

  const addMutation = useMutation({ mutationFn: addCardTransaction })
  const updateMutation = useMutation({ mutationFn: ({ id, data }) => updateCardTransaction(id, data) })
  const deleteMutation = useMutation({ mutationFn: deleteCardTransaction })
  const addFromSmsMutation = useMutation({ mutationFn: addCardTransactionFromSms })

  return { transactions, isLoading, addMutation, updateMutation, deleteMutation, addFromSmsMutation }
}


import { useState, useEffect } from 'react'
import { useMutation } from '@tanstack/react-query'
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore'
import { db } from '@/services/firebase'
import { addPlan, updatePlan, deletePlan } from '@/services/firestore'

export function usePlans() {
  const [plans, setPlans] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const q = query(collection(db, 'plans'), orderBy('date', 'asc'))
    const unsub = onSnapshot(q, snap => {
      setPlans(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setIsLoading(false)
    }, err => {
      console.error('plans listener:', err)
      setIsLoading(false)
    })
    return unsub
  }, [])

  const addMutation = useMutation({ mutationFn: (data) => addPlan(data) })
  const updateMutation = useMutation({ mutationFn: ({ id, data }) => updatePlan(id, data) })
  const deleteMutation = useMutation({ mutationFn: (id) => deletePlan(id) })

  return { plans, isLoading, addMutation, updateMutation, deleteMutation }
}

import { useState, useEffect } from 'react'
import { useMutation } from '@tanstack/react-query'
import { doc, onSnapshot } from 'firebase/firestore'
import { db } from '@/services/firebase'
import { saveBudgetGroups } from '@/services/firestore'

// Budget category groups (Rent, Credit Cards, ...) — shared across currencies,
// editable from Settings. See src/utils/budgetGroups.js for how items are
// bucketed into them.
export function useBudgetGroups() {
  const [groups, setGroups] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'config', 'budget_groups'), snap => {
      setGroups(snap.exists() ? (snap.data().groups || []) : [])
      setIsLoading(false)
    }, err => { console.error('budget_groups listener:', err); setIsLoading(false) })
    return unsub
  }, [])

  const saveMutation = useMutation({
    mutationFn: (newGroups) => saveBudgetGroups({ groups: newGroups }),
  })

  return { groups, isLoading, saveMutation }
}

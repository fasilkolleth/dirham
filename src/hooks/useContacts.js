import { useState, useEffect } from 'react'
import { useMutation } from '@tanstack/react-query'
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore'
import { db } from '@/services/firebase'
import { addContact, updateContact, deleteContact } from '@/services/firestore'

export function useContacts() {
  const [contacts, setContacts] = useState([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const q = query(collection(db, 'contacts'), orderBy('name', 'asc'))
    const unsub = onSnapshot(q, snap => {
      setContacts(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setIsLoading(false)
    }, err => {
      console.error('contacts listener:', err)
      setIsLoading(false)
    })
    return unsub
  }, [])

  const addMutation = useMutation({ mutationFn: addContact })
  const updateMutation = useMutation({ mutationFn: ({ id, data }) => updateContact(id, data) })
  const deleteMutation = useMutation({ mutationFn: deleteContact })

  return { contacts, isLoading, addMutation, updateMutation, deleteMutation }
}

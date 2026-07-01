import { useState, Fragment } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, Pencil, Trash2, FileText, Receipt, Home, User, Phone, CalendarDays, Check, CreditCard, ExternalLink, Upload, ShieldCheck, ClipboardList, History, MapPin } from 'lucide-react'
import { DocSlot } from '@/components/shared/DocSlot'
import { Button } from '@/components/ui/Button'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { EmptyState } from '@/components/shared/EmptyState'
import { useRentedProperties, useRentedCheques, useRentedDocuments, useRentedContractHistory, useRentedContractHistoryDocuments } from '@/hooks/useProperties'
import { addRentedContractHistoryDocument, deleteRentedChequeRecord, deleteRentedDocument } from '@/services/firestore'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useApp } from '@/context/AppContext'
import { useCalendarSync } from '@/hooks/useCalendarSync'
import { updateRentedProperty, updateRentedCheque } from '@/services/firestore'
import { reconcileChequePosting, reverseChequePosting } from '@/utils/chequePosting'
import { formatCurrency, formatCurrencySmart } from '@/utils/currencyFormatter'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { formatDate, toDateInput } from '@/utils/dateHelpers'
import { uploadPropertyFile, deleteFileByUrl } from '@/services/storage'
import toast from 'react-hot-toast'

const CARD = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 16,
  boxShadow: 'var(--shadow-card)',
  overflow: 'hidden',
}
const INFO_CARD = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 14,
  boxShadow: 'var(--shadow-card)',
}

const BLANK_PROP   = { buildingName: '', location: '', landlordName: '', landlordContact: '', contractStartDate: '', contractEndDate: '', annualRent: '', numberOfCheques: '', notes: '', currency: '' }
const BLANK_CHEQUE = { chequeNumber: '', amount: '', dueDate: '', bank: '', status: 'pending', notes: '', accountId: '' }

/* Document types with icon colours */
const DOC_TYPES = [
  { value: 'contract',    label: 'Contract',    color: '#5B6CFF' },
  { value: 'cheques',     label: 'Cheques',     color: '#F08C2E' },
  { value: 'receipt',     label: 'Receipt',     color: '#16A663' },
  { value: 'id_visa',     label: 'ID & Visa',   color: '#7C3AED' },
  { value: 'notice',      label: 'Notice',      color: '#E05656' },
  { value: 'maintenance', label: 'Maintenance', color: '#9B59B6' },
  { value: 'insurance',   label: 'Insurance',   color: '#3498DB' },
  { value: 'other',       label: 'Other',       color: '#95A5A6' },
]
const docTypeMap = Object.fromEntries(DOC_TYPES.map(t => [t.value, t]))

const RENTED_DOCS = [
  { key: 'contract', label: 'Contract', subFolder: 'contracts', field: 'contractUrl',  icon: FileText },
  { key: 'cheque',   label: 'Cheques',  subFolder: 'cheques',   field: 'chequeUrl',    icon: Receipt  },
]

export default function RentedPropertySection() {
  const [showPropForm, setShowPropForm]     = useState(false)
  const [editPropId, setEditPropId]         = useState(null)
  const [propForm, setPropForm]             = useState(BLANK_PROP)
  const [deletePropId, setDeletePropId]     = useState(null)
  const [saving, setSaving]                 = useState(false)
  const [showChequeForm, setShowChequeForm]   = useState(false)
  const [editChequeId, setEditChequeId]       = useState(null)
  const [selectedChequeId, setSelectedChequeId]   = useState(null)
  const [showDocForm, setShowDocForm]             = useState(false)
  const [docForm, setDocForm]                     = useState({ name: '', type: 'contract' })
  const [docUploading, setDocUploading]           = useState(false)
  const [chequeForm, setChequeForm]         = useState(BLANK_CHEQUE)
  const [docBusy, setDocBusy]               = useState(null)
  const [archiving, setArchiving]           = useState(false)
  const [showHistory, setShowHistory]       = useState(false)

  const { properties: allProperties, isLoading, addMutation, updateMutation, deleteMutation } = useRentedProperties()
  const { activeCurrency } = useApp()
  const calSync = useCalendarSync()
  const properties = allProperties.filter(p => normCurrency(p.currency) === activeCurrency)
  const prop = properties[0] || null
  const cur  = prop ? normCurrency(prop.currency) : activeCurrency

  const { cheques, addMutation: addCheque, updateMutation: updateCheque, deleteMutation: deleteCheque } = useRentedCheques(prop?.id || '')
  const { documents, addMutation: addDocMutation, deleteMutation: deleteDocMutation } = useRentedDocuments(prop?.id || '')
  const { accounts: allAccounts } = useBankAccounts()
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === cur)
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['bank_accounts'] })
  const { history: contractHistory, addMutation: addContractHistory } = useRentedContractHistory(prop?.id || '')

  const cleared   = cheques.filter(c => c.status === 'cleared').length
  const paid      = cheques.filter(c => c.status === 'cleared').reduce((s, c) => s + (Number(c.amount) || 0), 0)

  /* Contract progress */
  const startD = prop?.contractStartDate ? new Date(prop.contractStartDate) : null
  const endD   = prop?.contractEndDate   ? new Date(prop.contractEndDate)   : null
  const today  = new Date()
  const totalMs  = (startD && endD) ? endD - startD : 0
  const pct      = totalMs > 0 ? Math.min(100, Math.max(0, ((today - startD) / totalMs) * 100)) : 0
  const daysLeft = endD ? Math.max(0, Math.ceil((endD - today) / 86400000)) : null
  const daysColor = daysLeft === null ? 'var(--text-2)' : daysLeft > 90 ? 'var(--accent)' : daysLeft > 30 ? 'var(--warning)' : 'var(--danger)'
  /* Smart time display: ≥60d → months, ≥14d → weeks, else days */
  const daysDisplay = daysLeft === null ? { value: '—', unit: '' }
    : daysLeft === 0  ? { value: 'Expired', unit: '' }
    : daysLeft >= 60  ? { value: Math.floor(daysLeft / 30.44), unit: Math.floor(daysLeft / 30.44) === 1 ? 'Month' : 'Months' }
    : daysLeft >= 14  ? { value: Math.round(daysLeft / 7),     unit: Math.round(daysLeft / 7)     === 1 ? 'Week'  : 'Weeks'  }
    :                   { value: daysLeft,                       unit: daysLeft === 1               ? 'Day'   : 'Days'   }
  /* Extra day remainder when showing months */
  const remainingDaysAfterMonths = daysLeft !== null && daysLeft >= 60
    ? Math.round(daysLeft - Math.floor(daysLeft / 30.44) * 30.44) : 0
  const barGrad   = daysLeft === null ? 'var(--accent)'
                  : daysLeft > 90  ? 'linear-gradient(90deg,#5B6CFF,#6F53FF)'
                  : daysLeft > 30  ? 'linear-gradient(90deg,#F08C2E,#f5a623)'
                  : 'linear-gradient(90deg,#E05656,#f87171)'

  const openAddProp  = () => { setPropForm({ ...BLANK_PROP, currency: activeCurrency }); setEditPropId(null); setShowPropForm(true) }
  const openEditProp = (p) => {
    setPropForm({ buildingName: p.buildingName || '', location: p.location || '', landlordName: p.landlordName || '', landlordContact: p.landlordContact || '', contractStartDate: toDateInput(p.contractStartDate), contractEndDate: toDateInput(p.contractEndDate), annualRent: String(p.annualRent || ''), numberOfCheques: String(p.numberOfCheques || ''), notes: p.notes || '', currency: normCurrency(p.currency) })
    setEditPropId(p.id); setShowPropForm(true)
  }

  const handleSaveProp = async () => {
    if (!propForm.buildingName.trim()) return toast.error('Enter building name')
    setSaving(true)
    try {
      const data = { ...propForm, annualRent: Number(propForm.annualRent) || 0, numberOfCheques: Number(propForm.numberOfCheques) || 0, currency: normCurrency(propForm.currency || activeCurrency) }
      let propId = editPropId
      if (editPropId) { await updateMutation.mutateAsync({ id: editPropId, data }) }
      else { const ref = await addMutation.mutateAsync(data); propId = ref.id }
      const existing = editPropId ? properties.find(p2 => p2.id === editPropId)?.calendarEventId : null
      const eventId  = await calSync.sync({ type: 'rentedContract', title: `Rental contract expiry — ${data.buildingName}`, description: data.landlordName ? `Landlord: ${data.landlordName}` : '', dueDate: data.contractEndDate, existingEventId: existing })
      if (eventId !== undefined) await updateRentedProperty(propId, { calendarEventId: eventId ?? null })
      setShowPropForm(false)
      toast.success(editPropId ? 'Updated' : 'Property added')
    } catch (err) { console.error(err); toast.error('Failed') }
    finally { setSaving(false) }
  }

  const handleDeleteProp = async () => {
    try { await calSync.remove(prop?.calendarEventId); await deleteMutation.mutateAsync(deletePropId); setDeletePropId(null); toast.success('Removed') }
    catch (err) { console.error(err); toast.error('Failed') }
  }

  const openAddCheque  = () => { setChequeForm({ ...BLANK_CHEQUE, accountId: accounts.length === 1 ? accounts[0].id : '' }); setEditChequeId(null); setShowChequeForm(true) }
  const openEditCheque = (c) => { setChequeForm({ chequeNumber: c.chequeNumber || '', amount: String(c.amount), dueDate: toDateInput(c.dueDate), bank: c.bank || '', status: c.status || 'pending', notes: c.notes || '', accountId: c.accountId || '' }); setEditChequeId(c.id); setShowChequeForm(true) }

  const handleSaveCheque = async () => {
    const next  = { ...chequeForm, amount: Number(chequeForm.amount) || 0 }
    const label = `Rent cheque #${next.chequeNumber || ''}`.trim()
    try {
      let chequeId = editChequeId
      if (editChequeId) {
        const prev   = cheques.find(c => c.id === editChequeId)
        const posted = await reconcileChequePosting({ prev, next, incoming: false, sourceId: editChequeId, label })
        await updateCheque.mutateAsync({ id: editChequeId, data: { ...next, ...posted } })
      } else {
        const docRef = await addCheque.mutateAsync({ ...next, postedAmount: 0, postedAccountId: '' })
        chequeId = docRef.id
        const posted = await reconcileChequePosting({ prev: null, next, incoming: false, sourceId: docRef.id, label })
        if (posted.postedAmount) await updateCheque.mutateAsync({ id: docRef.id, data: posted })
      }
      const isFinished = next.status === 'cleared' || next.status === 'bounced'
      const existing   = editChequeId ? cheques.find(c => c.id === editChequeId)?.calendarEventId : null
      if (isFinished) {
        await calSync.remove(existing)
        if (prop) await updateRentedCheque(prop.id, chequeId, { calendarEventId: null })
      } else {
        const eventId = await calSync.sync({ type: 'cheque', title: `Rent cheque due — ${prop?.buildingName} #${next.chequeNumber}`, description: formatCurrency(next.amount, cur), dueDate: next.dueDate, existingEventId: existing })
        if (eventId !== undefined && prop) await updateRentedCheque(prop.id, chequeId, { calendarEventId: eventId ?? null })
      }
      refresh(); setShowChequeForm(false); setEditChequeId(null); toast.success('Saved')
    } catch (err) { console.error(err); toast.error('Failed to save') }
  }

  const handleDeleteCheque = async () => {
    const c = cheques.find(x => x.id === editChequeId)
    try {
      await calSync.remove(c?.calendarEventId)
      await reverseChequePosting({ cheque: c, incoming: false, sourceId: editChequeId, label: `Rent cheque #${c?.chequeNumber || ''}`.trim() })
      await deleteCheque.mutateAsync(editChequeId)
      refresh(); setShowChequeForm(false); setEditChequeId(null); toast.success('Deleted')
    } catch (err) { console.error(err); toast.error('Failed') }
  }

  const handleDocPick = async (doc, file) => {
    if (!prop) return
    setDocBusy(doc.key)
    try {
      const oldUrl = prop[doc.field]
      const { url } = await uploadPropertyFile('rented', prop.id, doc.subFolder, file)
      await updateMutation.mutateAsync({ id: prop.id, data: { [doc.field]: url } })
      if (oldUrl) deleteFileByUrl(oldUrl)
      toast.success('Uploaded')
    } catch (err) { console.error(err); toast.error('Failed') }
    finally { setDocBusy(null) }
  }
  const handleDocDelete = async (doc) => {
    if (!prop) return
    setDocBusy(doc.key)
    try { await deleteFileByUrl(prop[doc.field]); await updateMutation.mutateAsync({ id: prop.id, data: { [doc.field]: '' } }); toast.success('Removed') }
    catch (err) { console.error(err); toast.error('Failed') }
    finally { setDocBusy(null) }
  }

  /* Archive current contract period → saves everything → clears for renewal */
  const handleArchiveContract = async () => {
    if (!prop) return
    setArchiving(true)
    try {
      // 1. Snapshot current cheques
      const archivedCheques = cheques.map(c => ({
        chequeNumber: c.chequeNumber || '', amount: c.amount || 0,
        dueDate: c.dueDate || '', status: c.status || 'pending', bank: c.bank || '',
      }))

      // 2. Create contract history entry
      const historyRef = await addContractHistory.mutateAsync({
        contractStartDate: prop.contractStartDate || '',
        contractEndDate: prop.contractEndDate || '',
        annualRent: prop.annualRent || 0,
        numberOfCheques: prop.numberOfCheques || 0,
        contractUrl: prop.contractUrl || '',
        chequeUrl: prop.chequeUrl || '',
        landlordName: prop.landlordName || '',
        archivedCheques,
      })
      const historyId = historyRef.id

      // 3. Move documents to history sub-collection (keep Storage files)
      for (const doc of documents) {
        await addRentedContractHistoryDocument(prop.id, historyId, { name: doc.name, type: doc.type, url: doc.url })
        await deleteRentedDocument(prop.id, doc.id) // Firestore record only
      }

      // 4. Delete cheque Firestore records (bank postings already applied)
      for (const cheque of cheques) {
        await deleteRentedChequeRecord(prop.id, cheque.id)
      }

      // 5. Clear legacy document fields on property
      await updateMutation.mutateAsync({ id: prop.id, data: { contractUrl: '', chequeUrl: '' } })

      setArchiving(false)
      setShowHistory(true) // show history so user sees the archived record
      toast.success('Contract archived — update the property with new contract dates')
      openEditProp(prop) // open edit form for new contract dates
    } catch (err) { console.error(err); toast.error('Archive failed'); setArchiving(false) }
  }

  /* Upload a new document to the sub-collection */
  const handleDocUpload = async (file) => {
    if (!prop || !file || !docForm.name.trim()) return
    setDocUploading(true)
    try {
      const { url } = await uploadPropertyFile('rented', prop.id, 'documents', file)
      await addDocMutation.mutateAsync({ name: docForm.name.trim(), type: docForm.type, url })
      setShowDocForm(false)
      setDocForm({ name: '', type: 'contract' })
      toast.success('Document uploaded')
    } catch (err) { console.error(err); toast.error('Upload failed') }
    finally { setDocUploading(false) }
  }

  const handleDocRemove = async (document) => {
    try {
      await deleteFileByUrl(document.url)
      await deleteDocMutation.mutateAsync(document.id)
      toast.success('Removed')
    } catch (err) { console.error(err); toast.error('Failed') }
  }

  return (
    <>
      {!isLoading && !prop && (
        <EmptyState icon={<Home size={26} />} title="No rented home" description="Add the apartment you're renting to track contracts and payments" action={<Button onClick={openAddProp}>Add Property</Button>} />
      )}

      {prop && (
        <div className="space-y-5">

{/* Header removed — Edit/Remove live inside hero cards on both mobile and desktop */}

            {/* ══ MOBILE LAYOUT ══════════════════════════════════════════ */}
            <div className="md:hidden space-y-4">

              {/* Hero card — gradient placeholder (building photo would go here) */}
              <div style={{
                background: 'linear-gradient(135deg, #0f1d3a 0%, #1a2f5e 60%, #152347 100%)',
                borderRadius: 16, minHeight: 140,
                display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
                padding: '18px 18px', position: 'relative', overflow: 'hidden',
              }}>
                {/* Subtle radial accent */}
                <div style={{ position: 'absolute', inset: 0, backgroundImage: 'radial-gradient(circle at 75% 25%, rgba(91,108,255,0.2) 0%, transparent 55%)' }} />
                {/* Edit/Remove overlay — top-right of mobile hero */}
                <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 2, display: 'flex', gap: 6 }}>
                  <button onClick={() => openEditProp(prop)} style={{ width: 30, height: 30, borderRadius: 8, background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Pencil size={13} />
                  </button>
                  <button onClick={() => setDeletePropId(prop.id)} style={{ width: 30, height: 30, borderRadius: 8, background: 'rgba(224,86,86,0.25)', border: '1px solid rgba(224,86,86,0.3)', color: '#ffb3b3', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Trash2 size={13} />
                  </button>
                </div>
                <div style={{ position: 'relative', zIndex: 1 }}>
                  <span style={{ display: 'inline-block', background: 'var(--accent)', color: '#fff', fontSize: 9.5, fontWeight: 700, letterSpacing: '0.10em', padding: '3px 9px', borderRadius: 4, textTransform: 'uppercase', marginBottom: 8 }}>
                    Active Lease
                  </span>
                  <h2 style={{ margin: '0 0 5px', fontSize: 18, fontWeight: 800, color: '#fff', lineHeight: 1.25, letterSpacing: '-0.01em' }}>
                    {prop.buildingName}
                  </h2>
                  {(prop.location || prop.landlordName) && (
                    <p style={{ margin: 0, fontSize: 12, color: 'rgba(255,255,255,0.6)', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <MapPin size={11} /> {prop.location || prop.landlordName}
                    </p>
                  )}
                </div>
              </div>

              {/* Days Remaining card */}
              {daysLeft !== null && (
                <div style={{ ...CARD, padding: '16px 18px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 12 }}>
                    <div>
                      <p style={{ margin: '0 0 4px', fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Days Remaining</p>
                      <p style={{ margin: 0, lineHeight: 1.2 }}>
                        <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--accent)' }}>
                          {daysDisplay.value} {daysDisplay.unit}
                        </span>
                        {remainingDaysAfterMonths > 0 && (
                          <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-2)', marginLeft: 5 }}>
                            {remainingDaysAfterMonths} day{remainingDaysAfterMonths !== 1 ? 's' : ''}
                          </span>
                        )}
                      </p>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <p style={{ margin: '0 0 4px', fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Expiring On</p>
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--text-1)' }}>{formatDate(prop.contractEndDate)}</p>
                    </div>
                  </div>
                  <div style={{ height: 7, background: 'var(--surface-2)', borderRadius: 999, overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${pct}%`, background: barGrad, borderRadius: 999 }} />
                  </div>
                </div>
              )}

              {/* 2-col compact info: Annual Rent + Landlord */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                {/* Annual Rent */}
                <div style={{ ...INFO_CARD, padding: '14px 16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Annual Rent</p>
                    <CreditCard size={14} style={{ color: 'var(--text-3)', opacity: 0.35 }} strokeWidth={1.5} />
                  </div>
                  {/* Split display: small currency prefix + large number in accent blue */}
                  {prop.annualRent ? (
                    <p style={{ margin: '0 0 5px', lineHeight: 1 }}>
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--accent)', verticalAlign: 'top', marginTop: 3, display: 'inline-block' }}>
                        {cur === 'INR' ? '₹' : cur}{' '}
                      </span>
                      <span style={{ fontSize: 21, fontWeight: 800, color: 'var(--accent)', letterSpacing: '-0.03em' }}>
                        {Math.round(prop.annualRent).toLocaleString('en-US')}
                      </span>
                    </p>
                  ) : (
                    <p style={{ margin: '0 0 5px', fontSize: 15, color: 'var(--text-3)' }}>—</p>
                  )}
                  {/* Contract quick-access — fixes documents discoverability */}
                  {prop.contractUrl ? (
                    <a href={prop.contractUrl} target="_blank" rel="noopener noreferrer"
                       style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 600, color: 'var(--accent)', textDecoration: 'none', opacity: 0.8 }}>
                      <FileText size={10} /> View Contract
                    </a>
                  ) : (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 600, color: 'var(--text-3)', cursor: 'pointer' }}>
                      <input type="file" accept="application/pdf,image/*" style={{ display: 'none' }}
                        onChange={e => { if (e.target.files?.[0]) handleDocPick(RENTED_DOCS[0], e.target.files[0]) }} />
                      <FileText size={10} /> Add Contract
                    </label>
                  )}
                </div>
                {/* Landlord */}
                <div style={{ ...INFO_CARD, padding: '14px 16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Landlord</p>
                    <ShieldCheck size={14} style={{ color: 'var(--text-3)', opacity: 0.35 }} strokeWidth={1.5} />
                  </div>
                  <p style={{ margin: '0 0 3px', fontSize: 13, fontWeight: 700, color: 'var(--text-1)', lineHeight: 1.3 }}>
                    {prop.landlordName || 'No landlord'}
                  </p>
                  {prop.landlordContact && (
                    <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-3)', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Phone size={10} /> {prop.landlordContact}
                    </p>
                  )}
                </div>
              </div>

              {/* ── Cheque Stepper (Option A) ────────────────────────── */}
              {(() => {
                const sorted  = [...cheques].sort((a, b) => Number(a.chequeNumber || 0) - Number(b.chequeNumber || 0))
                const autoId  = sorted.find(c => c.status !== 'cleared' && c.status !== 'bounced')?.id || sorted[sorted.length - 1]?.id
                const activeId = selectedChequeId || autoId
                const sel      = sorted.find(c => c.id === activeId)

                const isCl = sel?.status === 'cleared'
                const isBo = sel?.status === 'bounced'
                const isDueSoon = !isCl && !isBo && sel?.dueDate && (new Date(sel.dueDate) - new Date()) / 86400000 <= 7
                const statusLabel = isCl ? 'Paid' : isBo ? 'Bounced' : isDueSoon ? 'Due Soon' : 'Pending'
                const statusColor = isCl ? 'var(--success)' : isBo ? 'var(--danger)' : isDueSoon ? 'var(--warning)' : 'var(--accent)'
                const detailBg    = isCl ? 'var(--success-bg)' : isBo ? 'var(--danger-bg)' : isDueSoon ? 'var(--warning-bg)' : 'var(--surface-2)'
                const detailBorder = isCl ? 'var(--success-border)' : isBo ? 'var(--danger-border)' : isDueSoon ? 'var(--warning-border)' : 'var(--border)'

                return (
                  /* Card with subtle blue-tinted gradient background */
                  <div style={{
                    background: 'linear-gradient(150deg, var(--surface) 0%, rgba(91,108,255,0.03) 100%)',
                    border: '1px solid var(--border)',
                    borderRadius: 20,
                    boxShadow: '0 4px 24px rgba(91,108,255,0.06), var(--shadow-card)',
                    overflow: 'hidden',
                  }}>

                    {/* Header — uppercase label matching Annual Rent / Landlord style */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid rgba(91,108,255,0.07)', background: 'rgba(91,108,255,0.02)' }}>
                      <div>
                        <p style={{ margin: '0 0 2px', fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Cheques</p>
                        {cheques.length > 0 && <p style={{ margin: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--text-1)' }}>{cleared} of {cheques.length} paid</p>}
                      </div>
                      {/* Outline Add button — de-emphasised, consistent with top edit/delete */}
                      <button onClick={openAddCheque} style={{
                        display: 'flex', alignItems: 'center', gap: 5,
                        height: 30, padding: '0 13px', borderRadius: 9,
                        fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                        background: 'transparent',
                        color: 'var(--accent)',
                        border: '1.5px solid rgba(91,108,255,0.3)',
                        boxShadow: 'none',
                      }}>
                        <Plus size={12} strokeWidth={2.5} /> Add
                      </button>
                    </div>

                    {cheques.length === 0 ? (
                      <button onClick={openAddCheque} style={{ display: 'block', width: '100%', padding: '24px 18px', color: 'var(--text-3)', fontSize: 13, cursor: 'pointer', background: 'none', border: 'none', fontFamily: 'inherit', textAlign: 'center' }}>
                        No cheques yet — tap Add
                      </button>
                    ) : (
                      <>
                        {/* Stepper circles + connectors */}
                        <div style={{ padding: '22px 22px 4px', display: 'flex', alignItems: 'center' }}>
                          {sorted.map((c, idx) => {
                            const cl = c.status === 'cleared'
                            const bo = c.status === 'bounced'
                            const isActive = c.id === activeId
                            /* connector: green→blue gradient at progress boundary */
                            const nextCl = idx < sorted.length - 1 && sorted[idx + 1]?.status === 'cleared'
                            const connBg = cl
                              ? (nextCl ? 'var(--success)' : 'linear-gradient(90deg, var(--success), var(--accent))')
                              : 'rgba(91,108,255,0.1)'
                            return (
                              <Fragment key={c.id}>
                                <button
                                  onClick={() => setSelectedChequeId(c.id)}
                                  style={{
                                    width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    cursor: 'pointer', border: 'none', fontFamily: 'inherit', fontWeight: 800, fontSize: 13,
                                    /* Softer green: outlined instead of solid fill */
                                    background: cl
                                      ? 'var(--success-bg)'
                                      : bo
                                        ? 'var(--danger-bg)'
                                        : isActive
                                          ? 'linear-gradient(135deg, #5B6CFF, #6F53FF)'
                                          : 'rgba(91,108,255,0.06)',
                                    border: cl
                                      ? '2px solid var(--success)'
                                      : bo
                                        ? '2px solid var(--danger)'
                                        : 'none',
                                    color: cl ? 'var(--success)' : bo ? 'var(--danger)' : isActive ? '#fff' : 'rgba(91,108,255,0.45)',
                                    boxShadow: isActive && !cl && !bo
                                      ? '0 0 0 4px rgba(91,108,255,0.12), 0 4px 14px rgba(91,108,255,0.4)'
                                      : 'none',
                                    transform: isActive ? 'scale(1.08)' : 'scale(1)',
                                    transition: 'all .25s cubic-bezier(0.34,1.56,0.64,1)',
                                  }}
                                >
                                  {cl ? <Check size={17} strokeWidth={2.5} /> : (c.chequeNumber || idx + 1)}
                                </button>
                                {idx < sorted.length - 1 && (
                                  <div style={{ flex: 1, height: 3, background: connBg, borderRadius: 999, margin: '0 3px', transition: 'background .4s' }} />
                                )}
                              </Fragment>
                            )
                          })}
                        </div>

                        {/* Month labels */}
                        <div style={{ padding: '4px 22px 16px', display: 'flex', alignItems: 'flex-start' }}>
                          {sorted.map((c, idx) => (
                            <Fragment key={c.id}>
                              <div style={{ width: 40, textAlign: 'center', flexShrink: 0 }}>
                                <p style={{ margin: 0, fontSize: 9.5, fontWeight: 700, color: c.id === activeId ? 'var(--accent)' : 'var(--text-3)', lineHeight: 1.3, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                  {c.dueDate ? new Date(c.dueDate).toLocaleDateString('en', { month: 'short' }) : '—'}
                                </p>
                              </div>
                              {idx < sorted.length - 1 && <div style={{ flex: 1 }} />}
                            </Fragment>
                          ))}
                        </div>

                        {/* Selected cheque detail — physical cheque style */}
                        {sel && (
                          <div style={{ margin: '0 14px 16px', borderRadius: 14, overflow: 'hidden', boxShadow: '0 4px 24px rgba(0,0,0,0.10), 0 1px 4px rgba(0,0,0,0.06)', transition: 'all .25s ease' }}>
                            <div style={{
                              /* Parchment paper — warm cream tinted by status */
                              background: isCl ? '#F0FFF6' : isBo ? '#FFF5F5' : '#FFFDF5',
                              padding: '14px 16px',
                              position: 'relative', overflow: 'hidden',
                              border: `1px solid ${isCl ? 'rgba(22,166,99,0.2)' : isBo ? 'rgba(224,86,86,0.15)' : 'rgba(0,0,0,0.08)'}`,
                              borderRadius: 14,
                            }}>
                              {/* Subtle ruling lines — characteristic cheque paper */}
                              <div style={{ position: 'absolute', inset: 0, backgroundImage: 'repeating-linear-gradient(to bottom, transparent, transparent 21px, rgba(0,0,0,0.025) 21px, rgba(0,0,0,0.025) 22px)', pointerEvents: 'none' }} />

                              {/* Row 1: Cheque number + rubber-stamp status */}
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10, position: 'relative', zIndex: 1 }}>
                                <div>
                                  <p style={{ margin: 0, fontSize: 9.5, fontWeight: 700, color: 'rgba(0,0,0,0.35)', textTransform: 'uppercase', letterSpacing: '0.12em', fontFamily: 'monospace' }}>
                                    CHQ NO. {String(sel.chequeNumber || '').padStart(4, '0')}
                                  </p>
                                  {sel.bank && (
                                    <p style={{ margin: '2px 0 0', fontSize: 10.5, color: 'rgba(0,0,0,0.4)', fontFamily: 'monospace', letterSpacing: '0.04em' }}>
                                      {sel.bank}
                                    </p>
                                  )}
                                </div>
                                {/* Rubber stamp — slightly rotated */}
                                <span style={{
                                  fontSize: 9.5, fontWeight: 800, letterSpacing: '0.12em',
                                  color: statusColor,
                                  border: `2px solid ${statusColor}`,
                                  padding: '3px 9px', borderRadius: 4,
                                  textTransform: 'uppercase',
                                  transform: 'rotate(-3deg)',
                                  display: 'inline-block', flexShrink: 0,
                                  opacity: isCl ? 0.9 : 0.8,
                                }}>
                                  {isCl ? '✓ PAID' : isBo ? '✗ RETURNED' : statusLabel}
                                </span>
                              </div>

                              {/* Divider rule */}
                              <div style={{ height: '1px', background: 'rgba(0,0,0,0.08)', margin: '0 0 12px', position: 'relative', zIndex: 1 }} />

                              {/* Amount */}
                              <div style={{ position: 'relative', zIndex: 1, marginBottom: 12 }}>
                                <p style={{ margin: '0 0 2px', fontSize: 9, fontWeight: 700, color: 'rgba(0,0,0,0.28)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Amount</p>
                                <p style={{ margin: 0, fontSize: 24, fontWeight: 800, color: 'rgba(0,0,0,0.82)', letterSpacing: '-0.01em' }}>
                                  {formatCurrencySmart(sel.amount, cur)}
                                </p>
                              </div>

                              {/* Divider rule */}
                              <div style={{ height: '1px', background: 'rgba(0,0,0,0.06)', margin: '0 0 10px', position: 'relative', zIndex: 1 }} />

                              {/* Row 3: Due date + Edit */}
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'relative', zIndex: 1 }}>
                                <div>
                                  <p style={{ margin: '0 0 2px', fontSize: 9, fontWeight: 700, color: 'rgba(0,0,0,0.28)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Due Date</p>
                                  <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'rgba(0,0,0,0.65)', fontFamily: 'monospace', letterSpacing: '0.02em' }}>
                                    {formatDate(sel.dueDate) || '—'}
                                  </p>
                                </div>
                                <button onClick={() => openEditCheque(sel)} style={{
                                  display: 'flex', alignItems: 'center', gap: 5,
                                  fontSize: 11.5, fontWeight: 600,
                                  color: 'rgba(0,0,0,0.45)',
                                  background: 'rgba(0,0,0,0.05)',
                                  border: '1px solid rgba(0,0,0,0.1)',
                                  padding: '5px 12px', borderRadius: 6,
                                  cursor: 'pointer', fontFamily: 'inherit',
                                }}>
                                  <Pencil size={11} /> Edit
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
              })()}

              {/* Documents — mobile compact list */}
              <DocumentsHub
                documents={documents}
                onAdd={() => setShowDocForm(true)}
                onDelete={handleDocRemove}
                compact
              />

              {/* Archive & Renew — mobile */}
              <button onClick={handleArchiveContract} disabled={archiving}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '12px', borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-card)', color: 'var(--accent)', fontSize: 13.5, fontWeight: 700, cursor: archiving ? 'not-allowed' : 'pointer', opacity: archiving ? 0.6 : 1, fontFamily: 'inherit' }}
                className="hover:bg-[var(--accent-light)] transition-colors">
                ↻ {archiving ? 'Archiving…' : 'Archive & Renew Contract'}
              </button>

              {/* Contract History — mobile collapsible */}
              {contractHistory.length > 0 && (
                <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
                  <button onClick={() => setShowHistory(v => !v)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '13px 16px', width: '100%', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <FileText size={14} color="var(--text-3)" strokeWidth={1.8} />
                      <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Contract History</span>
                    </div>
                    {showHistory ? <ChevronUp size={14} color="var(--text-3)" /> : <ChevronDown size={14} color="var(--text-3)" />}
                  </button>
                  {showHistory && contractHistory.map((h, idx) => (
                    <ContractHistoryEntry key={h.id} entry={h} propId={prop.id} currency={cur} isLast={idx === contractHistory.length - 1} />
                  ))}
                </div>
              )}
            </div>

            {/* ══ DESKTOP LAYOUT ══════════════════════════════════════════ */}
            <div className="hidden md:block space-y-5">

            {/* ── A. Hero section: gradient left + dark lease progress right ── */}
            <div className="grid gap-5" style={{ gridTemplateColumns: '3fr 2fr' }}>

              {/* Left: gradient property card */}
              <div style={{
                background: 'linear-gradient(135deg, #0f1d3a 0%, #1a3060 55%, #152850 100%)',
                borderRadius: 16, minHeight: 190, padding: '22px 28px',
                display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
                position: 'relative', overflow: 'hidden',
              }}>
                <div style={{ position: 'absolute', inset: 0, backgroundImage: 'radial-gradient(circle at 80% 25%, rgba(91,108,255,0.22) 0%, transparent 60%)' }} />
                {/* Desktop Edit/Remove overlay — top-right of hero */}
                <div className="hidden md:flex absolute gap-2" style={{ top: 20, right: 24, zIndex: 2 }}>
                  <button onClick={() => openEditProp(prop)}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, height: 34, padding: '0 12px', borderRadius: 9, background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', backdropFilter: 'blur(8px)' }}
                    className="hover:bg-white/25 transition-all">
                    <Pencil size={13} /> Edit
                  </button>
                  <button onClick={() => setDeletePropId(prop.id)}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, height: 34, padding: '0 12px', borderRadius: 9, background: 'rgba(224,86,86,0.25)', border: '1px solid rgba(224,86,86,0.3)', color: '#ffb3b3', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', backdropFilter: 'blur(8px)' }}
                    className="hover:bg-red-500/40 transition-all">
                    <Trash2 size={13} /> Remove
                  </button>
                </div>
                <div style={{ position: 'relative', zIndex: 1 }}>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'var(--success)', color: '#fff', fontSize: 10, fontWeight: 700, letterSpacing: '0.09em', padding: '4px 10px', borderRadius: 999, textTransform: 'uppercase' }}>
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#fff' }} /> Active Lease
                    </span>
                    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.07em', padding: '4px 10px', borderRadius: 999, background: 'rgba(255,255,255,0.15)', color: 'rgba(255,255,255,0.9)', textTransform: 'uppercase' }}>
                      Your Home
                    </span>
                  </div>
                  <h2 style={{ margin: '0 0 8px', fontSize: 26, fontWeight: 800, color: '#fff', lineHeight: 1.25, letterSpacing: '-0.02em' }}>
                    {prop.buildingName}
                  </h2>
                  {(prop.location || prop.landlordName) && (
                    <p style={{ margin: 0, fontSize: 13, color: 'rgba(255,255,255,0.55)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <MapPin size={13} /> {prop.location || prop.landlordName}
                    </p>
                  )}
                </div>
              </div>

              {/* Right: dark LEASE PROGRESS card */}
              <div style={{
                background: '#0f1d3a', borderRadius: 16, minHeight: 190,
                padding: '22px 28px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <p style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', letterSpacing: '0.12em' }}>Lease Progress</p>
                  <CalendarDays size={18} color="rgba(255,255,255,0.35)" strokeWidth={1.5} />
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 46, fontWeight: 900, color: '#fff', letterSpacing: '-0.04em', lineHeight: 1 }}>
                      {daysDisplay.value}
                    </span>
                    <span style={{ fontSize: 18, fontWeight: 600, color: 'rgba(255,255,255,0.6)', marginBottom: 6 }}>{daysDisplay.unit}</span>
                  </div>
                  {remainingDaysAfterMonths > 0 && (
                    <p style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 600, color: 'rgba(255,255,255,0.5)' }}>
                      + {remainingDaysAfterMonths} day{remainingDaysAfterMonths !== 1 ? 's' : ''}
                    </p>
                  )}
                  <p style={{ margin: 0, fontSize: 13, color: 'rgba(255,255,255,0.45)' }}>Remaining in contract</p>
                </div>
                <div>
                  <div style={{ height: 6, background: 'rgba(255,255,255,0.12)', borderRadius: 999, overflow: 'hidden', marginBottom: 10 }}>
                    <div style={{ height: '100%', width: `${pct}%`, background: 'linear-gradient(90deg,#5B6CFF,#818CF8)', borderRadius: 999, transition: 'width .6s ease' }} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 16 }}>
                    <span>Started {formatDate(prop.contractStartDate)}</span>
                    <span>Expiring {formatDate(prop.contractEndDate)}</span>
                  </div>
                  {/* Contract actions */}
                  <div style={{ display: 'flex', gap: 8 }}>
                    {/* View contract */}
                    {(() => {
                      const contractUrl = documents.find(d => d.type === 'contract')?.url || prop.contractUrl
                      return contractUrl ? (
                        <a href={contractUrl} target="_blank" rel="noopener noreferrer"
                           style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0', borderRadius: 10, background: 'rgba(255,255,255,0.1)', color: '#fff', fontSize: 13, fontWeight: 600, textDecoration: 'none' }}
                           className="hover:bg-white/20">
                          <FileText size={13} /> View Contract
                        </a>
                      ) : (
                        <button onClick={() => setShowDocForm(true)}
                          style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0', borderRadius: 10, background: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600, cursor: 'pointer', border: 'none', fontFamily: 'inherit' }}>
                          <Upload size={13} /> Upload Contract
                        </button>
                      )
                    })()}
                    {/* Archive & Renew */}
                    <button onClick={handleArchiveContract} disabled={archiving}
                      title="Archive current contract and start fresh for renewal"
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '9px 14px', borderRadius: 10, background: 'rgba(91,108,255,0.25)', border: '1px solid rgba(91,108,255,0.4)', color: '#fff', fontSize: 12.5, fontWeight: 600, cursor: archiving ? 'not-allowed' : 'pointer', opacity: archiving ? 0.6 : 1, fontFamily: 'inherit', whiteSpace: 'nowrap' }}
                      className="hover:bg-[rgba(91,108,255,0.4)] transition-all">
                      {archiving ? '…' : '↻ Renew'}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* ── B. Three info cards: Landlord | Annual Rent | Documents Hub ── */}
            <div className="grid grid-cols-3 gap-4">

              {/* Landlord */}
              <div style={{ ...INFO_CARD, padding: '22px 24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
                  <div style={{ width: 42, height: 42, borderRadius: '50%', background: 'rgba(91,108,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <User size={20} color="var(--accent)" strokeWidth={1.6} />
                  </div>
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Landlord</span>
                </div>
                {prop.landlordName ? (
                  <>
                    <p style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: 'var(--text-1)', lineHeight: 1.3 }}>{prop.landlordName}</p>
                    {prop.landlordContact && (
                      <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 5 }}>
                        <Phone size={12} /> {prop.landlordContact}
                      </p>
                    )}
                  </>
                ) : (
                  <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--text-3)' }}>No landlord info</p>
                )}
                <button onClick={() => openEditProp(prop)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0', borderRadius: 9, background: 'var(--surface-2)', border: 'none', color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', width: '100%' }} className="hover:bg-[var(--accent-light)] transition-colors">
                  <Pencil size={13} /> Edit Details
                </button>
              </div>

              {/* Annual Rent */}
              <div style={{ ...INFO_CARD, padding: '22px 24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
                  <div style={{ width: 42, height: 42, borderRadius: '50%', background: 'rgba(224,86,86,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <CreditCard size={20} color="var(--danger)" strokeWidth={1.6} />
                  </div>
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Annual Rent</span>
                </div>
                <p style={{ margin: '0 0 8px', fontSize: 24, fontWeight: 800, color: 'var(--accent)', letterSpacing: '-0.025em' }}>
                  {prop.annualRent ? formatCurrencySmart(prop.annualRent, cur) : '—'}
                </p>
                {(() => {
                  const next = [...cheques].filter(c => c.status === 'pending').sort((a, b) => new Date(a.dueDate || 0) - new Date(b.dueDate || 0))[0]
                  return next ? (
                    <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 600, color: 'var(--accent)' }}>
                      Next: {formatDate(next.dueDate)}
                    </p>
                  ) : null
                })()}
                {cheques.length > 0 && (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--text-3)', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent)', display: 'inline-block' }} />
                    {cheques.length} Cheques Plan
                  </p>
                )}
              </div>

              {/* Documents Hub — dynamic multi-doc */}
              <DocumentsHub
                documents={documents}
                onAdd={() => setShowDocForm(true)}
                onDelete={handleDocRemove}
              />
            </div>

            {/* ── C. Cheques — modern redesign ───────────────────────────── */}
            {(() => {
              const sorted   = [...cheques].sort((a, b) => Number(a.chequeNumber || 0) - Number(b.chequeNumber || 0))
              const paidAmt  = cheques.filter(c => c.status === 'cleared').reduce((s, c) => s + (Number(c.amount) || 0), 0)
              const totalAmt = cheques.reduce((s, c) => s + (Number(c.amount) || 0), 0)
              return (
                <div style={{ ...CARD, overflow: 'hidden' }}>
                  {/* Header */}
                  <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--text-1)' }}>Cheques</h3>
                      {cheques.length > 0 && (
                        <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-3)' }}>
                          {cleared} of {cheques.length} paid · {formatCurrencySmart(paidAmt, cur)} of {formatCurrencySmart(totalAmt, cur)}
                        </p>
                      )}
                    </div>
                    <button onClick={openAddCheque} style={{ display: 'flex', alignItems: 'center', gap: 5, height: 36, padding: '0 16px', borderRadius: 10, fontSize: 13, fontWeight: 600, background: 'var(--accent)', color: '#fff', border: 'none', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }}>
                      <Plus size={14} strokeWidth={2.5} /> Add Cheque
                    </button>
                  </div>

                  {/* Progress track */}
                  {cheques.length > 0 && (
                    <div style={{ padding: '10px 24px', background: 'var(--surface-2)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 3 }}>
                      {sorted.map((c, i) => {
                        const isCl = c.status === 'cleared'
                        const isBo = c.status === 'bounced'
                        return (
                          <div key={c.id} style={{ flex: 1, height: 5, borderRadius: 999, background: isCl ? 'var(--success)' : isBo ? 'var(--danger)' : i === cleared ? 'var(--accent)' : 'var(--border)', transition: 'background .3s' }} title={`CHQ #${c.chequeNumber} · ${c.status}`} />
                        )
                      })}
                    </div>
                  )}

                  {/* Cheque list */}
                  <div style={{ padding: '8px 0' }}>
                    {cheques.length === 0 ? (
                      <button onClick={openAddCheque} style={{ display: 'block', width: '100%', padding: '28px 24px', color: 'var(--text-3)', fontSize: 13.5, cursor: 'pointer', background: 'none', border: 'none', fontFamily: 'inherit', textAlign: 'center' }}>
                        No cheques yet — click Add Cheque to get started
                      </button>
                    ) : (
                      sorted.map((c, idx) => {
                        const isCleared = c.status === 'cleared'
                        const isBounced = c.status === 'bounced'
                        const isDueSoon = !isCleared && !isBounced && c.dueDate && (new Date(c.dueDate) - new Date()) / 86400000 <= 7
                        const statusLabel = isCleared ? 'Paid' : isBounced ? 'Bounced' : isDueSoon ? 'Due Soon' : 'Pending'
                        const statusColor = isCleared ? 'var(--success)' : isBounced ? 'var(--danger)' : isDueSoon ? 'var(--warning)' : 'var(--text-3)'
                        const barColor   = isCleared ? 'var(--success)' : isBounced ? 'var(--danger)' : isDueSoon ? 'var(--warning)' : 'var(--border)'
                        return (
                          <button key={c.id} onClick={() => openEditCheque(c)}
                            style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 24px', width: '100%', background: 'none', border: 'none', borderBottom: idx < sorted.length - 1 ? '1px solid var(--rowline)' : 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', transition: 'background .15s', position: 'relative' }}
                            className="hover:bg-[var(--surface-2)]"
                          >
                            {/* Status bar */}
                            <div style={{ width: 3, alignSelf: 'stretch', borderRadius: 999, background: barColor, flexShrink: 0, minHeight: 40 }} />
                            {/* Cheque number circle */}
                            <div style={{ width: 38, height: 38, borderRadius: '50%', background: isCleared ? 'var(--success-bg)' : isBounced ? 'var(--danger-bg)' : 'var(--surface-2)', border: `1.5px solid ${isCleared ? 'var(--success-border)' : isBounced ? 'var(--danger-border)' : 'var(--border)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 13, color: isCleared ? 'var(--success)' : isBounced ? 'var(--danger)' : 'var(--text-2)', flexShrink: 0 }}>
                              {isCleared ? <Check size={16} strokeWidth={2.5} /> : (c.chequeNumber || '?')}
                            </div>
                            {/* Main info */}
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <p style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 2 }}>
                                Cheque #{c.chequeNumber || '?'} · {c.bank || 'No bank'}
                              </p>
                              <p style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--text-1)', letterSpacing: '-0.01em' }}>
                                {formatCurrencySmart(c.amount, cur)}
                              </p>
                            </div>
                            {/* Date + status */}
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <p style={{ margin: '0 0 4px', fontSize: 12.5, fontWeight: 600, color: statusColor }}>
                                {statusLabel}
                              </p>
                              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-3)' }}>
                                {formatDate(c.dueDate) || '—'}
                              </p>
                            </div>
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
              )
            })()}

            {/* Contract History — archive of past rental periods */}
            {contractHistory.length > 0 && (
              <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
                <button onClick={() => setShowHistory(v => !v)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', width: '100%', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
                  <div>
                    <p style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Contract History</p>
                    <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-3)' }}>{contractHistory.length} archived period{contractHistory.length !== 1 ? 's' : ''}</p>
                  </div>
                  {showHistory ? <ChevronUp size={15} color="var(--text-3)" /> : <ChevronDown size={15} color="var(--text-3)" />}
                </button>
                {showHistory && contractHistory.map((h, idx) => (
                  <ContractHistoryEntry key={h.id} entry={h} propId={prop.id} currency={cur} isLast={idx === contractHistory.length - 1} />
                ))}
              </div>
            )}
            </div>{/* close hidden md:block desktop wrapper */}
        </div>
      )}

      {/* Modals */}
      <Modal open={showPropForm} onClose={() => setShowPropForm(false)} title={editPropId ? 'Edit Property' : 'Add Rented Property'}>
        <div className="space-y-4">
          <Input label="Building Name" value={propForm.buildingName} onChange={e => setPropForm(f => ({ ...f, buildingName: e.target.value }))} />
          <Input label="Location" value={propForm.location} onChange={e => setPropForm(f => ({ ...f, location: e.target.value }))} placeholder="e.g. Sheikh Zayed Road, Dubai, UAE" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Landlord Name"    value={propForm.landlordName}    onChange={e => setPropForm(f => ({ ...f, landlordName: e.target.value }))} />
            <Input label="Landlord Contact" value={propForm.landlordContact} onChange={e => setPropForm(f => ({ ...f, landlordContact: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Contract Start" type="date" value={propForm.contractStartDate} onChange={e => setPropForm(f => ({ ...f, contractStartDate: e.target.value }))} />
            <Input label="Contract End"   type="date" value={propForm.contractEndDate}   onChange={e => setPropForm(f => ({ ...f, contractEndDate: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={`Annual Rent (${propForm.currency || activeCurrency})`} type="number" value={propForm.annualRent}       onChange={e => setPropForm(f => ({ ...f, annualRent: e.target.value }))} />
            <Input label="# Cheques"                                               type="number" value={propForm.numberOfCheques} onChange={e => setPropForm(f => ({ ...f, numberOfCheques: e.target.value }))} />
          </div>
          <Select label="Currency" value={propForm.currency || activeCurrency} onChange={e => setPropForm(f => ({ ...f, currency: e.target.value }))}>
            {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
          </Select>
          <Textarea label="Notes" value={propForm.notes} onChange={e => setPropForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setShowPropForm(false)} className="flex-1">Cancel</Button>
            <Button onClick={handleSaveProp} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={showChequeForm} onClose={() => { setShowChequeForm(false); setEditChequeId(null) }} title={editChequeId ? 'Edit Cheque' : 'Add Cheque'}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Cheque #" value={chequeForm.chequeNumber} onChange={e => setChequeForm(f => ({ ...f, chequeNumber: e.target.value }))} />
            <Input label={`Amount (${cur})`} type="number" value={chequeForm.amount} onChange={e => setChequeForm(f => ({ ...f, amount: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Due Date" type="date" value={chequeForm.dueDate} onChange={e => setChequeForm(f => ({ ...f, dueDate: e.target.value }))} />
            <Input label="Bank" value={chequeForm.bank} onChange={e => setChequeForm(f => ({ ...f, bank: e.target.value }))} />
          </div>
          <Select label="Status" value={chequeForm.status} onChange={e => setChequeForm(f => ({ ...f, status: e.target.value }))}>
            <option value="pending">Pending</option>
            <option value="cleared">Cleared</option>
            <option value="bounced">Bounced</option>
          </Select>
          {accounts.length > 0 && (
            <Select label="Paid from account (when cleared)" hint="Amount is deducted when cleared, reversed if un-cleared or deleted." value={chequeForm.accountId || ''} onChange={e => setChequeForm(f => ({ ...f, accountId: e.target.value }))}>
              <option value="">— Don't touch any balance —</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.bankName}{a.accountType ? ` · ${a.accountType}` : ''}</option>)}
            </Select>
          )}
          <div className="flex gap-3">
            {editChequeId && <Button variant="destructive" onClick={handleDeleteCheque} className="flex-1">Delete</Button>}
            <Button onClick={handleSaveCheque} className="flex-1">Save</Button>
          </div>
        </div>
      </Modal>

      <ConfirmModal open={!!deletePropId} onClose={() => setDeletePropId(null)} onConfirm={handleDeleteProp} title="Delete Property?" loading={deleteMutation.isPending} />

      {/* ── Upload Document Modal ─────────────────────────────────────── */}
      <Modal open={showDocForm} onClose={() => { setShowDocForm(false); setDocForm({ name: '', type: 'contract' }) }} title="Upload Document">
        <div className="space-y-4">
          <Input
            label="Document Name"
            value={docForm.name}
            onChange={e => setDocForm(f => ({ ...f, name: e.target.value }))}
            placeholder="e.g. Lease Contract 2026, Jan Receipt…"
          />
          <Select label="Document Type" value={docForm.type} onChange={e => setDocForm(f => ({ ...f, type: e.target.value }))}>
            {DOC_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </Select>
          <div>
            <label className="block text-[13px] font-semibold text-[var(--text-1)] mb-1.5">File</label>
            <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '20px', border: '1.5px dashed var(--border)', borderRadius: 12, cursor: 'pointer', background: 'var(--surface-2)' }} className="hover:border-[var(--accent)] hover:bg-[var(--accent-light)] transition-all">
              <input type="file" accept="application/pdf,image/*" style={{ display: 'none' }}
                onChange={e => { if (e.target.files?.[0]) handleDocUpload(e.target.files[0]) }} disabled={!docForm.name.trim() || docUploading} />
              <Upload size={20} color="var(--text-3)" />
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-3)' }}>
                {docUploading ? 'Uploading…' : !docForm.name.trim() ? 'Enter a name first' : 'Choose file to upload'}
              </span>
            </label>
          </div>
          <Button variant="secondary" onClick={() => { setShowDocForm(false); setDocForm({ name: '', type: 'contract' }) }} className="w-full">
            Cancel
          </Button>
        </div>
      </Modal>
    </>
  )
}

/* ── Documents Hub component ─────────────────────────────────────────────── */
function DocumentsHub({ documents, onAdd, onDelete, compact = false }) {
  const CARD_STYLE = {
    background: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: compact ? 14 : 14,
    boxShadow: 'var(--shadow-card)',
    overflow: 'hidden',
  }

  return (
    <div style={CARD_STYLE}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: compact ? '12px 16px' : '16px 20px', borderBottom: documents.length > 0 ? '1px solid var(--rowline)' : 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 8 : 12 }}>
          {!compact && (
            <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'rgba(22,166,99,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <FileText size={18} color="var(--success)" strokeWidth={1.6} />
            </div>
          )}
          <div>
            <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Documents</p>
            {documents.length > 0 && <p style={{ margin: '1px 0 0', fontSize: compact ? 11 : 12, color: 'var(--text-3)' }}>{documents.length} file{documents.length !== 1 ? 's' : ''}</p>}
          </div>
        </div>
        <button onClick={onAdd} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--accent)', background: 'transparent', border: '1.5px solid rgba(91,108,255,0.3)', padding: '5px 11px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit' }}>
          <Plus size={12} strokeWidth={2.5} /> Upload
        </button>
      </div>

      {/* Document list */}
      {documents.length === 0 ? (
        <button onClick={onAdd} style={{ display: 'block', width: '100%', padding: compact ? '16px' : '20px', color: 'var(--text-3)', fontSize: 12.5, cursor: 'pointer', background: 'none', border: 'none', fontFamily: 'inherit', textAlign: 'center' }}>
          No documents yet — tap Upload to add one
        </button>
      ) : (
        <div>
          {documents.map((document, idx) => {
            const typeInfo = docTypeMap[document.type] || docTypeMap['other']
            const date = document.createdAt?.toDate ? document.createdAt.toDate() : null
            return (
              <div key={document.id} className="group"
                style={{ display: 'flex', alignItems: 'center', gap: 12, padding: compact ? '10px 16px' : '12px 20px', borderBottom: idx < documents.length - 1 ? '1px solid var(--rowline)' : 'none' }}>
                {/* Type colour chip */}
                <div style={{ width: 36, height: 36, borderRadius: 10, background: `${typeInfo.color}12`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <FileText size={16} color={typeInfo.color} strokeWidth={1.8} />
                </div>
                {/* Name + type */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{document.name}</p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: typeInfo.color, background: `${typeInfo.color}12`, padding: '1px 7px', borderRadius: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      {typeInfo.label}
                    </span>
                    {date && (
                      <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>
                        {date.toLocaleDateString('en', { day: 'numeric', month: 'short', year: '2-digit' })}
                      </span>
                    )}
                  </div>
                </div>
                {/* Actions */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                  <a href={document.url} target="_blank" rel="noopener noreferrer"
                    style={{ width: 30, height: 30, borderRadius: '50%', background: 'rgba(91,108,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)' }}>
                    <ExternalLink size={13} />
                  </a>
                  <button onClick={() => onDelete(document)}
                    style={{ width: 30, height: 30, borderRadius: '50%', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)' }}
                    className="md:opacity-0 md:group-hover:opacity-100 transition-opacity hover:text-[var(--danger)] hover:bg-[var(--danger-bg)]">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ── Contract History Entry ──────────────────────────────────────────────── */
function ContractHistoryEntry({ entry, propId, currency, isLast }) {
  const [showDocs, setShowDocs] = useState(false)
  const { documents } = useRentedContractHistoryDocuments(propId, entry.id)

  const received = (entry.archivedCheques || []).filter(c => c.status === 'cleared')
  const totalReceived = received.reduce((s, c) => s + (Number(c.amount) || 0), 0)
  const allDocs = [
    ...(documents || []),
    ...(entry.contractUrl ? [{ id: 'legacy-contract', name: 'Lease Contract', type: 'contract', url: entry.contractUrl, legacy: true }] : []),
    ...(entry.chequeUrl   ? [{ id: 'legacy-cheque',   name: 'Cheque Images',  type: 'cheques',  url: entry.chequeUrl,   legacy: true }] : []),
  ]

  return (
    <div style={{ borderTop: '1px solid var(--rowline)', padding: '14px 20px', background: isLast ? 'transparent' : 'transparent' }}>
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <div>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--text-1)' }}>
            {formatDate(entry.contractStartDate)} → {formatDate(entry.contractEndDate)}
          </p>
          <p style={{ margin: '3px 0 0', fontSize: 11.5, color: 'var(--text-3)' }}>
            {entry.annualRent ? `${formatCurrencySmart(entry.annualRent, currency)}/yr` : '—'}
            {entry.archivedCheques?.length > 0 && ` · ${entry.archivedCheques.length} cheques`}
          </p>
          {totalReceived > 0 && (
            <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--danger)', fontWeight: 600 }}>
              Paid: −{formatCurrencySmart(totalReceived, currency)} ({received.length}/{entry.archivedCheques?.length} cleared)
            </p>
          )}
        </div>
        {entry.archivedAt && (
          <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', flexShrink: 0 }}>
            {new Date(entry.archivedAt?.toDate ? entry.archivedAt.toDate() : entry.archivedAt).toLocaleDateString('en', { month: 'short', year: 'numeric' })}
          </span>
        )}
      </div>

      {/* Documents chip */}
      <button onClick={() => setShowDocs(v => !v)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--border)', background: allDocs.length > 0 ? 'var(--accent-light)' : 'var(--surface-2)', color: allDocs.length > 0 ? 'var(--accent)' : 'var(--text-3)', cursor: 'pointer', fontFamily: 'inherit', transition: 'all .15s' }}>
        <FileText size={12} />
        {allDocs.length > 0 ? `${allDocs.length} Document${allDocs.length !== 1 ? 's' : ''}` : 'No Documents'}
      </button>

      {/* Documents popup */}
      {showDocs && allDocs.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {allDocs.map(doc => {
            const DOC_COLORS = { contract: '#5B6CFF', cheques: '#F08C2E', receipt: '#16A663', notice: '#E05656', maintenance: '#9B59B6', insurance: '#3498DB', other: '#95A5A6' }
            const color = DOC_COLORS[doc.type] || '#95A5A6'
            return (
              <div key={doc.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                <div style={{ width: 30, height: 30, borderRadius: 8, background: `${color}12`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <FileText size={14} color={color} strokeWidth={1.8} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doc.name}</p>
                  <span style={{ fontSize: 9.5, fontWeight: 700, color, background: `${color}12`, padding: '1px 6px', borderRadius: 3, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{doc.type}</span>
                </div>
                <a href={doc.url} target="_blank" rel="noopener noreferrer" style={{ width: 28, height: 28, borderRadius: '50%', background: 'rgba(91,108,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)', flexShrink: 0 }}>
                  <ExternalLink size={12} />
                </a>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

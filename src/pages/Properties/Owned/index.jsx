import { useState, Fragment } from 'react'
import { useQueryClient as useQC } from '@tanstack/react-query'
import { uploadPropertyFile, deleteFileByUrl } from '@/services/storage'
import {
  Plus, Pencil, Trash2, FileText, Receipt, ChevronDown, ChevronUp,
  UserX, Building2, Users, CalendarDays, Banknote, Phone, Check, CreditCard,
  ExternalLink, Upload, MapPin, Wrench, RefreshCw,
} from 'lucide-react'
import { DocSlot } from '@/components/shared/DocSlot'
import { Button } from '@/components/ui/Button'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { EmptyState } from '@/components/shared/EmptyState'
import { useOwnedProperties, useOwnedCheques, useMaintenanceFees, useTenantHistory, useOwnedDocuments, useOwnedHistoryDocuments } from '@/hooks/useProperties'
import { addOwnedHistoryDocument, deleteOwnedChequeRecord, deleteOwnedDocument, adjustAccountBalance } from '@/services/firestore'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useApp } from '@/context/AppContext'
import { useCalendarSync } from '@/hooks/useCalendarSync'
import { updateOwnedProperty, updateOwnedCheque } from '@/services/firestore'
import { reconcileChequePosting, reverseChequePosting } from '@/utils/chequePosting'
import { formatCurrency, formatCurrencySmart } from '@/utils/currencyFormatter'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { formatDate, toDateInput } from '@/utils/dateHelpers'
import toast from 'react-hot-toast'
import { cn } from '@/utils/cn'
import { AccountPicker } from '@/components/shared/AccountPicker'

/* ── Design tokens ───────────────────────────────────────────────────────── */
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

const BLANK_PROP   = { buildingName: '', roomNumber: '', location: '', tenantName: '', tenantContact: '', contractStartDate: '', contractEndDate: '', annualRent: '', numberOfCheques: '', loanBank: '', loanEMI: '', loanBalance: '', notes: '', currency: '' }
const BLANK_CHEQUE = { chequeNumber: '', amount: '', dueDate: '', bank: '', status: 'pending', notes: '', accountId: '' }

const DOC_TYPES = [
  { value: 'contract',    label: 'Contract',    color: '#5B6CFF' },
  { value: 'cheques',     label: 'Cheques',     color: '#F08C2E' },
  { value: 'receipt',     label: 'Receipt',     color: '#16A663' },
  { value: 'id_visa',     label: 'ID & Visa',   color: '#7C3AED' },
  { value: 'notice',      label: 'Notice',      color: '#E05656' },
  { value: 'maintenance', label: 'Maintenance', color: '#9B59B6' },
  { value: 'insurance',   label: 'Insurance',   color: '#3498DB' },
  { value: 'title_deed',  label: 'Title Deed',  color: '#C0392B' },
  { value: 'floor_plan',  label: 'Floor Plan',  color: '#1ABC9C' },
  { value: 'other',       label: 'Other',       color: '#95A5A6' },
]
const docTypeMap = Object.fromEntries(DOC_TYPES.map(t => [t.value, t]))
const PROPERTY_LEVEL_DOC_TYPES = new Set(['title_deed', 'floor_plan'])

const TENANT_DOCS = [
  { key: 'contract', label: 'Contract', icon: FileText, urlKey: 'contractUrl', field: 'tenantContractUrl' },
  { key: 'cheque',   label: 'Cheques',  icon: Receipt,  urlKey: 'chequeUrl',   field: 'tenantChequeUrl'  },
]
const HISTORY_DOCS = [
  { key: 'contract', label: 'Contract', icon: FileText, urlKey: 'contractUrl' },
  { key: 'cheque',   label: 'Cheques',  icon: Receipt,  urlKey: 'chequeUrl'   },
]

/* ── Section export ──────────────────────────────────────────────────────── */
export default function OwnedPropertySection() {
  const [showPropForm, setShowPropForm] = useState(false)
  const [editPropId, setEditPropId]     = useState(null)
  const [propForm, setPropForm]         = useState(BLANK_PROP)
  const [deletePropId, setDeletePropId] = useState(null)
  const [saving, setSaving]             = useState(false)
  const [showLoan, setShowLoan]         = useState(false)

  const { properties: allProperties, isLoading, addMutation, updateMutation, deleteMutation } = useOwnedProperties()
  const { activeCurrency } = useApp()
  const calSync = useCalendarSync()
  const properties = allProperties.filter(p => normCurrency(p.currency) === activeCurrency)

  const openAddProp  = () => { setPropForm({ ...BLANK_PROP, currency: activeCurrency }); setEditPropId(null); setShowLoan(false); setShowPropForm(true) }
  const openEditProp = (prop) => {
    setPropForm({
      buildingName: prop.buildingName || '', roomNumber: prop.roomNumber || '', location: prop.location || '',
      tenantName: prop.tenantName || '', tenantContact: prop.tenantContact || '',
      contractStartDate: toDateInput(prop.contractStartDate), contractEndDate: toDateInput(prop.contractEndDate),
      annualRent: String(prop.annualRent || ''), numberOfCheques: String(prop.numberOfCheques || ''),
      loanBank: prop.loanBank || '', loanEMI: String(prop.loanEMI || ''),
      loanBalance: String(prop.loanBalance || ''), notes: prop.notes || '', currency: normCurrency(prop.currency),
    })
    setShowLoan(!!(prop.loanBank || Number(prop.loanEMI) || Number(prop.loanBalance)))
    setEditPropId(prop.id); setShowPropForm(true)
  }

  const handleSaveProp = async () => {
    if (!propForm.buildingName.trim()) return toast.error('Enter building name')
    setSaving(true)
    try {
      const data = { ...propForm, annualRent: Number(propForm.annualRent) || 0, numberOfCheques: Number(propForm.numberOfCheques) || 0, loanEMI: Number(propForm.loanEMI) || 0, loanBalance: Number(propForm.loanBalance) || 0, currency: normCurrency(propForm.currency || activeCurrency) }
      let propId = editPropId
      if (editPropId) { await updateMutation.mutateAsync({ id: editPropId, data }) }
      else { const ref = await addMutation.mutateAsync(data); propId = ref.id }
      const existing = editPropId ? allProperties.find(p => p.id === editPropId)?.calendarEventId : null
      const eventId  = await calSync.sync({ type: 'ownedContract', title: `Contract expiry — ${data.buildingName}`, description: data.tenantName ? `Tenant: ${data.tenantName}` : '', dueDate: data.contractEndDate, existingEventId: existing })
      if (eventId !== undefined) await updateOwnedProperty(propId, { calendarEventId: eventId ?? null })
      setShowPropForm(false)
      toast.success(editPropId ? 'Property updated' : 'Property added')
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  return (
    <>
      {!isLoading && properties.length === 0 && (
        <EmptyState icon={<Building2 size={26} />} title="No owned property" description="Add your owned apartment to track tenants, cheques and loan" action={<Button onClick={openAddProp}>Add Property</Button>} />
      )}

      {properties.map(prop => (
        <PropertyCard key={prop.id} prop={prop} onEdit={openEditProp} onDelete={() => setDeletePropId(prop.id)} updateMutation={updateMutation} />
      ))}

      {/* Add / Edit modal */}
      <Modal open={showPropForm} onClose={() => setShowPropForm(false)} title={editPropId ? 'Edit Property' : 'Add Owned Property'}>
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Building Name" value={propForm.buildingName} onChange={e => setPropForm(f => ({ ...f, buildingName: e.target.value }))} />
            <Input label="Room / Unit"   value={propForm.roomNumber}   onChange={e => setPropForm(f => ({ ...f, roomNumber: e.target.value }))} />
          </div>
          <Input label="Location" value={propForm.location} onChange={e => setPropForm(f => ({ ...f, location: e.target.value }))} placeholder="e.g. Al Nahda, Sharjah" />
          <Select label="Currency" value={propForm.currency || activeCurrency} onChange={e => setPropForm(f => ({ ...f, currency: e.target.value }))}>
            {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
          </Select>
          <div>
            <p className="text-[13px] font-semibold text-[var(--text-1)] mb-2.5">Current Tenant</p>
            <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Input label="Tenant Name" value={propForm.tenantName}    onChange={e => setPropForm(f => ({ ...f, tenantName: e.target.value }))} />
                <Input label="Contact"     value={propForm.tenantContact} onChange={e => setPropForm(f => ({ ...f, tenantContact: e.target.value }))} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input label="Contract Start" type="date" value={propForm.contractStartDate} onChange={e => setPropForm(f => ({ ...f, contractStartDate: e.target.value }))} />
                <Input label="Contract End"   type="date" value={propForm.contractEndDate}   onChange={e => setPropForm(f => ({ ...f, contractEndDate: e.target.value }))} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input label={`Annual Rent (${propForm.currency || activeCurrency})`} type="number" value={propForm.annualRent}       onChange={e => setPropForm(f => ({ ...f, annualRent: e.target.value }))} />
                <Input label="# Cheques"                                               type="number" value={propForm.numberOfCheques} onChange={e => setPropForm(f => ({ ...f, numberOfCheques: e.target.value }))} />
              </div>
            </div>
          </div>
          {showLoan ? (
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <p className="text-[13px] font-semibold text-[var(--text-1)]">Apartment Loan</p>
                <button type="button" onClick={() => { setShowLoan(false); setPropForm(f => ({ ...f, loanBank: '', loanEMI: '', loanBalance: '' })) }} className="text-xs font-medium text-[var(--text-3)] hover:text-[var(--danger)] transition-colors">Remove</button>
              </div>
              <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-2)] p-4">
                <div className="grid grid-cols-3 gap-2">
                  <Input label="Bank" value={propForm.loanBank} onChange={e => setPropForm(f => ({ ...f, loanBank: e.target.value }))} />
                  <Input label="Monthly EMI" type="number" value={propForm.loanEMI}     onChange={e => setPropForm(f => ({ ...f, loanEMI: e.target.value }))} />
                  <Input label="Balance"     type="number" value={propForm.loanBalance} onChange={e => setPropForm(f => ({ ...f, loanBalance: e.target.value }))} />
                </div>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setShowLoan(true)} className="w-full flex items-center justify-center gap-2 h-11 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] text-sm font-medium text-[var(--accent-text)] hover:bg-[var(--surface-2)] transition-colors">
              <Plus size={15} /> Add apartment loan
            </button>
          )}
          <Textarea label="Notes" value={propForm.notes} onChange={e => setPropForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setShowPropForm(false)} className="flex-1">Cancel</Button>
            <Button onClick={handleSaveProp} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save Property'}</Button>
          </div>
        </div>
      </Modal>

      <ConfirmModal open={!!deletePropId} onClose={() => setDeletePropId(null)} onConfirm={async () => { await deleteMutation.mutateAsync(deletePropId); setDeletePropId(null); toast.success('Removed') }} title="Delete Property?" description="This permanently removes the property and all its data." loading={deleteMutation.isPending} />
    </>
  )
}

/* ── Property Card ───────────────────────────────────────────────────────── */
function PropertyCard({ prop, onEdit, onDelete, updateMutation }) {
  const cur = normCurrency(prop.currency)
  const { history, addMutation: addHistoryMutation } = useTenantHistory(prop.id)
  const { cheques } = useOwnedCheques(prop.id)
  const [showChangeTenant, setShowChangeTenant]   = useState(false)
  const [showRenewTenant, setShowRenewTenant]     = useState(false)
  const [showChequeForm, setShowChequeForm]       = useState(false)
  const [editChequeId, setEditChequeId]           = useState(null)
  const [chequeForm, setChequeForm]               = useState(BLANK_CHEQUE)
  const [uploadingDoc, setUploadingDoc]           = useState(null)
  const [selectedChequeId, setSelectedChequeId]   = useState(null)
  const [showMaintenance, setShowMaintenance]     = useState(false)
  const [showDocForm, setShowDocForm]             = useState(false)
  const [docForm, setDocForm]                     = useState({ name: '', type: 'contract' })
  const [docUploading, setDocUploading]           = useState(false)

  const { documents, addMutation: addDocMutation, deleteMutation: deleteDocMutation } = useOwnedDocuments(prop.id)

  const hasTenant = !!prop.tenantName
  const cleared   = cheques.filter(c => c.status === 'cleared').length
  const collected = cheques.filter(c => c.status === 'cleared').reduce((s, c) => s + (Number(c.amount) || 0), 0)

  /* Contract progress */
  const startD = prop.contractStartDate ? new Date(prop.contractStartDate) : null
  const endD   = prop.contractEndDate   ? new Date(prop.contractEndDate)   : null
  const today  = new Date()
  const totalMs  = (startD && endD) ? endD - startD : 0
  const pct      = totalMs > 0 ? Math.min(100, Math.max(0, ((today - startD) / totalMs) * 100)) : 0
  const daysLeft = endD ? Math.max(0, Math.ceil((endD - today) / 86400000)) : null
  const daysColor = daysLeft === null ? 'var(--text-2)' : daysLeft > 90 ? 'var(--accent)' : daysLeft > 30 ? 'var(--warning)' : 'var(--danger)'
  const barGrad   = daysLeft === null ? 'var(--accent)'
                  : daysLeft > 90  ? 'var(--brand-gradient)'
                  : daysLeft > 30  ? 'linear-gradient(90deg,#F08C2E,#f5a623)'
                  : 'linear-gradient(90deg,#E05656,#f87171)'
  const daysDisplay = daysLeft === null ? { value: '—', unit: '' }
    : daysLeft === 0  ? { value: 'Expired', unit: '' }
    : daysLeft >= 60  ? { value: Math.floor(daysLeft / 30.44), unit: Math.floor(daysLeft / 30.44) === 1 ? 'Month' : 'Months' }
    : daysLeft >= 14  ? { value: Math.round(daysLeft / 7),     unit: 'Weeks' }
    :                   { value: daysLeft,                       unit: daysLeft === 1 ? 'Day' : 'Days' }
  const remainingDaysAfterMonths = daysLeft !== null && daysLeft >= 60
    ? Math.round(daysLeft - Math.floor(daysLeft / 30.44) * 30.44) : 0

  /* Tenant archiving — saves all data (cheques + documents) to history */
  const handleChangeTenant = async () => {
    try {
      // 1. Snapshot current cheques for history record
      const archivedCheques = cheques.map(c => ({
        chequeNumber: c.chequeNumber || '',
        amount: c.amount || 0,
        dueDate: c.dueDate || '',
        status: c.status || 'pending',
        bank: c.bank || '',
      }))

      // 2. Create history entry (includes legacy contractUrl/chequeUrl + cheque snapshot)
      const historyRef = await addHistoryMutation.mutateAsync({
        tenantName: prop.tenantName,
        tenantContact: prop.tenantContact || '',
        contractStartDate: prop.contractStartDate || '',
        contractEndDate: prop.contractEndDate || '',
        annualRent: prop.annualRent || 0,
        numberOfCheques: prop.numberOfCheques || 0,
        contractUrl: prop.tenantContractUrl || '',
        chequeUrl: prop.tenantChequeUrl || '',
        archivedCheques,
        archivedAt: new Date().toISOString(),
      })
      const historyId = historyRef.id

      // 3. Move tenant-related documents to history sub-collection (keep Storage files, just move Firestore records).
      // Property-level docs (title deed, floor plan) stay in the live Documents Hub regardless of tenant.
      for (const doc of documents) {
        if (PROPERTY_LEVEL_DOC_TYPES.has(doc.type)) continue
        await addOwnedHistoryDocument(prop.id, historyId, { name: doc.name, type: doc.type, url: doc.url })
        await deleteOwnedDocument(prop.id, doc.id) // delete Firestore record only, Storage file stays
      }

      // 4. Delete all cheques (Firestore record only — bank postings already applied)
      for (const cheque of cheques) {
        await deleteOwnedChequeRecord(prop.id, cheque.id)
      }

      // 5. Clear property tenant fields
      await updateMutation.mutateAsync({ id: prop.id, data: {
        tenantName: '', tenantContact: '', contractStartDate: '', contractEndDate: '',
        annualRent: 0, numberOfCheques: 0, tenantContractUrl: '', tenantChequeUrl: '',
      }})

      setShowChangeTenant(false)
      onEdit(prop)
      toast.success('Tenant data archived — enter new tenant details')
    } catch (err) { console.error(err); toast.error('Failed to archive tenant') }
  }

  /* Tenant renewal — same tenant, new contract term. Archives the outgoing term's
     dates/rent/cheques + period-specific docs. ID & Visa stays live since the tenant is unchanged. */
  const handleRenewTenant = async () => {
    try {
      const archivedCheques = cheques.map(c => ({
        chequeNumber: c.chequeNumber || '',
        amount: c.amount || 0,
        dueDate: c.dueDate || '',
        status: c.status || 'pending',
        bank: c.bank || '',
      }))

      const historyRef = await addHistoryMutation.mutateAsync({
        tenantName: prop.tenantName,
        tenantContact: prop.tenantContact || '',
        contractStartDate: prop.contractStartDate || '',
        contractEndDate: prop.contractEndDate || '',
        annualRent: prop.annualRent || 0,
        numberOfCheques: prop.numberOfCheques || 0,
        contractUrl: prop.tenantContractUrl || '',
        chequeUrl: prop.tenantChequeUrl || '',
        archivedCheques,
        archivedAt: new Date().toISOString(),
      })
      const historyId = historyRef.id

      for (const doc of documents) {
        if (PROPERTY_LEVEL_DOC_TYPES.has(doc.type) || doc.type === 'id_visa') continue
        await addOwnedHistoryDocument(prop.id, historyId, { name: doc.name, type: doc.type, url: doc.url })
        await deleteOwnedDocument(prop.id, doc.id)
      }

      for (const cheque of cheques) {
        await deleteOwnedChequeRecord(prop.id, cheque.id)
      }

      // Keep tenant identity — only the contract term resets
      await updateMutation.mutateAsync({ id: prop.id, data: {
        contractStartDate: '', contractEndDate: '',
        annualRent: 0, numberOfCheques: 0, tenantContractUrl: '', tenantChequeUrl: '',
      }})

      setShowRenewTenant(false)
      onEdit(prop)
      toast.success('Previous term archived — enter the new contract details')
    } catch (err) { console.error(err); toast.error('Failed to renew tenant') }
  }

  /* Doc upload for tenant docs */
  const handleDocPick = async (doc, file) => {
    setUploadingDoc(doc.key)
    try {
      const oldUrl = prop[doc.field]
      const { url } = await uploadPropertyFile('owned', prop.id, `tenant_current/${doc.key}`, file)
      await updateMutation.mutateAsync({ id: prop.id, data: { [doc.field]: url } })
      if (oldUrl) deleteFileByUrl(oldUrl)
      toast.success('Uploaded')
    } catch (err) { console.error(err); toast.error('Upload failed') }
    finally { setUploadingDoc(null) }
  }
  const handleDocDelete = async (doc) => {
    setUploadingDoc(doc.key)
    try {
      await deleteFileByUrl(prop[doc.field])
      await updateMutation.mutateAsync({ id: prop.id, data: { [doc.field]: '' } })
      toast.success('Removed')
    } catch (err) { console.error(err); toast.error('Failed') }
    finally { setUploadingDoc(null) }
  }

  const tenantDocMap = { contract: { urlKey: 'contractUrl', field: 'tenantContractUrl' }, cheque: { urlKey: 'chequeUrl', field: 'tenantChequeUrl' } }
  const tenantDocs = TENANT_DOCS.map(d => ({ ...d, url: prop[tenantDocMap[d.key].field] }))

  /* Sub-collection document handlers */
  const handleSubDocUpload = async (file) => {
    if (!file || !docForm.name.trim()) return
    setDocUploading(true)
    try {
      const { url } = await uploadPropertyFile('owned', prop.id, 'documents', file)
      await addDocMutation.mutateAsync({ name: docForm.name.trim(), type: docForm.type, url })
      setShowDocForm(false)
      setDocForm({ name: '', type: 'contract' })
      toast.success('Document uploaded')
    } catch (err) { console.error(err); toast.error('Upload failed') }
    finally { setDocUploading(false) }
  }
  const handleSubDocRemove = async (document) => {
    try {
      await deleteFileByUrl(document.url)
      await deleteDocMutation.mutateAsync(document.id)
      toast.success('Removed')
    } catch (err) { console.error(err); toast.error('Failed') }
  }

  /* Cheque actions */
  const openAddCheque  = () => { setChequeForm(BLANK_CHEQUE); setEditChequeId(null); setShowChequeForm(true) }
  const openEditCheque = (c) => { setChequeForm({ chequeNumber: c.chequeNumber || '', amount: String(c.amount), dueDate: toDateInput(c.dueDate), bank: c.bank || '', status: c.status || 'pending', notes: c.notes || '', accountId: c.accountId || '' }); setEditChequeId(c.id); setShowChequeForm(true) }

  return (
    <div className="space-y-4">

      {/* ══ MOBILE LAYOUT ══════════════════════════════════════════════════ */}
      <div className="md:hidden space-y-4">

        {/* Hero gradient card */}
        <div style={{
          background: 'linear-gradient(135deg, #0f1d3a 0%, #1a3060 55%, #152850 100%)',
          borderRadius: 16, minHeight: 140,
          display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
          padding: '18px 18px', position: 'relative', overflow: 'hidden',
        }}>
          <div style={{ position: 'absolute', inset: 0, backgroundImage: 'radial-gradient(circle at 75% 25%, rgba(91,108,255,0.2) 0%, transparent 55%)' }} />
          <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 2, display: 'flex', gap: 6 }}>
            <button onClick={() => onEdit(prop)} style={{ width: 30, height: 30, borderRadius: 8, background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Pencil size={13} />
            </button>
            <button onClick={onDelete} style={{ width: 30, height: 30, borderRadius: 8, background: 'rgba(224,86,86,0.25)', border: '1px solid rgba(224,86,86,0.3)', color: '#ffb3b3', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Trash2 size={13} />
            </button>
          </div>
          <div style={{ position: 'relative', zIndex: 1 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: hasTenant ? 'var(--success)' : 'rgba(255,255,255,0.2)', color: '#fff', fontSize: 9.5, fontWeight: 700, letterSpacing: '0.10em', padding: '3px 9px', borderRadius: 4, textTransform: 'uppercase', marginBottom: 8 }}>
              {hasTenant ? '● Active Tenant' : '○ Vacant'}
            </span>
            <h2 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 800, color: '#fff', lineHeight: 1.25, letterSpacing: '-0.01em' }}>
              {prop.buildingName}{prop.roomNumber ? ` · Room ${prop.roomNumber}` : ''}
            </h2>
            {(prop.location || (hasTenant && prop.tenantName)) && (
              <p style={{ margin: 0, fontSize: 12, color: 'rgba(255,255,255,0.6)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <MapPin size={11} /> {prop.location || prop.tenantName}
              </p>
            )}
          </div>
        </div>

        {/* Contract Remaining card (same as Rented) */}
        {hasTenant && daysLeft !== null && (
          <div style={{ ...CARD, padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 12 }}>
              <div>
                <p style={{ margin: '0 0 4px', fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Lease Remaining</p>
                <p style={{ margin: 0, lineHeight: 1.2 }}>
                  <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--accent)' }}>{daysDisplay.value} {daysDisplay.unit}</span>
                  {remainingDaysAfterMonths > 0 && (
                    <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-2)', marginLeft: 5 }}>{remainingDaysAfterMonths} day{remainingDaysAfterMonths !== 1 ? 's' : ''}</span>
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

        {/* 2-col compact: Annual Rent + Tenant */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div style={{ ...INFO_CARD, padding: '14px 16px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Annual Rent</p>
              <CreditCard size={13} style={{ color: 'var(--text-3)', opacity: 0.35 }} />
            </div>
            {prop.annualRent ? (
              <p style={{ margin: '0 0 8px', lineHeight: 1 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--success)', verticalAlign: 'top', marginTop: 3, display: 'inline-block' }}>{cur === 'INR' ? '₹' : cur}{' '}</span>
                <span style={{ fontSize: 21, fontWeight: 800, color: 'var(--success)', letterSpacing: '-0.03em' }}>{Math.round(prop.annualRent).toLocaleString('en-US')}</span>
              </p>
            ) : <p style={{ margin: '0 0 8px', fontSize: 15, color: 'var(--text-3)' }}>—</p>}
            {/* Contract link — same as Rented Home, sub-collection first then old field */}
            {(() => {
              const contractUrl = documents.find(d => d.type === 'contract')?.url || prop.tenantContractUrl
              return contractUrl ? (
                <a href={contractUrl} target="_blank" rel="noopener noreferrer"
                   style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--success)', textDecoration: 'none', opacity: 0.85 }}>
                  <FileText size={11} /> View Contract
                </a>
              ) : (
                <button onClick={() => setShowDocForm(true)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
                  <FileText size={11} /> Upload Contract
                </button>
              )
            })()}
          </div>
          <div style={{ ...INFO_CARD, padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Tenant</p>
            </div>
            {hasTenant ? (
              <>
                <p style={{ margin: '0 0 3px', fontSize: 13, fontWeight: 700, color: 'var(--text-1)', lineHeight: 1.3 }}>{prop.tenantName}</p>
                {prop.tenantContact && <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-3)', display: 'flex', alignItems: 'center', gap: 4 }}><Phone size={10} /> {prop.tenantContact}</p>}
              </>
            ) : <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>No tenant</p>}
            {hasTenant ? (
              <div style={{ marginTop: 10, display: 'flex', gap: 6 }}>
                <button onClick={() => setShowRenewTenant(true)} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 0', borderRadius: 8, background: 'var(--surface-2)', border: 'none', color: 'var(--success)', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                  <RefreshCw size={11} /> Renew
                </button>
                <button onClick={() => setShowChangeTenant(true)} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 0', borderRadius: 8, background: 'var(--surface-2)', border: 'none', color: 'var(--accent)', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                  <UserX size={11} /> Change
                </button>
              </div>
            ) : (
              <button onClick={() => onEdit(prop)} style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 0', borderRadius: 8, background: 'var(--surface-2)', border: 'none', color: 'var(--accent)', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', width: '100%' }}>
                <Plus size={11} /> Add Tenant
              </button>
            )}
          </div>
        </div>

        {/* Cheque Stepper */}
        {(() => {
          const sorted  = [...cheques].sort((a, b) => Number(a.chequeNumber || 0) - Number(b.chequeNumber || 0))
          const autoId  = sorted.find(c => c.status !== 'cleared' && c.status !== 'bounced')?.id || sorted[sorted.length - 1]?.id
          const activeId = selectedChequeId || autoId
          const sel      = sorted.find(c => c.id === activeId)
          const isCl = sel?.status === 'cleared'; const isBo = sel?.status === 'bounced'
          const isDueSoon = !isCl && !isBo && sel?.dueDate && (new Date(sel.dueDate) - new Date()) / 86400000 <= 7
          const statusLabel = isCl ? 'Received' : isBo ? 'Bounced' : isDueSoon ? 'Due Soon' : 'Pending'
          const statusColor = isCl ? 'var(--success)' : isBo ? 'var(--danger)' : isDueSoon ? 'var(--warning)' : 'var(--accent)'
          return (
            <div style={{ background: 'linear-gradient(150deg, var(--surface) 0%, var(--accent-light) 100%)', border: '1px solid var(--border)', borderRadius: 20, boxShadow: '0 4px 24px rgba(74,78,219,0.06)', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid var(--border)', background: 'var(--accent-light)' }}>
                <div>
                  <p style={{ margin: '0 0 2px', fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Cheques</p>
                  {cheques.length > 0 && <p style={{ margin: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--text-1)' }}>{cleared} of {cheques.length} received</p>}
                </div>
                <button onClick={openAddCheque} style={{ display: 'flex', alignItems: 'center', gap: 5, height: 30, padding: '0 13px', borderRadius: 9, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', background: 'transparent', color: 'var(--accent)', border: '1.5px solid rgba(74,78,219,0.3)' }}>
                  <Plus size={12} strokeWidth={2.5} /> Add
                </button>
              </div>
              {cheques.length === 0 ? (
                <button onClick={openAddCheque} style={{ display: 'block', width: '100%', padding: '22px 18px', color: 'var(--text-3)', fontSize: 13, cursor: 'pointer', background: 'none', border: 'none', fontFamily: 'inherit', textAlign: 'center' }}>No cheques yet — tap Add</button>
              ) : (
                <>
                  <div style={{ padding: '22px 22px 4px', display: 'flex', alignItems: 'center' }}>
                    {sorted.map((c, idx) => {
                      const cl = c.status === 'cleared'; const bo = c.status === 'bounced'; const isActive = c.id === activeId
                      const nextCl = idx < sorted.length - 1 && sorted[idx + 1]?.status === 'cleared'
                      const connBg = cl ? (nextCl ? 'var(--success)' : 'linear-gradient(90deg, var(--success), var(--accent))') : 'var(--accent-light)'
                      return (
                        <Fragment key={c.id}>
                          <button onClick={() => setSelectedChequeId(c.id)} style={{ width: 24, height: 24, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', border: cl ? '2px solid var(--success)' : bo ? '2px solid var(--danger)' : isActive ? 'none' : '1.5px solid var(--border)', fontFamily: 'inherit', fontWeight: 800, fontSize: 10, background: cl ? 'var(--success-bg)' : bo ? 'var(--danger-bg)' : isActive ? 'var(--brand-gradient)' : 'var(--surface)', color: cl ? 'var(--success)' : bo ? 'var(--danger)' : isActive ? '#fff' : 'var(--text-3)', boxShadow: isActive && !cl && !bo ? 'var(--brand-glow)' : 'none', transform: isActive ? 'scale(1.08)' : 'scale(1)', transition: 'all .25s cubic-bezier(0.34,1.56,0.64,1)' }}>
                            {cl ? <Check size={12} strokeWidth={2.5} /> : (c.chequeNumber || idx + 1)}
                          </button>
                          {idx < sorted.length - 1 && <div style={{ flex: 1, height: 3, background: connBg, borderRadius: 999, margin: '0 3px', transition: 'background .4s' }} />}
                        </Fragment>
                      )
                    })}
                  </div>
                  <div style={{ padding: '4px 22px 16px', display: 'flex', alignItems: 'flex-start' }}>
                    {sorted.map((c, idx) => (
                      <Fragment key={c.id}>
                        <div style={{ width: 24, textAlign: 'center', flexShrink: 0 }}>
                          <p style={{ margin: 0, fontSize: 9.5, fontWeight: 700, color: c.id === activeId ? 'var(--accent)' : 'var(--text-3)', lineHeight: 1.3, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            {c.dueDate ? new Date(c.dueDate).toLocaleDateString('en', { month: 'short' }) : '—'}
                          </p>
                        </div>
                        {idx < sorted.length - 1 && <div style={{ flex: 1 }} />}
                      </Fragment>
                    ))}
                  </div>
                  {sel && (
                    <div style={{ margin: '0 14px 16px', borderRadius: 14, overflow: 'hidden', boxShadow: '0 4px 24px rgba(0,0,0,0.10)' }}>
                      <div style={{ background: isCl ? '#F0FFF6' : isBo ? '#FFF5F5' : '#FFFDF5', padding: '14px 16px', position: 'relative', overflow: 'hidden', border: `1px solid ${isCl ? 'rgba(22,166,99,0.2)' : isBo ? 'rgba(224,86,86,0.15)' : 'rgba(0,0,0,0.08)'}`, borderRadius: 14 }}>
                        <div style={{ position: 'absolute', inset: 0, backgroundImage: 'repeating-linear-gradient(to bottom, transparent, transparent 21px, rgba(0,0,0,0.025) 21px, rgba(0,0,0,0.025) 22px)', pointerEvents: 'none' }} />
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10, position: 'relative', zIndex: 1 }}>
                          <div>
                            <p style={{ margin: 0, fontSize: 9.5, fontWeight: 700, color: 'rgba(0,0,0,0.35)', textTransform: 'uppercase', letterSpacing: '0.12em', fontFamily: 'monospace' }}>CHQ NO. {String(sel.chequeNumber || '').padStart(4, '0')}</p>
                            {sel.bank && <p style={{ margin: '2px 0 0', fontSize: 10.5, color: 'rgba(0,0,0,0.4)', fontFamily: 'monospace' }}>{sel.bank}</p>}
                          </div>
                          <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: '0.12em', color: statusColor, border: `2px solid ${statusColor}`, padding: '3px 9px', borderRadius: 4, textTransform: 'uppercase', transform: 'rotate(-3deg)', display: 'inline-block', flexShrink: 0, opacity: isCl ? 0.9 : 0.8 }}>
                            {isCl ? '✓ RECEIVED' : isBo ? '✗ RETURNED' : statusLabel}
                          </span>
                        </div>
                        <div style={{ height: '1px', background: 'rgba(0,0,0,0.08)', margin: '0 0 12px', position: 'relative', zIndex: 1 }} />
                        <div style={{ position: 'relative', zIndex: 1, marginBottom: 12 }}>
                          <p style={{ margin: '0 0 2px', fontSize: 9, fontWeight: 700, color: 'rgba(0,0,0,0.28)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Amount</p>
                          <p style={{ margin: 0, fontSize: 24, fontWeight: 800, color: 'rgba(0,0,0,0.82)', letterSpacing: '-0.01em' }}>{formatCurrencySmart(sel.amount, cur)}</p>
                        </div>
                        <div style={{ height: '1px', background: 'rgba(0,0,0,0.06)', margin: '0 0 10px', position: 'relative', zIndex: 1 }} />
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'relative', zIndex: 1 }}>
                          <div>
                            <p style={{ margin: '0 0 2px', fontSize: 9, fontWeight: 700, color: 'rgba(0,0,0,0.28)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Due Date</p>
                            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'rgba(0,0,0,0.65)', fontFamily: 'monospace', letterSpacing: '0.02em' }}>{formatDate(sel.dueDate) || '—'}</p>
                          </div>
                          <button onClick={() => openEditCheque(sel)} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: 'rgba(0,0,0,0.45)', background: 'rgba(0,0,0,0.05)', border: '1px solid rgba(0,0,0,0.1)', padding: '5px 12px', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit' }}>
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

        {/* Maintenance — always visible, same style as Documents */}
        <MaintenanceFeeSection propId={prop.id} currency={cur} />

        {/* Documents Hub — dynamic sub-collection */}
        <OwnedDocumentsHub documents={documents} onAdd={() => setShowDocForm(true)} onDelete={handleSubDocRemove} compact />

        {/* Tenant History — collapsible (least important) */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
          <button onClick={() => setShowMaintenance(v => !v)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', width: '100%', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={14} color="var(--text-3)" strokeWidth={1.8} />
              <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Tenant History</span>
            </div>
            {showMaintenance ? <ChevronUp size={14} color="var(--text-3)" /> : <ChevronDown size={14} color="var(--text-3)" />}
          </button>
          {showMaintenance && (
            <div style={{ borderTop: '1px solid var(--rowline)', padding: '12px 16px 4px', paddingLeft: 36, position: 'relative' }}>
              <div style={{ position: 'absolute', left: 22, top: 12, bottom: 8, width: 2, background: 'var(--border)', borderRadius: 999 }} />
              <TenantHistoryMobileEntries propId={prop.id} currency={cur} />
            </div>
          )}
        </div>
      </div>

      {/* ══ DESKTOP LAYOUT ══════════════════════════════════════════════════ */}
      <div className="hidden md:block space-y-5">

        {/* A. Hero: gradient left + dark lease progress right */}
        <div className="grid gap-5" style={{ gridTemplateColumns: '3fr 2fr' }}>
          <div style={{ background: 'linear-gradient(135deg, #0f1d3a 0%, #1a3060 55%, #152850 100%)', borderRadius: 16, minHeight: 190, padding: '22px 28px', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', position: 'relative', overflow: 'hidden' }}>
            <div style={{ position: 'absolute', inset: 0, backgroundImage: 'radial-gradient(circle at 80% 25%, rgba(91,108,255,0.22) 0%, transparent 60%)' }} />
            <div className="hidden md:flex absolute gap-2" style={{ top: 20, right: 24, zIndex: 2 }}>
              <button onClick={() => onEdit(prop)} style={{ display: 'flex', alignItems: 'center', gap: 5, height: 34, padding: '0 12px', borderRadius: 9, background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', backdropFilter: 'blur(8px)' }} className="hover:bg-white/25 transition-all"><Pencil size={13} /> Edit</button>
              <button onClick={onDelete} style={{ display: 'flex', alignItems: 'center', gap: 5, height: 34, padding: '0 12px', borderRadius: 9, background: 'rgba(224,86,86,0.25)', border: '1px solid rgba(224,86,86,0.3)', color: '#ffb3b3', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', backdropFilter: 'blur(8px)' }} className="hover:bg-red-500/40 transition-all"><Trash2 size={13} /> Remove</button>
            </div>
            <div style={{ position: 'relative', zIndex: 1 }}>
              <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: hasTenant ? 'var(--success)' : 'rgba(255,255,255,0.15)', color: '#fff', fontSize: 10, fontWeight: 700, letterSpacing: '0.09em', padding: '4px 10px', borderRadius: 999, textTransform: 'uppercase' }}>
                  {hasTenant ? '● Active Tenant' : '○ Vacant'}
                </span>
                {prop.loanBank && <span style={{ fontSize: 10, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.8)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>Mortgaged</span>}
              </div>
              <h2 style={{ margin: '0 0 6px', fontSize: 26, fontWeight: 800, color: '#fff', lineHeight: 1.25, letterSpacing: '-0.02em' }}>
                {prop.buildingName}{prop.roomNumber ? <span style={{ fontWeight: 400, color: 'rgba(255,255,255,0.6)' }}> · Room {prop.roomNumber}</span> : ''}
              </h2>
              {(prop.location || prop.tenantName) && (
                <p style={{ margin: 0, fontSize: 13, color: 'rgba(255,255,255,0.55)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <MapPin size={13} /> {prop.location || prop.tenantName}
                </p>
              )}
            </div>
          </div>

          <div style={{ background: '#0f1d3a', borderRadius: 16, minHeight: 190, padding: '22px 28px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <p style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', letterSpacing: '0.12em' }}>Lease Status</p>
              <CalendarDays size={18} color="rgba(255,255,255,0.35)" strokeWidth={1.5} />
            </div>
            {daysLeft !== null && hasTenant ? (
              <>
                <div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 46, fontWeight: 900, color: '#fff', letterSpacing: '-0.04em', lineHeight: 1 }}>{daysDisplay.value}</span>
                    <span style={{ fontSize: 18, fontWeight: 600, color: 'rgba(255,255,255,0.6)', marginBottom: 6 }}>{daysDisplay.unit}</span>
                  </div>
                  {remainingDaysAfterMonths > 0 && <p style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 600, color: 'rgba(255,255,255,0.5)' }}>+ {remainingDaysAfterMonths} day{remainingDaysAfterMonths !== 1 ? 's' : ''}</p>}
                  <p style={{ margin: 0, fontSize: 13, color: 'rgba(255,255,255,0.45)' }}>Remaining in lease</p>
                </div>
                <div>
                  <div style={{ height: 6, background: 'rgba(255,255,255,0.12)', borderRadius: 999, overflow: 'hidden', marginBottom: 10 }}>
                    <div style={{ height: '100%', width: `${pct}%`, background: 'linear-gradient(90deg,#5B6CFF,#818CF8)', borderRadius: 999, transition: 'width .6s ease' }} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 14 }}>
                    <span>{formatDate(prop.contractStartDate)}</span>
                    <span>{formatDate(prop.contractEndDate)}</span>
                  </div>
                  {/* View Contract — checks sub-collection first, then old field */}
                  {(() => {
                    const contractUrl = documents.find(d => d.type === 'contract')?.url || prop.tenantContractUrl
                    return contractUrl ? (
                      <a href={contractUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '10px 0', borderRadius: 10, background: 'rgba(255,255,255,0.1)', color: '#fff', fontSize: 13, fontWeight: 600, textDecoration: 'none' }} className="hover:bg-white/20">
                        <FileText size={14} /> View Contract →
                      </a>
                    ) : (
                      <button onClick={() => setShowDocForm(true)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '10px 0', borderRadius: 10, background: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600, cursor: 'pointer', width: '100%', border: 'none', fontFamily: 'inherit' }}>
                        <Upload size={14} /> Upload Contract
                      </button>
                    )
                  })()}
                </div>
              </>
            ) : (
              <div>
                <p style={{ margin: 0, fontSize: 42, fontWeight: 900, color: 'rgba(255,255,255,0.2)' }}>—</p>
                <p style={{ margin: '8px 0 0', fontSize: 13, color: 'rgba(255,255,255,0.35)' }}>{hasTenant ? 'No contract dates' : 'No active tenant'}</p>
              </div>
            )}
          </div>
        </div>

        {/* B. 3-col info: Tenant | Annual Rent | Documents */}
        <div className="grid grid-cols-3 gap-4">
          {/* Tenant */}
          <div style={{ ...INFO_CARD, padding: '22px 24px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: 160 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                <div style={{ width: 42, height: 42, borderRadius: '50%', background: 'rgba(22,166,99,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Users size={20} color="var(--success)" strokeWidth={1.6} />
                </div>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Tenant</span>
              </div>
              {hasTenant ? (
                <>
                  <p style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 700, color: 'var(--text-1)', lineHeight: 1.3 }}>{prop.tenantName}</p>
                  {prop.tenantContact && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 5 }}><Phone size={12} /> {prop.tenantContact}</p>}
                </>
              ) : <p style={{ margin: 0, fontSize: 13, color: 'var(--text-3)' }}>No current tenant</p>}
            </div>
            {hasTenant ? (
              <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
                <button onClick={() => setShowRenewTenant(true)} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0', borderRadius: 9, background: 'var(--surface-2)', border: 'none', color: 'var(--success)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }} className="hover:bg-[var(--accent-light)] transition-colors">
                  <RefreshCw size={13} /> Renew
                </button>
                <button onClick={() => setShowChangeTenant(true)} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0', borderRadius: 9, background: 'var(--surface-2)', border: 'none', color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }} className="hover:bg-[var(--accent-light)] transition-colors">
                  <UserX size={13} /> Change
                </button>
              </div>
            ) : (
              <button onClick={() => onEdit(prop)} style={{ marginTop: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0', borderRadius: 9, background: 'var(--surface-2)', border: 'none', color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', width: '100%' }} className="hover:bg-[var(--accent-light)] transition-colors">
                <Plus size={13} /> Add Tenant
              </button>
            )}
          </div>

          {/* Annual Rent */}
          <div style={{ ...INFO_CARD, padding: '22px 24px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: 160 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                <div style={{ width: 42, height: 42, borderRadius: '50%', background: 'rgba(22,166,99,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <CreditCard size={20} color="var(--success)" strokeWidth={1.6} />
                </div>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Annual Rent</span>
              </div>
              {prop.annualRent ? (
                <p style={{ margin: '0 0 6px', lineHeight: 1 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--success)', verticalAlign: 'top', marginTop: 4, display: 'inline-block' }}>{cur === 'INR' ? '₹' : cur}{' '}</span>
                  <span style={{ fontSize: 30, fontWeight: 800, color: 'var(--success)', letterSpacing: '-0.04em', lineHeight: 1 }}>{Math.round(prop.annualRent).toLocaleString('en-US')}</span>
                </p>
              ) : <p style={{ margin: '0 0 6px', fontSize: 24, fontWeight: 800, color: 'var(--text-3)' }}>—</p>}
              {prop.annualRent > 0 && (
                <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-3)' }}>
                  {formatCurrencySmart(Math.round(prop.annualRent / 12), cur)}/month
                </p>
              )}
              {prop.loanBank && (
                <p style={{ margin: '6px 0 0', fontSize: 11.5, color: 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Banknote size={11} /> Mortgage: {formatCurrencySmart(prop.loanEMI, cur)}/mo
                </p>
              )}
            </div>
            {cheques.length > 0 && (
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-3)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--success)', display: 'inline-block' }} />
                {cheques.length} Cheques Plan
              </p>
            )}
          </div>

          {/* Documents Hub — dynamic sub-collection, same as Rented */}
          <OwnedDocumentsHub documents={documents} onAdd={() => setShowDocForm(true)} onDelete={handleSubDocRemove} />
        </div>

        {/* C. Cheques — full width list */}
        {(() => {
          const sorted = [...cheques].sort((a, b) => Number(a.chequeNumber || 0) - Number(b.chequeNumber || 0))
          return (
            <div style={{ ...CARD }}>
              <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--text-1)' }}>Cheques</h3>
                  {cheques.length > 0 && <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-3)' }}>{cleared} of {cheques.length} received · +{formatCurrencySmart(collected, cur)} collected</p>}
                </div>
                <button onClick={openAddCheque} style={{ display: 'flex', alignItems: 'center', gap: 5, height: 36, padding: '0 16px', borderRadius: 10, fontSize: 13, fontWeight: 600, background: 'var(--accent)', color: '#fff', border: 'none', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }}>
                  <Plus size={14} strokeWidth={2.5} /> Add Cheque
                </button>
              </div>
              {/* Progress track */}
              {cheques.length > 0 && (
                <div style={{ padding: '8px 24px', background: 'var(--surface-2)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 3 }}>
                  {sorted.map((c, i) => {
                    const isCl = c.status === 'cleared'; const isBo = c.status === 'bounced'
                    return <div key={c.id} style={{ flex: 1, height: 5, borderRadius: 999, background: isCl ? 'var(--success)' : isBo ? 'var(--danger)' : i === cleared ? 'var(--accent)' : 'var(--border)' }} title={`CHQ #${c.chequeNumber} · ${c.status}`} />
                  })}
                </div>
              )}
              <div style={{ padding: '8px 0' }}>
                {cheques.length === 0 ? (
                  <button onClick={openAddCheque} style={{ display: 'block', width: '100%', padding: '28px 24px', color: 'var(--text-3)', fontSize: 13.5, cursor: 'pointer', background: 'none', border: 'none', fontFamily: 'inherit', textAlign: 'center' }}>No cheques yet — click Add Cheque</button>
                ) : sorted.map((c, idx) => {
                  const isCl = c.status === 'cleared'; const isBo = c.status === 'bounced'
                  const isDueSoon = !isCl && !isBo && c.dueDate && (new Date(c.dueDate) - new Date()) / 86400000 <= 7
                  const lbl   = isCl ? 'Received' : isBo ? 'Bounced' : isDueSoon ? 'Due Soon' : 'Pending'
                  const clr   = isCl ? 'var(--success)' : isBo ? 'var(--danger)' : isDueSoon ? 'var(--warning)' : 'var(--text-3)'
                  const barC  = isCl ? 'var(--success)' : isBo ? 'var(--danger)' : isDueSoon ? 'var(--warning)' : 'var(--border)'
                  return (
                    <button key={c.id} onClick={() => openEditCheque(c)} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 24px', width: '100%', background: 'none', border: 'none', borderBottom: idx < sorted.length - 1 ? '1px solid var(--rowline)' : 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }} className="hover:bg-[var(--surface-2)]">
                      <div style={{ width: 3, alignSelf: 'stretch', borderRadius: 999, background: barC, flexShrink: 0, minHeight: 40 }} />
                      <div style={{ width: 38, height: 38, borderRadius: '50%', background: isCl ? 'var(--success-bg)' : isBo ? 'var(--danger-bg)' : 'var(--surface-2)', border: `1.5px solid ${isCl ? 'var(--success-border)' : isBo ? 'var(--danger-border)' : 'var(--border)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 13, color: isCl ? 'var(--success)' : isBo ? 'var(--danger)' : 'var(--text-2)', flexShrink: 0 }}>
                        {isCl ? <Check size={16} strokeWidth={2.5} /> : (c.chequeNumber || '?')}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ margin: 0, fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 2 }}>Cheque #{c.chequeNumber || '?'}{c.bank ? ` · ${c.bank}` : ''}</p>
                        <p style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--text-1)', letterSpacing: '-0.01em' }}>{formatCurrencySmart(c.amount, cur)}</p>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <p style={{ margin: '0 0 4px', fontSize: 12.5, fontWeight: 600, color: clr }}>{lbl}</p>
                        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-3)' }}>{formatDate(c.dueDate) || '—'}</p>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })()}

        {/* D. 2-col: Tenant History | Maintenance */}
        <div className="grid grid-cols-2 gap-4">
          <TenantHistoryBento propId={prop.id} currency={cur} />
          <MaintenanceFeeSection propId={prop.id} currency={cur} />
        </div>
      </div>

      {/* Cheque Modal */}
      <ChequeModal propId={prop.id} currency={cur} buildingName={prop.buildingName} open={showChequeForm} onClose={() => { setShowChequeForm(false); setEditChequeId(null) }} editId={editChequeId} form={chequeForm} setForm={setChequeForm} cheques={cheques} />

      <ConfirmModal open={showChangeTenant} onClose={() => setShowChangeTenant(false)} onConfirm={handleChangeTenant} title="Change Tenant?" description="Current tenant will be archived. You'll then enter the new tenant's details." confirmLabel="Archive & Change" loading={addHistoryMutation.isPending} />
      <ConfirmModal open={showRenewTenant} onClose={() => setShowRenewTenant(false)} onConfirm={handleRenewTenant} title="Renew Tenant?" description="The current contract term will be archived to tenant history. You'll then enter the new term's dates, rent and cheques for the same tenant — ID & Visa documents stay linked." confirmLabel="Archive & Renew" loading={addHistoryMutation.isPending} />

      {/* Upload Document Modal */}
      <Modal open={showDocForm} onClose={() => { setShowDocForm(false); setDocForm({ name: '', type: 'contract' }) }} title="Upload Document">
        <div className="space-y-4">
          <Input label="Document Name" value={docForm.name} onChange={e => setDocForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Lease Contract 2026, Jan Receipt…" />
          <Select label="Document Type" value={docForm.type} onChange={e => setDocForm(f => ({ ...f, type: e.target.value }))}>
            {DOC_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </Select>
          <div>
            <label className="block text-[13px] font-semibold text-[var(--text-1)] mb-1.5">File</label>
            <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '20px', border: '1.5px dashed var(--border)', borderRadius: 12, cursor: !docForm.name.trim() || docUploading ? 'not-allowed' : 'pointer', background: 'var(--surface-2)', opacity: !docForm.name.trim() ? 0.6 : 1 }} className="hover:border-[var(--accent)] hover:bg-[var(--accent-light)] transition-all">
              <input type="file" accept="application/pdf,image/*" style={{ display: 'none' }}
                onChange={e => { if (e.target.files?.[0]) handleSubDocUpload(e.target.files[0]) }}
                disabled={!docForm.name.trim() || docUploading} />
              <Upload size={20} color="var(--text-3)" />
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-3)' }}>
                {docUploading ? 'Uploading…' : !docForm.name.trim() ? 'Enter a name first' : 'Choose file to upload'}
              </span>
            </label>
          </div>
          <Button variant="secondary" onClick={() => { setShowDocForm(false); setDocForm({ name: '', type: 'contract' }) }} className="w-full">Cancel</Button>
        </div>
      </Modal>
    </div>
  )
}

/* ── Tenant History Bento (with DocSlots + delete, restored) ─────────────── */
/* ── Tenant History Mobile entries (used inside collapsible) ─────────────── */
function TenantHistoryMobileEntries({ propId, currency }) {
  const { history, deleteMutation } = useTenantHistory(propId)
  if (history.length === 0) return (
    <p style={{ margin: '4px 0 12px', fontSize: 12.5, color: 'var(--text-3)' }}>No previous tenants</p>
  )
  return (
    <div className="space-y-4" style={{ paddingBottom: 8 }}>
      {history.map((h, idx) => (
        <TenantHistoryEntry
          key={h.id}
          tenant={h}
          propId={propId}
          currency={currency}
          deleteMutation={deleteMutation}
          isFirst={idx === 0}
        />
      ))}
    </div>
  )
}

function TenantHistoryBento({ propId, currency }) {
  const { history, deleteMutation } = useTenantHistory(propId)

  return (
    <div style={CARD}>
      <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
        <div>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--text-1)' }}>Tenant History</p>
          <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--text-3)' }}>
            {history.length} past tenant{history.length !== 1 ? 's' : ''}
          </p>
        </div>
      </div>
      <div className="p-5">
        {history.length === 0 ? (
          <p style={{ fontSize: 12.5, color: 'var(--text-3)', textAlign: 'center', padding: '12px 0' }}>No previous tenants</p>
        ) : (
          <div style={{ paddingLeft: 16, borderLeft: '2px solid var(--border)' }} className="space-y-5">
            {history.map((h, idx) => (
              <TenantHistoryEntry
                key={h.id}
                tenant={h}
                propId={propId}
                currency={currency}
                deleteMutation={deleteMutation}
                isFirst={idx === 0}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function TenantHistoryEntry({ tenant, propId, currency, deleteMutation, isFirst }) {
  const [showDocsModal, setShowDocsModal] = useState(false)
  const [showUploadForm, setShowUploadForm] = useState(false)
  const [docForm, setDocForm]   = useState({ name: '', type: 'contract' })
  const [docUploading, setDocUploading] = useState(false)

  const { documents, addMutation, deleteMutation: deleteDocMutation } = useOwnedHistoryDocuments(propId, tenant.id)

  /* Merge sub-collection + legacy fields */
  const legacyDocs = [
    tenant.contractUrl ? { id: 'legacy-contract', name: 'Lease Contract', type: 'contract', url: tenant.contractUrl, legacy: true } : null,
    tenant.chequeUrl   ? { id: 'legacy-cheque',   name: 'Cheque Images',  type: 'cheques',  url: tenant.chequeUrl,   legacy: true } : null,
  ].filter(Boolean)
  const allDocs = [...documents, ...legacyDocs]

  const handleDocUpload = async (file) => {
    if (!file || !docForm.name.trim()) return
    setDocUploading(true)
    try {
      const { url } = await uploadPropertyFile('owned', propId, `tenant_history/${tenant.id}/documents`, file)
      await addMutation.mutateAsync({ name: docForm.name.trim(), type: docForm.type, url })
      setShowUploadForm(false); setDocForm({ name: '', type: 'contract' })
      toast.success('Uploaded')
    } catch (err) { console.error(err); toast.error('Upload failed') }
    finally { setDocUploading(false) }
  }
  const handleDocRemove = async (doc) => {
    try { await deleteFileByUrl(doc.url); await deleteDocMutation.mutateAsync(doc.id); toast.success('Removed') }
    catch (err) { console.error(err); toast.error('Failed') }
  }

  return (
    <div style={{ position: 'relative' }}>
      <span style={{ position: 'absolute', left: -25, top: 4, width: 12, height: 12, borderRadius: '50%', background: isFirst ? 'var(--accent)' : 'var(--border-strong)', border: '2px solid var(--surface)', display: 'block' }} />

      {/* Main row: tenant info + actions */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)' }}>{tenant.tenantName}</p>
          <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--text-3)' }}>
            {formatDate(tenant.contractStartDate)} → {formatDate(tenant.contractEndDate)}
          </p>
          <p style={{ margin: '1px 0 0', fontSize: 11.5, color: 'var(--text-3)' }}>
            {formatCurrencySmart(tenant.annualRent, currency)}/yr{tenant.archivedCheques?.length > 0 ? ` · ${tenant.archivedCheques.length} cheques` : tenant.numberOfCheques > 0 ? ` · ${tenant.numberOfCheques} cheques` : ''}
          </p>
          {tenant.archivedCheques?.length > 0 && (() => {
            const received = tenant.archivedCheques.filter(c => c.status === 'cleared')
            const totalReceived = received.reduce((s, c) => s + (Number(c.amount) || 0), 0)
            return totalReceived > 0 ? (
              <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--success)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--success)', display: 'inline-block' }} />
                {received.length}/{tenant.archivedCheques.length} received · +{formatCurrencySmart(totalReceived, currency)}
              </p>
            ) : null
          })()}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {tenant.contractStartDate && (
            <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase' }}>
              {new Date(tenant.contractStartDate).toLocaleString('default', { month: 'short', year: 'numeric' })}
            </span>
          )}
          <button onClick={() => deleteMutation.mutate(tenant.id)}
            style={{ padding: 4, borderRadius: 6, color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', lineHeight: 0 }}
            className="hover:text-[var(--danger)] hover:bg-[var(--danger-bg)] transition-all">
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Documents chip — opens popup */}
      <button onClick={() => setShowDocsModal(true)}
        style={{ marginTop: 8, display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--border)', background: allDocs.length > 0 ? 'var(--accent-light)' : 'var(--surface-2)', color: allDocs.length > 0 ? 'var(--accent)' : 'var(--text-3)', cursor: 'pointer', fontFamily: 'inherit', transition: 'all .15s' }}
        className="hover:border-[var(--accent)]">
        <FileText size={12} />
        {allDocs.length > 0 ? `${allDocs.length} Document${allDocs.length !== 1 ? 's' : ''}` : 'Add Documents'}
      </button>

      {/* Documents popup modal */}
      <Modal open={showDocsModal} onClose={() => setShowDocsModal(false)} title={`${tenant.tenantName} — Documents`}>
        <div className="space-y-3">
          {allDocs.length === 0 ? (
            <p style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-3)', padding: '8px 0' }}>No documents yet</p>
          ) : (
            allDocs.map(doc => {
              const typeInfo = docTypeMap[doc.type] || docTypeMap['other']
              return (
                <div key={doc.id} className="group flex items-center justify-between p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--accent)] transition-colors" style={{ gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: `${typeInfo.color}12`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <FileText size={17} color={typeInfo.color} strokeWidth={1.8} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doc.name}</p>
                      <span style={{ fontSize: 10, fontWeight: 700, color: typeInfo.color, background: `${typeInfo.color}12`, padding: '1px 7px', borderRadius: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{typeInfo.label}</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                    <a href={doc.url} target="_blank" rel="noopener noreferrer" style={{ width: 32, height: 32, borderRadius: '50%', background: 'var(--accent-light)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)' }}><ExternalLink size={14} /></a>
                    {!doc.legacy && (
                      <button onClick={() => handleDocRemove(doc)} style={{ width: 32, height: 32, borderRadius: '50%', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)' }} className="md:opacity-0 md:group-hover:opacity-100 hover:text-[var(--danger)] transition-opacity"><Trash2 size={14} /></button>
                    )}
                  </div>
                </div>
              )
            })
          )}
          {/* Add document */}
          {showUploadForm ? (
            <div className="space-y-3 pt-2 border-t border-[var(--border)]">
              <Input label="Document Name" value={docForm.name} onChange={e => setDocForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Lease Contract 2024" />
              <Select label="Type" value={docForm.type} onChange={e => setDocForm(f => ({ ...f, type: e.target.value }))}>
                {DOC_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
              <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '16px', border: '1.5px dashed var(--border)', borderRadius: 12, cursor: !docForm.name.trim() || docUploading ? 'not-allowed' : 'pointer', background: 'var(--surface-2)', opacity: !docForm.name.trim() ? 0.6 : 1 }} className="hover:border-[var(--accent)] transition-all">
                <input type="file" accept="application/pdf,image/*" style={{ display: 'none' }} onChange={e => { if (e.target.files?.[0]) handleDocUpload(e.target.files[0]) }} disabled={!docForm.name.trim() || docUploading} />
                <Upload size={18} color="var(--text-3)" />
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-3)' }}>{docUploading ? 'Uploading…' : !docForm.name.trim() ? 'Enter a name first' : 'Choose file'}</span>
              </label>
              <Button variant="secondary" onClick={() => { setShowUploadForm(false); setDocForm({ name: '', type: 'contract' }) }} className="w-full">Cancel</Button>
            </div>
          ) : (
            <button onClick={() => setShowUploadForm(true)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', padding: '10px', borderRadius: 10, border: '1.5px dashed var(--border)', background: 'none', color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }} className="hover:border-[var(--accent)] hover:bg-[var(--accent-light)] transition-all">
              <Plus size={14} strokeWidth={2.5} /> Upload Document
            </button>
          )}
        </div>
      </Modal>
    </div>
  )
}

/* ── Cheque Modal ────────────────────────────────────────────────────────── */
function ChequeModal({ propId, currency, buildingName, open, onClose, editId, form, setForm, cheques }) {
  const { accounts: allAccounts } = useBankAccounts()
  const { addMutation, updateMutation, deleteMutation } = useOwnedCheques(propId)
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === currency)
  const calSync  = useCalendarSync()
  const qc       = useQC()
  const refresh  = () => qc.invalidateQueries({ queryKey: ['bank_accounts'] })

  const handleSave = async () => {
    const next  = { ...form, amount: Number(form.amount) || 0 }
    const label = `Rent cheque #${next.chequeNumber || ''}`.trim()
    try {
      let chequeId = editId
      if (editId) {
        const prev   = cheques.find(c => c.id === editId)
        const posted = await reconcileChequePosting({ prev, next, incoming: true, sourceId: editId, label })
        await updateMutation.mutateAsync({ id: editId, data: { ...next, ...posted } })
      } else {
        const docRef = await addMutation.mutateAsync({ ...next, postedAmount: 0, postedAccountId: '' })
        chequeId = docRef.id
        const posted = await reconcileChequePosting({ prev: null, next, incoming: true, sourceId: docRef.id, label })
        if (posted.postedAmount) await updateMutation.mutateAsync({ id: docRef.id, data: posted })
      }
      const isFinished = next.status === 'cleared' || next.status === 'bounced'
      const existing   = editId ? cheques.find(c => c.id === editId)?.calendarEventId : null
      if (isFinished) {
        await calSync.remove(existing)
        await updateOwnedCheque(propId, chequeId, { calendarEventId: null })
      } else {
        const eventId = await calSync.sync({ type: 'cheque', title: `Cheque due — ${buildingName} #${next.chequeNumber}`, description: formatCurrency(next.amount, currency), dueDate: next.dueDate, existingEventId: existing })
        if (eventId !== undefined) await updateOwnedCheque(propId, chequeId, { calendarEventId: eventId ?? null })
      }
      refresh(); onClose(); toast.success('Saved')
    } catch (err) { console.error(err); toast.error('Failed to save') }
  }

  const handleDelete = async () => {
    try {
      const c = cheques.find(x => x.id === editId)
      await calSync.remove(c?.calendarEventId)
      await reverseChequePosting({ cheque: c, incoming: true, sourceId: editId, label: `Rent cheque #${c?.chequeNumber || ''}`.trim() })
      await deleteMutation.mutateAsync(editId)
      refresh(); onClose(); toast.success('Deleted')
    } catch (err) { console.error(err); toast.error('Failed') }
  }

  return (
    <Modal open={open} onClose={onClose} title={editId ? 'Edit Cheque' : 'Add Cheque'}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input label="Cheque #" value={form.chequeNumber} onChange={e => setForm(f => ({ ...f, chequeNumber: e.target.value }))} />
          <Input label={`Amount (${currency})`} type="number" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Due Date" type="date" value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} />
          <Input label="Bank" value={form.bank} onChange={e => setForm(f => ({ ...f, bank: e.target.value }))} />
        </div>
        <Select label="Status" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
          <option value="pending">Pending</option>
          <option value="cleared">Cleared</option>
          <option value="bounced">Bounced</option>
        </Select>
        {accounts.length > 0 && (
          <AccountPicker label="Deposit into account (when cleared)" hint="Amount is added to this account's balance when cleared, reversed if un-cleared or deleted."
            accounts={accounts} value={form.accountId || ''} onChange={v => setForm(f => ({ ...f, accountId: v }))} noneLabel="None" />
        )}
        <div className="flex gap-3">
          {editId && <Button variant="destructive" onClick={handleDelete} className="flex-1">Delete</Button>}
          <Button onClick={handleSave} className="flex-1">Save Cheque</Button>
        </div>
      </div>
    </Modal>
  )
}

/* ── Maintenance Fee Section ─────────────────────────────────────────────── */
const QUARTERS       = ['Q1', 'Q2', 'Q3', 'Q4']
const QUARTER_LABELS = { Q1: 'Jan–Mar', Q2: 'Apr–Jun', Q3: 'Jul–Sep', Q4: 'Oct–Dec' }
const BLANK_FEE_Q    = { year: String(new Date().getFullYear()), quarter: 'Q1', amount: '', datePaid: '', receiptRef: '', receiptUrl: '', accountId: '', status: 'pending' }

// Debit the chosen account when (and only when) a fee is marked paid, reconciling
// against whatever was last posted so edits / status flips / deletes stay exact.
// Mirrors reconcileChequePosting/reverseChequePosting in utils/chequePosting.js,
// just keyed off status 'paid' instead of 'cleared'.
async function reconcileFeePosting({ prev, next, sourceId, label }) {
  const prevAcc = prev?.postedAccountId || ''
  const prevAmt = Number(prev?.postedAmount) || 0
  const nextAcc = (next.status === 'paid' && next.accountId) ? next.accountId : ''
  const nextAmt = nextAcc ? (Number(next.amount) || 0) : 0
  if (prevAcc === nextAcc && prevAmt === nextAmt) return { postedAccountId: nextAcc, postedAmount: nextAmt }
  if (prevAcc && prevAmt) await adjustAccountBalance(prevAcc, prevAmt, { reason: `${label} reversed`, sourceType: 'maintenance_fee', sourceId })
  if (nextAcc && nextAmt) await adjustAccountBalance(nextAcc, -nextAmt, { reason: label, sourceType: 'maintenance_fee', sourceId })
  return { postedAccountId: nextAcc, postedAmount: nextAmt }
}
async function reverseFeePosting({ fee, sourceId, label }) {
  const acc = fee?.postedAccountId || ''
  const amt = Number(fee?.postedAmount) || 0
  if (acc && amt) await adjustAccountBalance(acc, amt, { reason: `${label} removed`, sourceType: 'maintenance_fee', sourceId })
}

/* ── Owned Documents Hub — identical pattern to Rented DocumentsHub ─────────── */
function OwnedDocumentsHub({ documents, onAdd, onDelete, compact = false }) {
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: compact ? 14 : 14, boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: compact ? '12px 16px' : '16px 20px', borderBottom: documents.length > 0 ? '1px solid var(--rowline)' : 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: compact ? 8 : 12 }}>
          {!compact && (
            <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--accent-light)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <FileText size={18} color="var(--accent)" strokeWidth={1.6} />
            </div>
          )}
          <div>
            <p style={{ margin: 0, fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Documents</p>
            {documents.length > 0 && <p style={{ margin: '1px 0 0', fontSize: compact ? 11 : 12, color: 'var(--text-3)' }}>{documents.length} file{documents.length !== 1 ? 's' : ''}</p>}
          </div>
        </div>
        <button onClick={onAdd} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--accent)', background: 'transparent', border: '1.5px solid rgba(74,78,219,0.3)', padding: '5px 11px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit' }}>
          <Plus size={12} strokeWidth={2.5} /> Upload
        </button>
      </div>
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
                <div style={{ width: 36, height: 36, borderRadius: 10, background: `${typeInfo.color}12`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <FileText size={16} color={typeInfo.color} strokeWidth={1.8} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{document.name}</p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: typeInfo.color, background: `${typeInfo.color}12`, padding: '1px 7px', borderRadius: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{typeInfo.label}</span>
                    {date && <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>{date.toLocaleDateString('en', { day: 'numeric', month: 'short', year: '2-digit' })}</span>}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                  <a href={document.url} target="_blank" rel="noopener noreferrer" style={{ width: 30, height: 30, borderRadius: '50%', background: 'var(--accent-light)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)' }}>
                    <ExternalLink size={13} />
                  </a>
                  <button onClick={() => onDelete(document)} style={{ width: 30, height: 30, borderRadius: '50%', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)' }} className="md:opacity-0 md:group-hover:opacity-100 transition-opacity hover:text-[var(--danger)] hover:bg-[var(--danger-bg)]">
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

function MaintenanceFeeSection({ propId, currency }) {
  const [showForm, setShowForm]   = useState(false)
  const [editId, setEditId]       = useState(null)
  const [form, setForm]           = useState(BLANK_FEE_Q)
  const [receiptBusy, setReceiptBusy] = useState(false)
  const { fees, addMutation, updateMutation, deleteMutation } = useMaintenanceFees(propId)
  const { accounts: allAccounts } = useBankAccounts()
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === currency)

  const byYear = fees.reduce((acc, f) => {
    const y = f.year || new Date(f.date || Date.now()).getFullYear()
    if (!acc[y]) acc[y] = {}
    acc[y][f.quarter || 'Q1'] = f
    return acc
  }, {})
  const years     = Object.keys(byYear).sort((a, b) => b - a)
  const totalPaid = fees.filter(f => f.status === 'paid').reduce((s, f) => s + (f.amount || 0), 0)

  const openAdd  = (year, quarter) => { setForm({ ...BLANK_FEE_Q, ...(year ? { year: String(year) } : {}), ...(quarter ? { quarter } : {}) }); setEditId(null); setShowForm(true) }
  const openEdit = (f) => {
    setForm({ year: String(f.year || ''), quarter: f.quarter || 'Q1', amount: String(f.amount || ''), datePaid: toDateInput(f.datePaid), receiptRef: f.receiptRef || '', receiptUrl: f.receiptUrl || '', accountId: f.accountId || '', status: f.status || 'pending' })
    setEditId(f.id); setShowForm(true)
  }
  const handleSave = async () => {
    const next  = { ...form, year: Number(form.year), amount: Number(form.amount) || 0 }
    const label = `Maintenance fee ${next.quarter} ${next.year}`
    if (editId) {
      const prev   = fees.find(f => f.id === editId)
      const posted = await reconcileFeePosting({ prev, next, sourceId: editId, label })
      await updateMutation.mutateAsync({ id: editId, data: { ...next, ...posted } })
    } else {
      const docRef = await addMutation.mutateAsync({ ...next, postedAmount: 0, postedAccountId: '' })
      const posted = await reconcileFeePosting({ prev: null, next, sourceId: docRef.id, label })
      if (posted.postedAmount) await updateMutation.mutateAsync({ id: docRef.id, data: posted })
    }
    setShowForm(false); setEditId(null); toast.success('Saved')
  }
  const handleReceiptPick = async (file) => {
    setReceiptBusy(true)
    try {
      const oldUrl = form.receiptUrl
      const { url } = await uploadPropertyFile('owned', propId, `maintenance/${form.year}_${form.quarter}`, file)
      if (oldUrl) deleteFileByUrl(oldUrl)
      setForm(f => ({ ...f, receiptUrl: url }))
    } catch (err) { console.error(err); toast.error('Upload failed') }
    finally { setReceiptBusy(false) }
  }
  const handleReceiptDelete = async () => {
    setReceiptBusy(true)
    try {
      await deleteFileByUrl(form.receiptUrl)
      setForm(f => ({ ...f, receiptUrl: '' }))
    } catch (err) { console.error(err); toast.error('Delete failed') }
    finally { setReceiptBusy(false) }
  }

  return (
    <div style={{ ...CARD }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid var(--border)', background: 'rgba(240,140,46,0.03)' }}>
        <div>
          <p style={{ margin: '0 0 2px', fontSize: 10, fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.09em' }}>Maintenance</p>
          {totalPaid > 0 && <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: 'var(--success)' }}>{formatCurrencySmart(totalPaid, currency)} paid</p>}
        </div>
        <button onClick={() => openAdd()} style={{ display: 'flex', alignItems: 'center', gap: 5, height: 30, padding: '0 11px', borderRadius: 8, fontSize: 12, fontWeight: 700, background: 'var(--warning)', color: '#fff', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
          <Plus size={12} strokeWidth={2.5} /> Add
        </button>
      </div>

      {years.length > 0 ? (
        <div style={{ padding: '14px 20px' }}>
          {years.map(year => (
            <div key={year} style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-2)' }}>{year}</span>
                <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {QUARTERS.map(q => {
                  const fee = byYear[year]?.[q]
                  return (
                    <div key={q} onClick={() => fee ? openEdit(fee) : openAdd(year, q)}
                      style={{ borderRadius: 10, padding: '10px 8px', textAlign: 'center', cursor: 'pointer',
                        background: fee?.status === 'paid' ? 'var(--success-bg)' : fee ? 'var(--warning-bg)' : 'var(--surface-2)',
                        border: `1px ${fee ? 'solid' : 'dashed'} ${fee?.status === 'paid' ? 'var(--success-border)' : fee ? 'var(--warning-border)' : 'var(--border)'}` }}>
                      <p style={{ margin: 0, fontSize: 11, fontWeight: 700, color: 'var(--text-1)' }}>{q}</p>
                      <p style={{ margin: '1px 0 0', fontSize: 9.5, color: 'var(--text-3)' }}>{QUARTER_LABELS[q]}</p>
                      {fee ? (
                        <>
                          <p style={{ margin: '4px 0 0', fontSize: 11, fontWeight: 700, color: fee.status === 'paid' ? 'var(--success)' : 'var(--warning)' }}>{formatCurrencySmart(fee.amount, currency)}</p>
                          <p style={{ margin: '1px 0 0', fontSize: 9.5, fontWeight: 600, color: fee.status === 'paid' ? 'var(--success)' : 'var(--warning)' }}>{fee.status === 'paid' ? '✓ Paid' : 'Pending'}</p>
                        </>
                      ) : <p style={{ margin: '4px 0 0', fontSize: 10, color: 'var(--text-3)' }}>—</p>}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p style={{ fontSize: 12, color: 'var(--text-3)', textAlign: 'center', padding: '16px' }}>No maintenance fees logged yet</p>
      )}

      <Modal open={showForm} onClose={() => { setShowForm(false); setEditId(null) }} title={editId ? 'Edit Maintenance Fee' : 'Log Maintenance Fee'}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Year" type="number" value={form.year} onChange={e => setForm(f => ({ ...f, year: e.target.value }))} placeholder="2025" />
            <Select label="Quarter" value={form.quarter} onChange={e => setForm(f => ({ ...f, quarter: e.target.value }))}>
              {QUARTERS.map(q => <option key={q} value={q}>{q} — {QUARTER_LABELS[q]}</option>)}
            </Select>
          </div>
          <Input label={`Amount (${currency})`} type="number" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} placeholder="0" />
          <Select label="Status" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
          </Select>
          {accounts.length > 0 && (
            <AccountPicker label="Pay from account" hint="Deducted from this account's balance while status is Paid."
              accounts={accounts} value={form.accountId} onChange={v => setForm(f => ({ ...f, accountId: v }))} noneLabel="None" />
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Date Paid" type="date" value={form.datePaid} onChange={e => setForm(f => ({ ...f, datePaid: e.target.value }))} />
            <Input label="Receipt Ref" value={form.receiptRef} onChange={e => setForm(f => ({ ...f, receiptRef: e.target.value }))} />
          </div>
          <div>
            <p style={{ margin: '0 0 6px', fontSize: 11, fontWeight: 600, color: 'var(--text-2)' }}>Receipt File</p>
            <DocSlot url={form.receiptUrl} label="Receipt" busy={receiptBusy} onPick={handleReceiptPick} onDelete={handleReceiptDelete} />
          </div>
          <div className="flex gap-3">
            {editId && <Button variant="destructive" onClick={async () => {
              if (form.receiptUrl) deleteFileByUrl(form.receiptUrl)
              const fee = fees.find(f => f.id === editId)
              await reverseFeePosting({ fee, sourceId: editId, label: `Maintenance fee ${fee?.quarter} ${fee?.year}` })
              await deleteMutation.mutateAsync(editId)
              setShowForm(false); setEditId(null); toast.success('Removed')
            }} className="flex-1">Delete</Button>}
            <Button onClick={handleSave} className="flex-1">Save</Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

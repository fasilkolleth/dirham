import { useState, useMemo } from 'react'
import {
  Pencil, Trash2, HandCoins, Plus, History, Share2, X, Search,
  ChevronDown, ChevronUp, Check, Copy, CheckCircle2,
  Home, Zap, Utensils, Plane, Car, HeartPulse,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { EmptyState } from '@/components/shared/EmptyState'
import { FAB } from '@/components/shared/FAB'
import { useLending, useRepayments } from '@/hooks/useLending'
import { useBorrowing } from '@/hooks/useBorrowing'
import { useContacts } from '@/hooks/useContacts'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useApp } from '@/context/AppContext'
import { useCalendarSync } from '@/hooks/useCalendarSync'
import { updateLending } from '@/services/firestore'
import { formatCurrency, formatCurrencySmart } from '@/utils/currencyFormatter'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { formatDate, toDateInput } from '@/utils/dateHelpers'
import { isBackdatedSmsRisk } from '@/utils/smsRisk'
import { AccountPicker } from '@/components/shared/AccountPicker'
import toast from 'react-hot-toast'

const BLANK = {
  contactId: '', borrowerName: '', amountLent: '', dateLent: '',
  reason: '', repaymentPlan: 'lump_sum', agreedDueDate: '',
  notes: '', accountId: '', currency: '',
}
const BLANK_REPAY = { amount: '', date: '', notes: '' }

const fmt = (amount, currency) => formatCurrencySmart(amount, currency)

function getInitials(name = '') {
  return name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'
}

function getDueLabel(agreedDueDate) {
  if (!agreedDueDate) return null
  const due = new Date(agreedDueDate)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  due.setHours(0, 0, 0, 0)
  const diff = Math.round((due - today) / 86400000)
  if (diff < 0) return `Overdue by ${Math.abs(diff)} day${Math.abs(diff) === 1 ? '' : 's'}`
  if (diff === 0) return 'Due today'
  if (diff === 1) return 'Due tomorrow'
  return `Due in ${diff} days`
}

function getCategoryIcon(reason = '', size = 17) {
  const s = reason.toLowerCase()
  if (/rent|lease|apartment|flat|room|housing/.test(s)) return <Home size={size} />
  if (/bill|electric|dewa|sewa|water|utility|power|gas/.test(s)) return <Zap size={size} />
  if (/food|dinner|lunch|meal|restaurant|eat/.test(s)) return <Utensils size={size} />
  if (/travel|trip|flight|hotel|vacation|air/.test(s)) return <Plane size={size} />
  if (/medical|doctor|hospital|medicine|health/.test(s)) return <HeartPulse size={size} />
  if (/car|fuel|petrol|parking|transport/.test(s)) return <Car size={size} />
  return <HandCoins size={size} />
}

function buildDateLine(dateLent, agreedDueDate) {
  const parts = []
  if (dateLent) parts.push(formatDate(dateLent))
  if (agreedDueDate) parts.push(`Due ${formatDate(agreedDueDate)}`)
  return parts.join(' · ')
}

// ─── STATUS PILL ──────────────────────────────────────────────────────────────

function StatusPill({ status }) {
  const cfg = {
    active: { label: 'Active', bg: 'var(--accent-light)', color: 'var(--accent)' },
    partially_repaid: { label: 'Partial', bg: 'rgba(240,140,46,0.10)', color: 'var(--warning)' },
    settled: { label: 'Settled', bg: 'rgba(22,166,99,0.10)', color: 'var(--success)' },
  }
  const { label, bg, color } = cfg[status] || cfg.active
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold"
      style={{ background: bg, color }}
    >
      {label}
    </span>
  )
}

export default function LendingPage() {
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState(BLANK)
  const [deleteId, setDeleteId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [repayLendingId, setRepayLendingId] = useState(null)
  const [repayForm, setRepayForm] = useState(BLANK_REPAY)
  const [shareSlipGroup, setShareSlipGroup] = useState(null)
  const [editContactTarget, setEditContactTarget] = useState(null)
  const [showContactPicker, setShowContactPicker] = useState(false)
  const [isChangingContact, setIsChangingContact] = useState(false)

  const { lendings: allLendings, isLoading, addMutation, updateMutation, deleteMutation } = useLending()
  const { borrowings: allBorrowings } = useBorrowing()
  const { contacts, addMutation: addContactMutation, updateMutation: updateContactMutation } = useContacts()
  const { accounts: allAccounts } = useBankAccounts()
  const { activeCurrency } = useApp()
  const calSync = useCalendarSync()

  const lendings = allLendings.filter(l => normCurrency(l.currency) === activeCurrency)
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === activeCurrency)

  const groups = useMemo(() => {
    const contactMap = new Map(contacts.map(c => [c.id, c]))
    const groupMap = new Map()
    lendings.forEach(l => {
      const key = l.contactId || `name:${l.borrowerName || 'Unknown'}`
      if (!groupMap.has(key)) {
        const contact = l.contactId ? (contactMap.get(l.contactId) || null) : null
        groupMap.set(key, {
          key,
          contactId: l.contactId || null,
          name: contact?.name || l.borrowerName || 'Unknown',
          contact: contact || null,
          records: [],
        })
      }
      groupMap.get(key).records.push(l)
    })
    return Array.from(groupMap.values()).sort((a, b) => {
      const aOut = a.records.filter(r => r.status !== 'settled').reduce((s, r) => s + (r.balanceRemaining || 0), 0)
      const bOut = b.records.filter(r => r.status !== 'settled').reduce((s, r) => s + (r.balanceRemaining || 0), 0)
      return bOut - aOut
    })
  }, [lendings, contacts])

  const totalOutstanding = lendings.filter(l => l.status !== 'settled').reduce((s, l) => s + (l.balanceRemaining || 0), 0)
  const activePeopleCount = new Set(lendings.filter(l => l.status !== 'settled').map(l => l.contactId || l.borrowerName)).size

  const openFAB = () => { setIsChangingContact(false); setShowContactPicker(true) }
  const openChangeContact = () => { setIsChangingContact(true); setShowContactPicker(true) }

  const handleContactSelected = (contactId, contactName) => {
    setShowContactPicker(false)
    if (isChangingContact) {
      setForm(f => ({ ...f, contactId, borrowerName: contactName }))
    } else {
      setForm({ ...BLANK, currency: activeCurrency, contactId, borrowerName: contactName })
      setEditId(null)
      setShowForm(true)
    }
  }

  const handleContactAdded = async (name, phone) => {
    const docRef = await addContactMutation.mutateAsync({ name, phone: phone || '' })
    handleContactSelected(docRef.id, name)
  }

  const openAddForGroup = (group) => {
    setForm({ ...BLANK, currency: activeCurrency, contactId: group.contactId || '', borrowerName: group.name })
    setEditId(null)
    setShowForm(true)
  }

  const openEdit = (l) => {
    const contact = contacts.find(c => c.id === l.contactId)
    setForm({
      contactId: l.contactId || '',
      borrowerName: contact?.name || l.borrowerName || '',
      amountLent: String(l.amountLent || ''),
      dateLent: toDateInput(l.dateLent),
      reason: l.reason || '',
      repaymentPlan: l.repaymentPlan || 'lump_sum',
      agreedDueDate: toDateInput(l.agreedDueDate),
      notes: l.notes || '',
      accountId: l.accountId || '',
      currency: normCurrency(l.currency),
    })
    setEditId(l.id)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.borrowerName.trim() && !form.contactId) return toast.error('Select a person')
    setSaving(true)
    try {
      const data = { ...form, amountLent: Number(form.amountLent) || 0, currency: normCurrency(form.currency || activeCurrency) }
      let docId = editId
      if (editId) {
        await updateMutation.mutateAsync({ id: editId, data, prev: lendings.find(l => l.id === editId) })
      } else {
        const docRef = await addMutation.mutateAsync(data)
        docId = docRef.id
      }
      const existing = editId ? allLendings.find(l => l.id === editId)?.calendarEventId : null
      const eventId = await calSync.sync({
        type: 'lending',
        title: `Repayment due — ${data.borrowerName}`,
        description: `${formatCurrency(data.amountLent, data.currency)} lent`,
        dueDate: data.agreedDueDate,
        existingEventId: existing,
      })
      if (eventId !== undefined) await updateLending(docId, { calendarEventId: eventId ?? null })
      setShowForm(false)
      toast.success(editId ? 'Updated' : 'Lending added')
    } catch (err) { console.error(err); toast.error('Failed') }
    finally { setSaving(false) }
  }

  const handleDelete = async () => {
    try {
      const lending = allLendings.find(l => l.id === deleteId)
      await calSync.remove(lending?.calendarEventId)
      await deleteMutation.mutateAsync(lending || { id: deleteId })
      setDeleteId(null)
      toast.success('Removed')
    } catch (err) { console.error(err); toast.error('Failed') }
  }

  return (
    <>
      <div className="px-4 md:px-8 pt-4 md:pt-6 pb-28 md:pb-6 space-y-5 animate-fade-in">

        {/* Summary Banner */}
        {lendings.length > 0 && (
          <div
            className="overflow-hidden"
            style={{
              borderRadius: 'var(--radius-lg)',
              background: 'var(--brand-gradient)',
              boxShadow: 'var(--brand-glow)',
            }}
          >
            <div className="px-5 py-5 flex items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold mb-2 uppercase tracking-widest" style={{ color: 'rgba(255,255,255,0.60)' }}>
                  Total Outstanding
                </p>
                <p className="font-extrabold text-white" style={{ fontSize: 30, letterSpacing: '-0.04em', lineHeight: 1 }}>
                  {fmt(totalOutstanding, activeCurrency)}
                </p>
              </div>
              <div className="flex gap-5 shrink-0 pb-0.5">
                <div className="text-right">
                  <p className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.60)' }}>People</p>
                  <p className="text-2xl font-extrabold text-white">{activePeopleCount}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.60)' }}>Active</p>
                  <p className="text-2xl font-extrabold text-white">
                    {lendings.filter(l => l.status !== 'settled').length}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {!isLoading && lendings.length === 0 && (
          <EmptyState
            icon={<HandCoins size={26} />}
            title="No loans tracked"
            description="Track money you've lent, grouped by person"
            action={<Button onClick={openFAB}>Add Lending</Button>}
          />
        )}

        {groups.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:items-start">
            {groups.map(group => (
              <PersonGroupCard
                key={group.key}
                group={group}
                activeCurrency={activeCurrency}
                onAddRecord={() => openAddForGroup(group)}
                onEditRecord={openEdit}
                onDeleteRecord={id => setDeleteId(id)}
                onRepay={id => { setRepayLendingId(id); setRepayForm(BLANK_REPAY) }}
                onShareSlip={() => setShareSlipGroup(group)}
                onEditContact={() => setEditContactTarget(
                  group.contact
                    ? group.contact
                    : { id: null, name: group.name, records: group.records }
                )}
              />
            ))}
          </div>
        )}
      </div>

      <FAB onClick={openFAB} label="Add lending" />

      <ContactPickerModal
        open={showContactPicker}
        onClose={() => setShowContactPicker(false)}
        contacts={contacts}
        suggestions={[...new Set([
          ...allLendings.map(l => l.borrowerName).filter(Boolean),
          ...allBorrowings.map(b => b.lenderName).filter(Boolean),
        ])]}
        onSelect={handleContactSelected}
        onAddNew={handleContactAdded}
      />

      <LendingFormModal
        open={showForm}
        onClose={() => setShowForm(false)}
        editId={editId}
        form={form}
        setForm={setForm}
        onSave={handleSave}
        saving={saving}
        accounts={accounts}
        activeCurrency={activeCurrency}
        onChangeContact={openChangeContact}
      />

      {editContactTarget && (
        <EditContactModal
          contact={editContactTarget}
          onClose={() => setEditContactTarget(null)}
          onSave={async (name) => {
            try {
              if (editContactTarget.id) {
                // Real contact doc — update it
                await updateContactMutation.mutateAsync({ id: editContactTarget.id, data: { name } })
              } else {
                // Legacy records — update borrowerName on every record in the group
                await Promise.all(
                  (editContactTarget.records || []).map(r => updateLending(r.id, { borrowerName: name }))
                )
              }
              setEditContactTarget(null)
              toast.success('Name updated')
            } catch (err) { console.error(err); toast.error('Failed') }
          }}
        />
      )}

      {shareSlipGroup && (
        <ShareSlipModal
          group={shareSlipGroup}
          activeCurrency={activeCurrency}
          onClose={() => setShareSlipGroup(null)}
        />
      )}

      {repayLendingId && (
        <RepayModal
          lendingId={repayLendingId}
          accounts={accounts}
          currency={activeCurrency}
          defaultAccountId={lendings.find(l => l.id === repayLendingId)?.accountId}
          form={repayForm}
          setForm={setRepayForm}
          onClose={() => setRepayLendingId(null)}
        />
      )}

      <ConfirmModal
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Record?"
        description="This will remove the lending record and all repayments."
        loading={deleteMutation.isPending}
      />
    </>
  )
}

// ─── Person Group Card ────────────────────────────────────────────────────────

function PersonGroupCard({ group, activeCurrency, onAddRecord, onEditRecord, onDeleteRecord, onRepay, onShareSlip, onEditContact }) {
  const { name, records, contact } = group
  const [expanded, setExpanded] = useState(false)
  const [showSettled, setShowSettled] = useState(false)

  const activeRecords = records.filter(r => r.status !== 'settled')
  const settledRecords = records.filter(r => r.status === 'settled')
  const allSettled = activeRecords.length === 0
  const totalOutstanding = activeRecords.reduce((s, r) => s + (r.balanceRemaining || 0), 0)

  return (
    <Card style={{ borderTop: allSettled ? '3px solid var(--success)' : '3px solid var(--accent)' }}>
      <CardContent className="pt-4">

        {/* Header — same pattern as AccountCard */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div
              className="w-11 h-11 rounded-full flex items-center justify-center text-sm font-extrabold text-white shrink-0 select-none"
              style={{
                background: allSettled
                  ? 'linear-gradient(135deg, #16A663 0%, #0E8A50 100%)'
                  : 'var(--brand-gradient)',
              }}
            >
              {allSettled ? <CheckCircle2 size={20} /> : getInitials(name)}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--text-1)] truncate">{name}</p>
              <p className="text-xs text-[var(--text-2)]">
                {allSettled
                  ? 'All cleared'
                  : `${activeRecords.length} active ${activeRecords.length === 1 ? 'record' : 'records'}`
                }
              </p>
            </div>
          </div>
          <button
            onClick={onEditContact}
            className="text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors shrink-0"
            title="Edit name"
          >
            <Pencil size={15} />
          </button>
        </div>

        {/* Outstanding / all-cleared — same as "Balance" section in AccountCard */}
        {!allSettled ? (
          <div className="mt-5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-3)]">Outstanding</p>
            <p className="text-[1.7rem] leading-tight font-bold tracking-tight mt-1" style={{ color: 'var(--accent)' }}>
              {fmt(totalOutstanding, activeCurrency)}
            </p>
          </div>
        ) : (
          <div className="mt-4">
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold"
              style={{ background: 'rgba(22,166,99,0.10)', color: 'var(--success)' }}
            >
              <CheckCircle2 size={13} />
              All cleared
            </span>
          </div>
        )}

        {/* Toggle footer — border only when collapsed; expanded records have their own top borders */}
        <div className={`mt-4 pt-3 flex items-center justify-between gap-2 ${!expanded ? 'border-t border-[var(--border)]' : ''}`}>
          <button
            onClick={() => setExpanded(v => !v)}
            className="flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity"
          >
            {expanded
              ? <>Hide records <ChevronUp size={13} /></>
              : <>View records <ChevronDown size={13} /></>
            }
          </button>
          <div className="flex items-center gap-3">
            {activeRecords.length > 0 && (
              <button
                onClick={onShareSlip}
                className="flex items-center gap-1 text-xs font-medium text-[var(--text-3)] hover:text-[var(--text-1)] transition-colors"
              >
                <Share2 size={13} /> Share
              </button>
            )}
            <button
              onClick={onAddRecord}
              className="flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity"
            >
              <Plus size={13} /> Add
            </button>
          </div>
        </div>

        {/* Expanded: record rows — same style as AccountActivity rows */}
        {expanded && (
          <div className="mt-1">
            {activeRecords.map(r => (
              <RecordRow
                key={r.id}
                lending={r}
                onEdit={() => onEditRecord(r)}
                onDelete={() => onDeleteRecord(r.id)}
                onRepay={() => onRepay(r.id)}
              />
            ))}

            {settledRecords.length > 0 && (
              <div className="mt-2">
                <button
                  onClick={() => setShowSettled(s => !s)}
                  className="flex items-center gap-1 text-xs font-medium text-[var(--text-3)] hover:opacity-80 transition-opacity py-1"
                >
                  {showSettled ? 'Hide' : 'Show'} {settledRecords.length} settled {settledRecords.length === 1 ? 'record' : 'records'}
                  {showSettled ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
                {showSettled && settledRecords.map(r => (
                  <RecordRow
                    key={r.id}
                    lending={r}
                    onEdit={() => onEditRecord(r)}
                    onDelete={() => onDeleteRecord(r.id)}
                    onRepay={() => onRepay(r.id)}
                    isSettled
                  />
                ))}
              </div>
            )}
          </div>
        )}

      </CardContent>
    </Card>
  )
}

// ─── Record Row ───────────────────────────────────────────────────────────────

function RecordRow({ lending, onEdit, onDelete, onRepay, isSettled = false }) {
  const cur = normCurrency(lending.currency)
  const isPartial = lending.status === 'partially_repaid'
  const dueLabel = !isSettled ? getDueLabel(lending.agreedDueDate) : null
  const isOverdue = dueLabel?.startsWith('Overdue')
  const repaidPct = lending.amountLent > 0
    ? Math.round(((lending.totalRepaid || 0) / lending.amountLent) * 100)
    : 0

  const displayAmount = isSettled ? fmt(lending.amountLent, cur) : fmt(lending.balanceRemaining, cur)
  const amountColor = isSettled ? 'var(--text-3)' : isPartial ? 'var(--warning)' : 'var(--accent-text)'
  const statusLabel = isSettled ? 'Settled' : isPartial ? `${repaidPct}% repaid` : 'Active'
  const statusColor = isSettled ? 'var(--success)' : isPartial ? 'var(--warning)' : 'var(--success)'
  const secondaryText = isSettled
    ? (lending.dateLent ? formatDate(lending.dateLent) : 'No date')
    : (dueLabel || (lending.dateLent && formatDate(lending.dateLent)) || '')

  return (
    <div className="flex items-start gap-2.5 py-3 border-t border-[var(--border)]">

      {/* Category icon — vertically centered across both text rows */}
      <div
        className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5"
        style={{
          background: isSettled ? 'rgba(22,166,99,0.10)' : 'var(--accent-light)',
          color: isSettled ? 'var(--success)' : 'var(--accent)',
        }}
      >
        {getCategoryIcon(lending.reason || '', 13)}
      </div>

      {/* Two-row content block */}
      <div className="flex-1 min-w-0">

        {/* Row 1: Reason (left) + Amount (right) */}
        <div className="flex items-baseline justify-between gap-3">
          <p className={`text-sm font-medium truncate ${isSettled ? 'text-[var(--text-2)]' : 'text-[var(--text-1)]'}`}>
            {lending.reason || 'Unnamed record'}
          </p>
          <span
            className="text-sm font-semibold tabular-nums shrink-0"
            style={{ color: amountColor }}
          >
            {displayAmount}
          </span>
        </div>

        {/* Row 2: Date/due + status (left) + actions (right) */}
        <div className="flex items-center mt-1 gap-1">
          {secondaryText && (
            <span
              className="text-[11px] truncate"
              style={{ color: isOverdue ? 'var(--danger)' : 'var(--text-3)' }}
            >
              {secondaryText}
            </span>
          )}
          <span className="text-[10px] font-bold uppercase tracking-wide shrink-0" style={{ color: statusColor }}>
            · {statusLabel}
          </span>

          <div className="flex-1" />

          {onRepay && (
            <button
              onClick={onRepay}
              className="p-1 rounded transition-colors"
              style={{ color: 'var(--text-3)' }}
              onMouseEnter={e => e.currentTarget.style.color = 'var(--accent-text)'}
              onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
              title={isSettled ? 'Repayments' : 'Record repayment'}
            >
              {isSettled ? <History size={13} /> : <Plus size={13} />}
            </button>
          )}
          <button
            onClick={onEdit}
            className="p-1 rounded transition-colors"
            style={{ color: 'var(--text-3)' }}
            onMouseEnter={e => e.currentTarget.style.color = 'var(--accent-text)'}
            onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
          >
            <Pencil size={12} />
          </button>
          <button
            onClick={onDelete}
            className="p-1 rounded transition-colors"
            style={{ color: 'var(--text-3)' }}
            onMouseEnter={e => e.currentTarget.style.color = 'var(--danger)'}
            onMouseLeave={e => e.currentTarget.style.color = 'var(--text-3)'}
          >
            <Trash2 size={12} />
          </button>
        </div>

      </div>
    </div>
  )
}

// ─── Contact Picker Modal ─────────────────────────────────────────────────────

function ContactPickerModal({ open, onClose, contacts, suggestions = [], onSelect, onAddNew }) {
  const [search, setSearch] = useState('')
  const [showNewForm, setShowNewForm] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [saving, setSaving] = useState(false)

  const q = search.toLowerCase()
  const filteredContacts = contacts.filter(c => c.name.toLowerCase().includes(q))
  // Suggestions = unique names from existing records not already in contacts
  const contactNames = new Set(contacts.map(c => c.name.toLowerCase()))
  const filteredSuggestions = suggestions.filter(
    n => !contactNames.has(n.toLowerCase()) && n.toLowerCase().includes(q)
  )

  const handleAddNew = async () => {
    if (!newName.trim()) return toast.error('Enter a name')
    setSaving(true)
    try {
      await onAddNew(newName.trim(), newPhone.trim())
      setNewName(''); setNewPhone(''); setShowNewForm(false)
    } catch (err) { console.error(err); toast.error('Failed to add person') }
    finally { setSaving(false) }
  }

  const handleClose = () => { setSearch(''); setShowNewForm(false); setNewName(''); setNewPhone(''); onClose() }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
      <div
        className="absolute inset-0"
        style={{ background: 'rgba(0,0,0,0.50)', backdropFilter: 'blur(4px)' }}
        onClick={handleClose}
      />
      <div
        className="relative w-full md:max-w-md flex flex-col rounded-t-3xl md:rounded-2xl overflow-hidden"
        style={{ background: 'var(--surface-1)', maxHeight: '82vh' }}
      >
        <div className="flex items-center justify-between px-5 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
          {showNewForm ? (
            <button onClick={() => setShowNewForm(false)} className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--accent)' }}>
              ← Back
            </button>
          ) : (
            <h2 className="text-base font-bold text-[var(--text-1)]">Who are you lending to?</h2>
          )}
          <button onClick={handleClose} className="w-8 h-8 flex items-center justify-center rounded-full transition-colors" style={{ color: 'var(--text-3)' }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
            onMouseLeave={e => { e.currentTarget.style.background = ''; e.currentTarget.style.color = 'var(--text-3)' }}>
            <X size={18} />
          </button>
        </div>

        {showNewForm ? (
          <div className="p-5 space-y-4 overflow-y-auto">
            <Input label="Name" value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Osama Khalid" autoFocus />
            <Input label="Phone (optional)" value={newPhone} onChange={e => setNewPhone(e.target.value)} placeholder="+971 50 000 0000" />
            <div className="flex gap-3">
              <Button variant="secondary" onClick={() => setShowNewForm(false)} className="flex-1">Cancel</Button>
              <Button onClick={handleAddNew} disabled={saving} className="flex-1">{saving ? 'Adding…' : 'Add & Select'}</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col overflow-hidden min-h-0">
            <div className="px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--rowline)' }}>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-3)' }} />
                <input
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-xl outline-none"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-1)' }}
                  placeholder="Search people…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="overflow-y-auto flex-1">
              {/* Saved contacts */}
              {filteredContacts.map(c => (
                <button key={c.id} onClick={() => onSelect(c.id, c.name)}
                  className="w-full flex items-center gap-3 px-5 py-3.5 transition-colors text-left"
                  style={{ borderBottom: '1px solid var(--rowline)' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                  onMouseLeave={e => e.currentTarget.style.background = ''}>
                  <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 select-none"
                    style={{ background: 'var(--brand-gradient)' }}>
                    {getInitials(c.name)}
                  </div>
                  <span className="text-sm font-semibold text-[var(--text-1)]">{c.name}</span>
                </button>
              ))}

              {/* Names from existing lending records */}
              {filteredSuggestions.length > 0 && (
                <>
                  {filteredContacts.length > 0 && (
                    <p className="px-5 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-widest" style={{ color: 'var(--text-3)' }}>
                      From your records
                    </p>
                  )}
                  {filteredSuggestions.map(name => (
                    <button key={name} onClick={() => onSelect('', name)}
                      className="w-full flex items-center gap-3 px-5 py-3.5 transition-colors text-left"
                      style={{ borderBottom: '1px solid var(--rowline)' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                      onMouseLeave={e => e.currentTarget.style.background = ''}>
                      <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 select-none"
                        style={{ background: 'linear-gradient(135deg, #8A8DFF 0%, #5B5FEF 100%)' }}>
                        {getInitials(name)}
                      </div>
                      <span className="text-sm font-semibold text-[var(--text-1)]">{name}</span>
                    </button>
                  ))}
                </>
              )}

              {filteredContacts.length === 0 && filteredSuggestions.length === 0 && search && (
                <p className="px-5 py-4 text-sm" style={{ color: 'var(--text-3)' }}>No match for "{search}"</p>
              )}

              {/* Add new person */}
              <button onClick={() => { setNewName(search); setShowNewForm(true) }}
                className="w-full flex items-center gap-3 px-5 py-4 transition-colors text-left"
                onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                onMouseLeave={e => e.currentTarget.style.background = ''}>
                <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: 'var(--surface-2)', border: '2px dashed var(--border)' }}>
                  <Plus size={16} style={{ color: 'var(--text-3)' }} />
                </div>
                <span className="text-sm font-semibold" style={{ color: 'var(--accent)' }}>
                  {search ? `Add "${search}" as new person` : 'Add new person'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Lending Form Modal ───────────────────────────────────────────────────────

function LendingFormModal({ open, onClose, editId, form, setForm, onSave, saving, accounts, activeCurrency, onChangeContact }) {
  const contactName = form.borrowerName || ''
  return (
    <Modal open={open} onClose={onClose} title={editId ? 'Edit Record' : 'Add Record'}>
      <div className="space-y-4">
        <div>
          <p className="text-xs font-semibold mb-1.5 uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Person</p>
          <button onClick={onChangeContact}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-colors"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 select-none"
              style={{ background: 'var(--brand-gradient)' }}>
              {getInitials(contactName)}
            </div>
            <span className="text-sm font-semibold flex-1" style={{ color: contactName ? 'var(--text-1)' : 'var(--text-3)' }}>
              {contactName || 'Select person'}
            </span>
            <ChevronDown size={16} style={{ color: 'var(--text-3)' }} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label={`Amount (${form.currency || activeCurrency})`} type="number" value={form.amountLent} onChange={e => setForm(f => ({ ...f, amountLent: e.target.value }))} />
          <Input label="Date Lent" type="date" value={form.dateLent} onChange={e => setForm(f => ({ ...f, dateLent: e.target.value }))} />
        </div>
        <Select label="Currency" value={form.currency || activeCurrency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
          {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
        </Select>
        {accounts.length > 0 && (
          <AccountPicker label="Paid from account (optional)" hint="Only if you actually paid cash out now. Leave blank for money simply owed to you."
            accounts={accounts} value={form.accountId} onChange={v => setForm(f => ({ ...f, accountId: v }))} noneLabel="None" />
        )}
        <Input label="Reason" value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. Apartment registration, trip expenses" />
        <div className="grid grid-cols-2 gap-3">
          <Select label="Repayment Plan" value={form.repaymentPlan} onChange={e => setForm(f => ({ ...f, repaymentPlan: e.target.value }))}>
            <option value="lump_sum">Lump Sum</option>
            <option value="installments">Installments</option>
          </Select>
          <Input label="Due Date" type="date" value={form.agreedDueDate} onChange={e => setForm(f => ({ ...f, agreedDueDate: e.target.value }))} />
        </div>
        <Textarea label="Notes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={onSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}

// ─── Edit Contact Modal ───────────────────────────────────────────────────────

function EditContactModal({ contact, onClose, onSave }) {
  const [name, setName] = useState(contact.name || '')
  const [saving, setSaving] = useState(false)
  const handleSave = async () => {
    if (!name.trim()) return toast.error('Enter a name')
    setSaving(true)
    try { await onSave(name.trim()) } finally { setSaving(false) }
  }
  return (
    <Modal open onClose={onClose} title="Edit Person Name">
      <div className="space-y-4">
        <Input label="Name" value={name} onChange={e => setName(e.target.value)} autoFocus />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}

// ─── Share Slip Modal ─────────────────────────────────────────────────────────

function ShareSlipModal({ group, activeCurrency, onClose }) {
  const { name, records } = group
  const [copied, setCopied] = useState(false)

  const activeRecords = records.filter(r => r.status !== 'settled')
  const totalOutstanding = activeRecords.reduce((s, r) => s + (r.balanceRemaining || 0), 0)
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

  const buildShareText = () => {
    const lines = [
      `💰 Payment Statement`,
      `Nest Finance · ${today}`,
      ``,
      `Outstanding balances for ${name}`,
      `${'─'.repeat(34)}`,
    ]
    activeRecords.forEach(r => {
      const cur = normCurrency(r.currency)
      lines.push(``)
      lines.push(r.reason || 'Unnamed record')
      lines.push(`  Lent:    ${formatCurrency(r.amountLent, cur)}`)
      if ((r.totalRepaid || 0) > 0) lines.push(`  Repaid:  ${formatCurrency(r.totalRepaid, cur)}`)
      lines.push(`  Balance: ${formatCurrency(r.balanceRemaining, cur)}`)
      if (r.agreedDueDate) lines.push(`  Due:     ${formatDate(r.agreedDueDate)}`)
    })
    lines.push(``)
    lines.push(`${'─'.repeat(34)}`)
    lines.push(`TOTAL OUTSTANDING: ${formatCurrency(totalOutstanding, activeCurrency)}`)
    return lines.join('\n')
  }

  const handleCopy = async () => {
    await navigator.clipboard.writeText(buildShareText())
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
    toast.success('Copied to clipboard')
  }

  const handleShare = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: `Payment Statement — ${name}`, text: buildShareText() }) }
      catch (err) { if (err.name !== 'AbortError') handleCopy() }
    } else { handleCopy() }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
      <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.50)', backdropFilter: 'blur(4px)' }} onClick={onClose} />
      <div className="relative w-full md:max-w-sm flex flex-col rounded-t-3xl md:rounded-2xl overflow-hidden" style={{ background: 'var(--surface-1)', maxHeight: '90vh' }}>
        <button onClick={onClose} className="absolute top-4 right-4 z-10 w-8 h-8 flex items-center justify-center rounded-full" style={{ background: 'rgba(0,0,0,0.22)', color: '#fff' }}>
          <X size={16} />
        </button>
        <div className="overflow-y-auto flex-1">
          <div className="px-6 pt-8 pb-7 text-center" style={{ background: 'var(--brand-gradient)' }}>
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-3" style={{ background: 'rgba(255,255,255,0.18)', backdropFilter: 'blur(8px)' }}>
              <HandCoins size={22} className="text-white" />
            </div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'rgba(255,255,255,0.72)' }}>Payment Statement</p>
            <p className="text-white text-sm">{today}</p>
          </div>
          <div className="px-5 pt-5 pb-4" style={{ borderBottom: '1px solid var(--rowline)' }}>
            <p className="text-[10px] uppercase tracking-widest mb-2" style={{ color: 'var(--text-3)' }}>Prepared for</p>
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white shrink-0 select-none"
                style={{ background: 'var(--brand-gradient)' }}>
                {getInitials(name)}
              </div>
              <p className="text-xl font-extrabold text-[var(--text-1)]" style={{ letterSpacing: '-0.03em' }}>{name}</p>
            </div>
          </div>
          <div className="px-5 pt-4 pb-2">
            <p className="text-[10px] uppercase tracking-widest mb-4" style={{ color: 'var(--text-3)' }}>Outstanding Balances</p>
            <div className="space-y-5">
              {activeRecords.map((r, i) => {
                const cur = normCurrency(r.currency)
                const progress = r.amountLent > 0 ? Math.min(100, ((r.totalRepaid || 0) / r.amountLent) * 100) : 0
                return (
                  <div key={r.id}>
                    {i > 0 && <div style={{ height: 1, background: 'var(--rowline)', marginBottom: 20 }} />}
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <p className="text-sm font-semibold text-[var(--text-1)]">{r.reason || 'Unnamed record'}</p>
                      <p className="font-bold text-sm shrink-0" style={{ color: 'var(--warning)' }}>{fmt(r.balanceRemaining, cur)}</p>
                    </div>
                    <div className="grid grid-cols-3 gap-2 mb-2.5">
                      <div>
                        <p className="text-[10px]" style={{ color: 'var(--text-3)' }}>Lent</p>
                        <p className="text-sm font-semibold text-[var(--text-1)]">{fmt(r.amountLent, cur)}</p>
                      </div>
                      <div>
                        <p className="text-[10px]" style={{ color: 'var(--text-3)' }}>Repaid</p>
                        <p className="text-sm font-semibold" style={{ color: 'var(--success)' }}>{fmt(r.totalRepaid || 0, cur)}</p>
                      </div>
                      <div>
                        <p className="text-[10px]" style={{ color: 'var(--text-3)' }}>Balance</p>
                        <p className="text-sm font-semibold" style={{ color: 'var(--warning)' }}>{fmt(r.balanceRemaining, cur)}</p>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden mb-2" style={{ background: 'var(--surface-2)' }}>
                      <div className="h-full rounded-full" style={{ width: `${progress}%`, background: 'var(--brand-gradient)' }} />
                    </div>
                    {r.agreedDueDate && <p className="text-xs" style={{ color: 'var(--text-3)' }}>Due: {formatDate(r.agreedDueDate)}</p>}
                  </div>
                )
              })}
            </div>
          </div>
          <div className="mx-5 my-4 px-5 py-4 rounded-2xl" style={{ background: 'linear-gradient(135deg, rgba(74,78,219,0.08) 0%, rgba(123,127,255,0.08) 100%)', border: '1px solid rgba(74,78,219,0.18)' }}>
            <p className="text-xs mb-1" style={{ color: 'var(--text-3)' }}>Total Outstanding</p>
            <p className="text-2xl font-extrabold" style={{ color: 'var(--accent)', letterSpacing: '-0.03em' }}>
              {fmt(totalOutstanding, activeCurrency)}
            </p>
          </div>
        </div>
        <div className="px-5 py-4 flex gap-3 shrink-0" style={{ borderTop: '1px solid var(--border)' }}>
          <button onClick={handleCopy} className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-1)' }}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? 'Copied!' : 'Copy Text'}
          </button>
          <button onClick={handleShare} className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold text-white"
            style={{ background: 'var(--brand-gradient)' }}>
            <Share2 size={15} />
            Share
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── Repay Modal ──────────────────────────────────────────────────────────────

function RepayModal({ lendingId, accounts = [], currency, defaultAccountId, form, setForm, onClose }) {
  const { addMutation, deleteMutation, repayments } = useRepayments(lendingId)
  const [saving, setSaving] = useState(false)
  const [toAccountId, setToAccountId] = useState(defaultAccountId || (accounts.length === 1 ? accounts[0].id : ''))

  const handleSave = async () => {
    if (!form.amount) return toast.error('Enter repayment amount')
    setSaving(true)
    try {
      await addMutation.mutateAsync({ amount: Number(form.amount), date: form.date || new Date().toISOString().split('T')[0], notes: form.notes, accountId: toAccountId || '' })
      toast.success('Repayment recorded')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed') }
    finally { setSaving(false) }
  }

  // A wrong repayment (e.g. linked from the wrong bank SMS) comes off here;
  // the loan's total is recounted and any balance posting reversed.
  const handleDelete = async (r) => {
    if (!window.confirm(`Delete the ${formatCurrency(r.amount, currency)} repayment of ${formatDate(r.date)}?`)) return
    try {
      await deleteMutation.mutateAsync(r.id)
      toast.success('Repayment deleted')
    } catch (err) { console.error(err); toast.error('Failed to delete') }
  }

  return (
    <Modal open onClose={onClose} title="Record Repayment">
      <div className="space-y-4">
        <Input label={`Amount (${currency})`} type="number" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} />
        <Input label="Date" type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
        {accounts.length > 0 && (
          <div>
            <AccountPicker label="Deposit to account" hint="The money received is added to this account's balance." accounts={accounts} value={toAccountId} onChange={setToAccountId} noneLabel="None" />
            {isBackdatedSmsRisk(form.date, toAccountId, accounts) && (
              <p className="text-xs text-[var(--warning)] mt-1.5">
                This already happened — if the bank already texted you about it, leave this blank and use "Link to a loan" from Bank Balances → Review instead.
              </p>
            )}
          </div>
        )}
        <Input label="Notes (optional)" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        {repayments?.length > 0 && (
          <div className="pt-3" style={{ borderTop: '1px solid var(--border)' }}>
            <p className="section-label mb-2">Previous Repayments</p>
            <div className="space-y-1.5">
              {repayments.map(r => (
                <div key={r.id} className="flex items-center gap-2 text-xs">
                  <span className="flex-1 min-w-0 truncate" style={{ color: 'var(--text-3)' }}>
                    {formatDate(r.date)}{r.note || r.notes ? ` · ${r.note || r.notes}` : ''}
                  </span>
                  <span className="font-semibold" style={{ color: 'var(--success)' }}>{formatCurrency(r.amount, currency)}</span>
                  <button onClick={() => handleDelete(r)} disabled={deleteMutation.isPending} aria-label="Delete repayment"
                    className="p-1.5 -mr-1 rounded text-[var(--text-3)] hover:text-[var(--danger)] transition-colors">
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}

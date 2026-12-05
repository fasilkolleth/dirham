import { useState, useMemo } from 'react'
import {
  Pencil, Trash2, CreditCard, Plus, X, Search,
  ChevronDown, ChevronUp, CheckCircle2, Clock,
  Home, Car, Smartphone, Building2,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Input, Textarea, Select } from '@/components/ui/Input'
import { EmptyState } from '@/components/shared/EmptyState'
import { FAB } from '@/components/shared/FAB'
import { BankLogo } from '@/components/shared/BankLogo'
import { AccountPicker } from '@/components/shared/AccountPicker'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useEMI } from '@/hooks/useEMI'
import { useApp } from '@/context/AppContext'
import { useCalendarSync } from '@/hooks/useCalendarSync'
import { updateEMI } from '@/services/firestore'
import { formatCurrency, formatCurrencySmart } from '@/utils/currencyFormatter'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { formatDate, toDateInput } from '@/utils/dateHelpers'
import toast from 'react-hot-toast'

const BLANK = {
  lender: '', purpose: '', startDate: '', endDate: '',
  monthlyAmount: '', totalAmount: '', notes: '', currency: '', accountId: '',
}

const fmt = (amount, currency) => formatCurrencySmart(amount, currency)

function getPurposeIcon(purpose = '', size = 13) {
  const s = purpose.toLowerCase()
  if (/car|vehicle|auto|bike|motor/.test(s)) return <Car size={size} />
  if (/home|house|mortgage|property|flat|apartment/.test(s)) return <Home size={size} />
  if (/phone|mobile|device|laptop|gadget/.test(s)) return <Smartphone size={size} />
  if (/office|business|commercial/.test(s)) return <Building2 size={size} />
  return <CreditCard size={size} />
}

function getMonthsLabel(emi) {
  if (emi.status === 'closed') return 'Paid off'
  if (emi.monthsRemaining === null || emi.monthsRemaining === undefined) return ''
  if (emi.monthsRemaining <= 0) return 'Ending soon'
  return `${emi.monthsRemaining}m remaining`
}

export default function EMIPage() {
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState(BLANK)
  const [deleteId, setDeleteId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [showBankPicker, setShowBankPicker] = useState(false)
  const [isChangingBank, setIsChangingBank] = useState(false)
  const [editBankTarget, setEditBankTarget] = useState(null) // { lender, emis }

  const { emis: allEmis, isLoading, addMutation, updateMutation, deleteMutation } = useEMI()
  const { activeCurrency } = useApp()
  const calSync = useCalendarSync()

  const emis = allEmis.filter(e => normCurrency(e.currency) === activeCurrency)

  const groups = useMemo(() => {
    const groupMap = new Map()
    emis.forEach(e => {
      const key = e.lender || 'Unknown'
      if (!groupMap.has(key)) groupMap.set(key, { lender: key, emis: [] })
      groupMap.get(key).emis.push(e)
    })
    return Array.from(groupMap.values()).sort((a, b) => {
      const aEndingSoon = a.emis.some(e => e.status === 'ending_soon') ? 0 : 1
      const bEndingSoon = b.emis.some(e => e.status === 'ending_soon') ? 0 : 1
      if (aEndingSoon !== bEndingSoon) return aEndingSoon - bEndingSoon
      const aM = a.emis.filter(e => e.status !== 'closed').reduce((s, e) => s + (e.monthlyAmount || 0), 0)
      const bM = b.emis.filter(e => e.status !== 'closed').reduce((s, e) => s + (e.monthlyAmount || 0), 0)
      return bM - aM
    })
  }, [emis])

  const totalMonthly = emis.filter(e => e.status !== 'closed').reduce((s, e) => s + (e.monthlyAmount || 0), 0)
  const activeBanks = groups.filter(g => g.emis.some(e => e.status !== 'closed')).length
  const activeCount = emis.filter(e => e.status !== 'closed').length

  const existingLenders = useMemo(() => [...new Set(allEmis.map(e => e.lender).filter(Boolean))], [allEmis])

  const openFAB = () => { setIsChangingBank(false); setShowBankPicker(true) }
  const openChangeBank = () => { setIsChangingBank(true); setShowBankPicker(true) }

  const handleBankSelected = (lender) => {
    setShowBankPicker(false)
    if (isChangingBank) {
      setForm(f => ({ ...f, lender }))
    } else {
      setForm({ ...BLANK, currency: activeCurrency, lender })
      setEditId(null)
      setShowForm(true)
    }
  }

  const openAddForGroup = (group) => {
    setForm({ ...BLANK, currency: activeCurrency, lender: group.lender })
    setEditId(null)
    setShowForm(true)
  }

  const openEdit = (emi) => {
    setForm({
      lender: emi.lender || '',
      purpose: emi.purpose || '',
      startDate: toDateInput(emi.startDate),
      endDate: toDateInput(emi.endDate),
      monthlyAmount: String(emi.monthlyAmount || ''),
      totalAmount: String(emi.totalAmount || ''),
      notes: emi.notes || '',
      currency: normCurrency(emi.currency),
      accountId: emi.accountId || '',
    })
    setEditId(emi.id)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.lender.trim()) return toast.error('Select a bank')
    if (!form.purpose.trim()) return toast.error('Enter a purpose')
    setSaving(true)
    try {
      const data = {
        ...form,
        monthlyAmount: Number(form.monthlyAmount) || 0,
        totalAmount: Number(form.totalAmount) || 0,
        currency: normCurrency(form.currency || activeCurrency),
      }
      let docId = editId
      if (editId) {
        await updateMutation.mutateAsync({ id: editId, data })
      } else {
        const docRef = await addMutation.mutateAsync(data)
        docId = docRef.id
      }
      const existing = editId ? allEmis.find(e => e.id === editId)?.calendarEventId : null
      const eventId = await calSync.sync({
        type: 'emi',
        title: `${data.purpose} EMI ending`,
        description: `${formatCurrency(data.monthlyAmount, data.currency)}/month — ${data.lender}`,
        dueDate: data.endDate,
        existingEventId: existing,
      })
      if (eventId !== undefined) await updateEMI(docId, { calendarEventId: eventId ?? null })
      setShowForm(false)
      toast.success(editId ? 'EMI updated' : 'EMI added')
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  const handleDelete = async () => {
    try {
      const emi = allEmis.find(e => e.id === deleteId)
      await calSync.remove(emi?.calendarEventId)
      await deleteMutation.mutateAsync(deleteId)
      setDeleteId(null)
      toast.success('EMI removed')
    } catch (err) { console.error(err); toast.error('Failed to delete') }
  }

  const handleEditBankName = async (newName) => {
    try {
      await Promise.all(
        (editBankTarget?.emis || []).map(e => updateEMI(e.id, { lender: newName }))
      )
      setEditBankTarget(null)
      toast.success('Bank name updated')
    } catch (err) { console.error(err); toast.error('Failed') }
  }

  return (
    <>
      <div className="px-4 md:px-8 pt-4 md:pt-6 pb-28 md:pb-6 space-y-5 animate-fade-in">

        {/* Summary banner */}
        {emis.length > 0 && (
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
                  Monthly EMI Outflow
                </p>
                <p className="font-extrabold text-white" style={{ fontSize: 30, letterSpacing: '-0.04em', lineHeight: 1 }}>
                  {fmt(totalMonthly, activeCurrency)}
                </p>
              </div>
              <div className="flex gap-5 shrink-0 pb-0.5">
                <div className="text-right">
                  <p className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.60)' }}>Banks</p>
                  <p className="text-2xl font-extrabold text-white">{activeBanks}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold mb-1" style={{ color: 'rgba(255,255,255,0.60)' }}>Active</p>
                  <p className="text-2xl font-extrabold text-white">{activeCount}</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {!isLoading && emis.length === 0 && (
          <EmptyState
            icon={<CreditCard size={26} />}
            title="No EMIs tracked"
            description="Add your loans, mortgages, and installment payments"
            action={<Button onClick={openFAB}>Add EMI</Button>}
          />
        )}

        {groups.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:items-start">
            {groups.map(group => (
              <BankGroupCard
                key={group.lender}
                group={group}
                activeCurrency={activeCurrency}
                onAddRecord={() => openAddForGroup(group)}
                onEditRecord={openEdit}
                onDeleteRecord={id => setDeleteId(id)}
                onEditBank={() => setEditBankTarget(group)}
              />
            ))}
          </div>
        )}
      </div>

      <FAB onClick={openFAB} label="Add EMI" />

      <BankPickerModal
        open={showBankPicker}
        onClose={() => setShowBankPicker(false)}
        existingLenders={existingLenders}
        onSelect={handleBankSelected}
      />

      <EMIFormModal
        open={showForm}
        onClose={() => setShowForm(false)}
        editId={editId}
        form={form}
        setForm={setForm}
        onSave={handleSave}
        saving={saving}
        activeCurrency={activeCurrency}
        onChangeBank={openChangeBank}
      />

      {editBankTarget && (
        <EditBankModal
          lender={editBankTarget.lender}
          onClose={() => setEditBankTarget(null)}
          onSave={handleEditBankName}
        />
      )}

      <ConfirmModal
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete EMI?"
        description="This will permanently remove this EMI record."
        loading={deleteMutation.isPending}
      />
    </>
  )
}

// ─── Bank Group Card ──────────────────────────────────────────────────────────

function BankGroupCard({ group, activeCurrency, onAddRecord, onEditRecord, onDeleteRecord, onEditBank }) {
  const [expanded, setExpanded] = useState(true)
  const [showClosed, setShowClosed] = useState(false)

  const { lender, emis } = group
  const activeEmis = emis
    .filter(e => e.status !== 'closed')
    .sort((a, b) => (a.daysRemaining ?? Infinity) - (b.daysRemaining ?? Infinity))
  const closedEmis = emis.filter(e => e.status === 'closed')
  const allClosed = activeEmis.length === 0
  const totalMonthly = activeEmis.reduce((s, e) => s + (e.monthlyAmount || 0), 0)

  return (
    <Card style={{ borderTop: allClosed ? '3px solid var(--success)' : '3px solid var(--accent)' }}>
      <CardContent className="pt-4">

        {/* Header — BankLogo + name + edit */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <BankLogo name={lender} size={44} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--text-1)] truncate">{lender}</p>
              <p className="text-xs text-[var(--text-2)]">
                {allClosed
                  ? 'All paid off'
                  : `${activeEmis.length} active ${activeEmis.length === 1 ? 'EMI' : 'EMIs'}`
                }
              </p>
            </div>
          </div>
          <button
            onClick={onEditBank}
            className="text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors shrink-0"
            title="Edit bank name"
          >
            <Pencil size={15} />
          </button>
        </div>

        {/* Monthly outflow / all paid off */}
        {!allClosed ? (
          <div className="mt-5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-3)]">Monthly</p>
            <p className="text-[1.7rem] leading-tight font-bold tracking-tight mt-1" style={{ color: 'var(--accent)' }}>
              {fmt(totalMonthly, activeCurrency)}
            </p>
          </div>
        ) : (
          <div className="mt-4">
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold"
              style={{ background: 'rgba(22,166,99,0.10)', color: 'var(--success)' }}
            >
              <CheckCircle2 size={13} />
              All paid off
            </span>
          </div>
        )}

        {/* Toggle footer */}
        <div className={`mt-4 pt-3 flex items-center justify-between gap-2 ${!expanded ? 'border-t border-[var(--border)]' : ''}`}>
          <button
            onClick={() => setExpanded(v => !v)}
            className="flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity"
          >
            {expanded ? <>Hide EMIs <ChevronUp size={13} /></> : <>View EMIs <ChevronDown size={13} /></>}
          </button>
          <button
            onClick={onAddRecord}
            className="flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity"
          >
            <Plus size={13} /> Add
          </button>
        </div>

        {/* Record rows */}
        {expanded && (
          <div className="mt-1">
            {activeEmis.map(e => (
              <EMIRecordRow
                key={e.id}
                emi={e}
                currency={activeCurrency}
                onEdit={() => onEditRecord(e)}
                onDelete={() => onDeleteRecord(e.id)}
              />
            ))}
            {closedEmis.length > 0 && (
              <div className="mt-2">
                <button
                  onClick={() => setShowClosed(s => !s)}
                  className="flex items-center gap-1 text-xs font-medium text-[var(--text-3)] hover:opacity-80 transition-opacity py-1"
                >
                  {showClosed ? 'Hide' : 'Show'} {closedEmis.length} paid off {closedEmis.length === 1 ? 'EMI' : 'EMIs'}
                  {showClosed ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
                {showClosed && closedEmis.map(e => (
                  <EMIRecordRow
                    key={e.id}
                    emi={e}
                    currency={activeCurrency}
                    onEdit={() => onEditRecord(e)}
                    onDelete={() => onDeleteRecord(e.id)}
                    isClosed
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

// ─── EMI Record Row ───────────────────────────────────────────────────────────

function EMIRecordRow({ emi, currency, onEdit, onDelete, isClosed = false }) {
  const cur = normCurrency(emi.currency)
  const isEndingSoon = emi.status === 'ending_soon'
  const monthsLabel = getMonthsLabel(emi)

  const paidPct = emi.totalAmount > 0
    ? Math.round((emi.totalPaid / emi.totalAmount) * 100)
    : null

  const statusLabel = isClosed ? 'Paid off' : isEndingSoon ? 'Ending soon' : 'Active'
  const statusColor = isClosed ? 'var(--success)' : isEndingSoon ? 'var(--success)' : 'var(--accent)'

  return (
    <div className="flex items-start gap-2.5 py-3 border-t border-[var(--border)]">
      {/* Icon */}
      <div
        className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5"
        style={{
          background: isClosed ? 'rgba(22,166,99,0.10)' : 'var(--accent-light)',
          color: isClosed ? 'var(--success)' : 'var(--accent)',
        }}
      >
        {getPurposeIcon(emi.purpose)}
      </div>

      <div className="flex-1 min-w-0">
        {/* Row 1: Purpose + Monthly amount */}
        <div className="flex items-baseline justify-between gap-3">
          <p className={`text-sm font-medium truncate ${isClosed ? 'text-[var(--text-2)]' : 'text-[var(--text-1)]'}`}>
            {emi.purpose || 'Unnamed EMI'}
          </p>
          <span
            className="text-sm font-semibold tabular-nums shrink-0"
            style={{ color: isClosed ? 'var(--text-3)' : 'var(--accent)' }}
          >
            {isClosed ? fmt(emi.totalAmount, cur) : `${fmt(emi.monthlyAmount, cur)}/mo`}
          </span>
        </div>

        {/* Row 2: Date info + status + actions */}
        <div className="flex items-center mt-1 gap-1">
          <span className="text-[11px] truncate" style={{ color: isEndingSoon ? 'var(--success)' : 'var(--text-3)' }}>
            {isClosed
              ? `Ended ${formatDate(emi.endDate)}`
              : `Ends ${formatDate(emi.endDate)}`
            }
            {!isClosed && monthsLabel ? ` · ${monthsLabel}` : ''}
          </span>
          <span className="text-[10px] font-bold uppercase tracking-wide shrink-0" style={{ color: statusColor }}>
            · {statusLabel}
          </span>
          <div className="flex-1" />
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

        {/* Progress bar — only when total amount is known */}
        {paidPct !== null && (
          <div className="mt-2 h-[3px] rounded-full overflow-hidden" style={{ background: 'var(--surface-2)' }}>
            <div
              className="h-full rounded-full"
              style={{
                width: `${isClosed ? 100 : Math.min(100, paidPct)}%`,
                background: (isClosed || isEndingSoon)
                  ? 'var(--success)'
                  : 'var(--brand-gradient)',
                transition: 'width 0.5s ease',
              }}
            />
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Bank Picker Modal ────────────────────────────────────────────────────────

function BankPickerModal({ open, onClose, existingLenders, onSelect }) {
  const [search, setSearch] = useState('')
  const [showNewForm, setShowNewForm] = useState(false)
  const [newName, setNewName] = useState('')

  const filtered = existingLenders.filter(l => l.toLowerCase().includes(search.toLowerCase()))

  const handleAddNew = () => {
    if (!newName.trim()) return toast.error('Enter a bank name')
    onSelect(newName.trim())
    setNewName('')
    setShowNewForm(false)
    onClose()
  }

  const handleClose = () => { setSearch(''); setShowNewForm(false); setNewName(''); onClose() }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
      <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.50)', backdropFilter: 'blur(4px)' }} onClick={handleClose} />
      <div className="relative w-full md:max-w-md flex flex-col rounded-t-3xl md:rounded-2xl overflow-hidden" style={{ background: 'var(--surface-1)', maxHeight: '82vh' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
          {showNewForm ? (
            <button onClick={() => setShowNewForm(false)} className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--accent)' }}>
              ← Back
            </button>
          ) : (
            <h2 className="text-base font-bold text-[var(--text-1)]">Which bank or lender?</h2>
          )}
          <button onClick={handleClose} className="w-8 h-8 flex items-center justify-center rounded-full transition-colors" style={{ color: 'var(--text-3)' }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.color = 'var(--text-1)' }}
            onMouseLeave={e => { e.currentTarget.style.background = ''; e.currentTarget.style.color = 'var(--text-3)' }}>
            <X size={18} />
          </button>
        </div>

        {showNewForm ? (
          <div className="p-5 space-y-4">
            <Input
              label="Bank / Lender name"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="e.g. ADCB, Emirates NBD, Mashreq"
              autoFocus
            />
            <div className="flex gap-3">
              <Button variant="secondary" onClick={() => setShowNewForm(false)} className="flex-1">Cancel</Button>
              <Button onClick={handleAddNew} className="flex-1">Add & Select</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col overflow-hidden min-h-0">
            {/* Search */}
            <div className="px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--rowline)' }}>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-3)' }} />
                <input
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-xl outline-none"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', color: 'var(--text-1)' }}
                  placeholder="Search banks…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
            </div>

            <div className="overflow-y-auto flex-1">
              {/* Existing lenders */}
              {filtered.map(lender => (
                <button
                  key={lender}
                  onClick={() => { onSelect(lender); handleClose() }}
                  className="w-full flex items-center gap-3 px-5 py-3.5 transition-colors text-left"
                  style={{ borderBottom: '1px solid var(--rowline)' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                  onMouseLeave={e => e.currentTarget.style.background = ''}
                >
                  <BankLogo name={lender} size={36} />
                  <span className="text-sm font-semibold text-[var(--text-1)]">{lender}</span>
                </button>
              ))}

              {filtered.length === 0 && search && (
                <p className="px-5 py-4 text-sm" style={{ color: 'var(--text-3)' }}>No match for "{search}"</p>
              )}

              {/* Add new bank */}
              <button
                onClick={() => { setNewName(search); setShowNewForm(true) }}
                className="w-full flex items-center gap-3 px-5 py-4 transition-colors text-left"
                onMouseEnter={e => e.currentTarget.style.background = 'var(--surface-2)'}
                onMouseLeave={e => e.currentTarget.style.background = ''}
              >
                <div className="w-9 h-9 rounded-[var(--radius-md)] flex items-center justify-center shrink-0"
                  style={{ background: 'var(--surface-2)', border: '2px dashed var(--border)' }}>
                  <Plus size={16} style={{ color: 'var(--text-3)' }} />
                </div>
                <span className="text-sm font-semibold" style={{ color: 'var(--accent)' }}>
                  {search ? `Add "${search}" as new bank` : 'Add new bank'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── EMI Form Modal ───────────────────────────────────────────────────────────

function EMIFormModal({ open, onClose, editId, form, setForm, onSave, saving, activeCurrency, onChangeBank }) {
  const { accounts: allAccounts } = useBankAccounts()
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === normCurrency(form.currency || activeCurrency))
  return (
    <Modal open={open} onClose={onClose} title={editId ? 'Edit EMI' : 'Add EMI'}>
      <div className="space-y-4">

        {/* Bank picker */}
        <div>
          <p className="text-xs font-semibold mb-1.5 uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Bank / Lender</p>
          <button
            onClick={onChangeBank}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-colors"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
          >
            {form.lender
              ? <BankLogo name={form.lender} size={32} />
              : (
                <div className="w-8 h-8 rounded-[var(--radius-md)] flex items-center justify-center shrink-0"
                  style={{ background: 'var(--surface-1)', border: '1px solid var(--border)' }}>
                  <CreditCard size={14} style={{ color: 'var(--text-3)' }} />
                </div>
              )
            }
            <span className="text-sm font-semibold flex-1" style={{ color: form.lender ? 'var(--text-1)' : 'var(--text-3)' }}>
              {form.lender || 'Select bank or lender'}
            </span>
            <ChevronDown size={16} style={{ color: 'var(--text-3)' }} />
          </button>
        </div>

        <Input
          label="Purpose"
          value={form.purpose}
          onChange={e => setForm(f => ({ ...f, purpose: e.target.value }))}
          placeholder="e.g. Car Loan, Home Mortgage"
        />

        <div className="grid grid-cols-2 gap-3">
          <Input label="Start Date" type="date" value={form.startDate} onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))} />
          <Input label="End Date" type="date" value={form.endDate} onChange={e => setForm(f => ({ ...f, endDate: e.target.value }))} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Input
            label={`Monthly (${form.currency || activeCurrency})`}
            type="number"
            value={form.monthlyAmount}
            onChange={e => setForm(f => ({ ...f, monthlyAmount: e.target.value }))}
            placeholder="0"
          />
          <Input
            label={`Total (${form.currency || activeCurrency})`}
            type="number"
            value={form.totalAmount}
            onChange={e => setForm(f => ({ ...f, totalAmount: e.target.value }))}
            placeholder="0"
          />
        </div>

        <Select label="Currency" value={form.currency || activeCurrency} onChange={e => setForm(f => ({ ...f, currency: e.target.value, accountId: '' }))}>
          {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
        </Select>

        {accounts.length > 0 && (
          <AccountPicker label="Paid from account" hint="Used for the low-balance reminder. Nest doesn't deduct it."
            accounts={accounts} value={form.accountId || ''} onChange={v => setForm(f => ({ ...f, accountId: v }))} />
        )}

        <Textarea label="Notes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} />

        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={onSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}

// ─── Edit Bank Name Modal ─────────────────────────────────────────────────────

function EditBankModal({ lender, onClose, onSave }) {
  const [name, setName] = useState(lender || '')
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!name.trim()) return toast.error('Enter a name')
    setSaving(true)
    try { await onSave(name.trim()) } finally { setSaving(false) }
  }

  return (
    <Modal open onClose={onClose} title="Edit Bank Name">
      <div className="space-y-4">
        <div className="flex items-center gap-3 p-3 rounded-xl" style={{ background: 'var(--surface-2)' }}>
          <BankLogo name={name || lender} size={36} />
          <p className="text-sm text-[var(--text-2)]">Logo updates automatically as you type</p>
        </div>
        <Input label="Bank / Lender Name" value={name} onChange={e => setName(e.target.value)} autoFocus />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}


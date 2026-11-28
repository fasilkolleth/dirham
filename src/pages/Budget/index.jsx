import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Pencil, Trash2, Check, X,
  PiggyBank, Plus, StickyNote, AlertTriangle, Clock, Landmark, Search,
  CheckCircle2, CheckCheck, CreditCard as CreditCardIcon, Sparkles,
} from 'lucide-react'
import { Layout } from '@/components/layout/Layout'
import { Header } from '@/components/layout/Header'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { BudgetSummaryFooter } from '@/components/shared/BudgetSummaryFooter'
import { CategoryIcon } from '@/components/shared/CategoryIcon'
import { EmptyState } from '@/components/shared/EmptyState'
import { FAB } from '@/components/shared/FAB'
import { useBudget } from '@/hooks/useBudget'
import { useBudgetGroups } from '@/hooks/useBudgetGroups'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useCreditCards, useCardTransactions } from '@/hooks/useCreditCards'
import { useBankTransactions } from '@/hooks/useBankTransactions'
import { isCardBill } from '@sms/smsMatch.js'
import { groupItems, groupTotals, applyCardPayments, cardForItem, isUnpaid } from '@/utils/budgetGroups'
import { useApp } from '@/context/AppContext'
import { formatCurrencySmart as fmt } from '@/utils/currencyFormatter'
import { normCurrency } from '@/utils/currencies'
import { monthLabel, currentMonthKey, prevMonth, nextMonth } from '@/utils/dateHelpers'
import toast from 'react-hot-toast'
import { cn } from '@/utils/cn'
import { AccountPicker } from '@/components/shared/AccountPicker'

/* ── Shared card shell ───────────────────────────────────────────────────── */
const CARD = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 16,
  boxShadow: 'var(--shadow-card)',
}

const BLANK_ITEM = { category: '', type: 'expense', planned: '', actual: '', notes: '', accountId: '', groupId: '' }

export default function BudgetPage() {
  const [monthKey, setMonthKey]   = useState(currentMonthKey())
  const [showForm, setShowForm]   = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [editingItem, setEditingItem] = useState(null)
  const [form, setForm]           = useState(BLANK_ITEM)
  const [saving, setSaving]       = useState(false)
  const [editActual, setEditActual]   = useState(null)
  const [actualInput, setActualInput] = useState('')

  const { budget, isLoading, template, saveMutation, initFromTemplate } = useBudget(monthKey)
  const { budget: prevBudget } = useBudget(prevMonth(monthKey))
  const { groups } = useBudgetGroups()
  const { accounts: allAccounts } = useBankAccounts()
  const { activeCurrency: cur }   = useApp()
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === cur)
  const navigate = useNavigate()
  // Bank SMS money no rule could file yet — reviewed (mostly one tap) on Accounts.
  const { transactions: bankTxns } = useBankTransactions()
  const accountIds = new Set(accounts.map(a => a.id))
  const toReview = bankTxns.filter(t => !t.matchedHistoryId && !t.dismissed && !isCardBill(t) && accountIds.has(t.accountId) && String(t.date || '').startsWith(monthKey)).length

  const { cards: allCards } = useCreditCards()
  const { transactions: allCardTxns } = useCardTransactions()
  const cardGroup = groups.find(g => g.cardLinked)
  const cardsForCurrency = allCards.filter(c => normCurrency(c.currency) === cur)

  // rawItems is what gets persisted; items is the display/aggregation view
  // with card-bill lines' actual filled from card payments — see applyCardPayments.
  const rawItems         = budget?.items || []
  const items            = applyCardPayments(rawItems, groups, cardsForCurrency, allCardTxns, monthKey)
  // Latest items for a toast's Undo, which outlives the render it came from.
  const rawRef = useRef(rawItems)
  useEffect(() => { rawRef.current = rawItems })
  const income            = items.filter(i => i.type === 'income')
  const expenses           = items.filter(i => i.type === 'expense')
  const totalIncome       = income.reduce((s, i)  => s + Number(i.actual  || 0), 0)
  const totalExpenses     = expenses.reduce((s, i) => s + Number(i.actual  || 0), 0)
  const totalPlannedExp   = expenses.reduce((s, i) => s + Number(i.planned || 0), 0)
  const net                = totalIncome - totalExpenses

  // "Carried in" for rollover groups — last month's unspent, read-only info.
  const prevBuckets = groupItems(prevBudget?.items || [], groups)
  const carriedByGroupId = Object.fromEntries(
    prevBuckets.filter(b => b.group.rollover).map(b => {
      const t = groupTotals(b)
      return [b.group.id, Math.max(0, t.planned - t.actual)]
    })
  )

  const openAdd  = () => { setForm(BLANK_ITEM); setEditingItem(null); setShowAdvanced(false); setShowForm(true) }
  const openAddToGroup = (groupId) => { setForm({ ...BLANK_ITEM, groupId }); setEditingItem(null); setShowAdvanced(false); setShowForm(true) }
  const openEdit = (item) => {
    const card = isCardGroup(item.groupId) ? cardForItem(item, cardsForCurrency) : null
    setForm({
      ...item, planned: String(item.planned || ''),
      cardId: card?.id || '',
      // A card line's actual stays blank while it's filled from payments.
      actual: card && !item.manualActual ? '' : String(item.actual || ''),
    })
    setEditingItem(item.id)
    setShowAdvanced(!!item.accountId)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.category.trim()) return toast.error('Enter a category name')
    setSaving(true)
    try {
      const fields = { ...form, planned: Number(form.planned) || 0, actual: Number(form.actual) || 0 }
      delete fields.cardName   // display-only (applyCardPayments), never stored
      delete fields.autoActual
      if (isCardGroup(form.groupId) && form.type === 'expense') {
        // Card line: blank actual = fill from the card's payments.
        fields.cardId = form.cardId || ''
        fields.manualActual = !!form.cardId && String(form.actual).trim() !== ''
        if (form.cardId) fields.accountId = '' // the payment SMS already moves the bank balance
      } else {
        delete fields.cardId
        delete fields.manualActual
      }
      let newItems
      if (editingItem) {
        newItems = rawItems.map(i => i.id === editingItem ? { ...i, ...fields } : i)
      } else {
        newItems = [...rawItems, { ...fields, id: crypto.randomUUID() }]
      }
      await saveMutation.mutateAsync({ items: newItems, month: monthKey })
      setShowForm(false)
      toast.success(editingItem ? 'Updated' : 'Added')
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  const handleDelete = async (id) => {
    await saveMutation.mutateAsync({ items: rawItems.filter(i => i.id !== id), month: monthKey })
    toast.success('Removed')
  }

  const isCardGroup = (groupId) => !!cardGroup && groupId === cardGroup.id
  const isCardLine = (itemId) => !!items.find(i => i.id === itemId)?.cardName

  const saveActual = async (itemId) => {
    const typed = actualInput.trim()
    const newItems = rawItems.map(i => {
      if (i.id !== itemId) return i
      // On a card line, clearing the box hands it back to the card's payments.
      if (isCardLine(itemId)) return { ...i, actual: Number(typed) || 0, manualActual: typed !== '' }
      return { ...i, actual: Number(typed) || 0 }
    })
    await saveMutation.mutateAsync({ items: newItems, month: monthKey })
    setEditActual(null)
    toast.success(isCardLine(itemId) && typed === '' ? 'Back to auto from card payments' : 'Updated')
  }

  const handleEditActual = (item) => {
    setEditActual(item.id)
    setActualInput(item.autoActual ? '' : String(item.actual || ''))
  }

  // ✓ = "it was exactly the planned amount": copies planned into actual for
  // one line or a whole group in one tap, with Undo.
  const markPaid = async (ids) => {
    const set = new Set(ids)
    const before = rawItems.filter(i => set.has(i.id)).map(i => ({ id: i.id, actual: i.actual, manualActual: i.manualActual }))
    if (!before.length) return
    const newItems = rawItems.map(i => set.has(i.id)
      ? { ...i, actual: Number(i.planned) || 0, ...(isCardLine(i.id) ? { manualActual: true } : {}) }
      : i)
    await saveMutation.mutateAsync({ items: newItems, month: monthKey })
    toast(t => (
      <span className="flex items-center gap-3 text-sm">
        {before.length === 1 ? 'Marked as paid' : `Marked ${before.length} as paid`}
        <button
          className="font-semibold text-[var(--accent-text)]"
          onClick={async () => {
            toast.dismiss(t.id)
            const prev = new Map(before.map(b => [b.id, b]))
            const restored = rawRef.current.map(i => {
              const b = prev.get(i.id)
              if (!b) return i
              const next = { ...i, actual: b.actual, manualActual: b.manualActual }
              if (b.manualActual === undefined) delete next.manualActual
              return next
            })
            await saveMutation.mutateAsync({ items: restored, month: monthKey })
          }}
        >Undo</button>
      </span>
    ), { icon: '✓' })
  }

  const handleLoadTemplate = async () => {
    const result = await initFromTemplate()
    if (result.added === 0) {
      toast('All template items already exist', { icon: '✓' })
    } else {
      const msg = result.skipped > 0
        ? `Added ${result.added} item${result.added !== 1 ? 's' : ''} · ${result.skipped} already existed`
        : `Added ${result.added} item${result.added !== 1 ? 's' : ''} from template`
      toast.success(msg)
    }
  }

  /* ── Month navigation pill ──────────────────────────────────────────── */
  const MonthNav = ({ compact = false }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: 3, background: 'var(--surface-2)', borderRadius: 11 }}>
      <button
        onClick={() => setMonthKey(prevMonth(monthKey))}
        style={{ width: compact ? 30 : 34, height: compact ? 30 : 34, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}
      >
        <ChevronLeft size={16} />
      </button>
      <span style={{ fontSize: compact ? 12.5 : 13, fontWeight: 700, minWidth: compact ? 88 : 100, textAlign: 'center', color: 'var(--text-1)', padding: '0 4px' }}>
        {monthLabel(monthKey)}
      </span>
      <button
        onClick={() => setMonthKey(nextMonth(monthKey))}
        style={{ width: compact ? 30 : 34, height: compact ? 30 : 34, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  )

  const AddBtn = () => (
    <button
      onClick={openAdd}
      style={{ display: 'flex', alignItems: 'center', gap: 7, height: 42, padding: '0 18px', background: 'var(--accent)', borderRadius: 12, color: '#fff', fontWeight: 700, fontSize: 13.5, border: 'none', cursor: 'pointer', flexShrink: 0, transition: 'opacity .15s' }}
      className="hover:opacity-90 active:scale-[0.98]"
    >
      <Plus size={15} strokeWidth={2.5} /> Add Item
    </button>
  )

  const isCardForm = isCardGroup(form.groupId) && form.type === 'expense' && cardsForCurrency.length > 0

  return (
    <Layout>

      {/* ── Mobile header ────────────────────────────────────────────── */}
      <Header
        className="md:hidden"
        flat
        title="Budget"
        rightAction={
          <div className="flex items-center gap-2">
            <MonthNav compact />
          </div>
        }
      />

      {/* ── Desktop inline header ────────────────────────────────────── */}
      <div className="hidden md:flex items-start justify-between gap-6 px-8 pt-8 pb-6">
        <div>
          <h1 style={{ margin: 0, fontSize: 27, fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--text-1)', lineHeight: 1.2 }}>
            Budget
          </h1>
          <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-2)' }}>
            Money plan for{' '}
            <span style={{ fontWeight: 700, color: 'var(--text-1)' }}>{monthLabel(monthKey)}</span>
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <MonthNav />
          <AddBtn />
        </div>
      </div>

      {/* ── Page content ─────────────────────────────────────────────── */}
      <div className="px-4 md:px-8 pt-5 md:pt-0 pb-28 md:pb-10 space-y-5 animate-fade-in">

        {/* Empty state */}
        {!isLoading && items.length === 0 && (
          <EmptyState
            icon={<PiggyBank size={26} />}
            title="No budget yet"
            description={`Set up your budget for ${monthLabel(monthKey)}`}
            action={
              <div className="flex flex-col gap-2 w-full max-w-xs">
                {template?.items?.length > 0 && (
                  <Button onClick={handleLoadTemplate} className="w-full">Load from Template</Button>
                )}
                <Button variant="secondary" onClick={openAdd} className="w-full">Add Manually</Button>
              </div>
            }
          />
        )}

        {items.length > 0 && (
          <>
            {toReview > 0 && (
              <button
                onClick={() => navigate('/trackers', { state: { tab: 'bank' } })}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-[16px] text-left border border-[var(--accent)] bg-[var(--accent-light)] active:scale-[0.99] transition-transform"
              >
                <Sparkles size={16} className="text-[var(--accent-text)] shrink-0" />
                <span className="flex-1 text-sm text-[var(--text-1)]">
                  <span className="font-semibold">{toReview} bank transaction{toReview !== 1 ? 's' : ''}</span> this month to sort into your budget
                </span>
                <ChevronRight size={16} className="text-[var(--accent-text)] shrink-0" />
              </button>
            )}

            {/* Mobile: show action list at top */}
            <RemainingToPay items={items} groups={groups} currency={cur} className="md:hidden" />

            <div className="grid grid-cols-1 md:grid-cols-5 gap-5">

              {/* ── Left: Grouped ledger ─────────────────────────── */}
              <div className="md:col-span-3 space-y-4">
                <GroupAccordion
                  items={items} groups={groups} carriedByGroupId={carriedByGroupId}
                  currency={cur}
                  totalIncome={totalIncome} totalExpenses={totalExpenses} net={net}
                  onEdit={openEdit} onDelete={handleDelete} onAddToGroup={openAddToGroup}
                  editActual={editActual} actualInput={actualInput}
                  setActualInput={setActualInput}
                  onEditActual={handleEditActual}
                  onSaveActual={saveActual}
                  onCancelActual={() => setEditActual(null)}
                  onMarkPaid={markPaid}
                />
                {template?.items?.length > 0 && (
                  <button
                    onClick={handleLoadTemplate}
                    style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <Plus size={14} /> Add missing from template
                  </button>
                )}
              </div>

              {/* ── Right: Summary panel ─────────────────────────── */}
              <div className="md:col-span-2">
                <BudgetSummaryPanel
                  items={items} groups={groups} currency={cur}
                  totalPlannedExp={totalPlannedExp} totalExpenses={totalExpenses}
                />
              </div>

            </div>
          </>
        )}
      </div>

      <FAB onClick={openAdd} label="Add budget item" />

      {/* ── Add / Edit Modal ─────────────────────────────────────────── */}
      <Modal open={showForm} onClose={() => setShowForm(false)} title={editingItem ? 'Edit Item' : 'Add Budget Item'}>
        <div className="space-y-4">
          <Input label="Category" value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} placeholder="e.g. Groceries, Salary" />
          <Select label="Type" value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </Select>
          {groups.length > 0 && (
            <Select label="Category group" value={form.groupId || ''} onChange={e => setForm(f => ({ ...f, groupId: e.target.value }))}>
              <option value="">— Other —</option>
              {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </Select>
          )}
          {isCardForm && (
            <Select
              label="Paid amount comes from"
              value={form.cardId || ''}
              onChange={e => setForm(f => ({ ...f, cardId: e.target.value }))}
              hint={form.cardId ? "Actual = this card's bill payments this month. Type an actual below only to override it." : undefined}
            >
              <option value="">Typed by hand</option>
              {cardsForCurrency.map(c => <option key={c.id} value={c.id}>{c.cardName} payments</option>)}
            </Select>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label={`Planned (${cur})`} type="number" value={form.planned} onChange={e => setForm(f => ({ ...f, planned: e.target.value }))} placeholder="0" />
            <Input
              label={`Actual (${cur})`} type="number" value={form.actual}
              onChange={e => setForm(f => ({ ...f, actual: e.target.value }))}
              placeholder={isCardForm && form.cardId ? 'Auto' : '0'}
            />
          </div>
          <Textarea label="Notes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} placeholder="Optional — payment reference, due date reminder…" />

          {accounts.length > 0 && !(isCardForm && form.cardId) && (
            <div>
              <button
                type="button"
                onClick={() => setShowAdvanced(v => !v)}
                className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors"
              >
                <ChevronDown size={13} className={cn('transition-transform', showAdvanced && 'rotate-180')} />
                Advanced — link to a bank account
              </button>
              {showAdvanced && (
                <div className="mt-3">
                  <AccountPicker
                    label={form.type === 'income' ? 'Receive into account (optional)' : 'Pay from account (optional)'}
                    hint={`The actual amount ${form.type === 'income' ? 'is added to' : 'is deducted from'} this account's balance. Leave blank for items already tracked elsewhere.`}
                    accounts={accounts}
                    value={form.accountId || ''}
                    onChange={v => setForm(f => ({ ...f, accountId: v }))}
                    noneLabel="None"
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setShowForm(false)} className="flex-1">Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      </Modal>
    </Layout>
  )
}

/* ─────────────────────────────────────────────────────────────────────────
   Helpers
───────────────────────────────────────────────────────────────────────── */

function remainingOf(item, currency) {
  const planned   = Number(item.planned) || 0
  const actual    = Number(item.actual)  || 0
  const remaining = planned - actual
  if (item.type === 'income') {
    if (actual >= planned) return { text: remaining === 0 ? fmt(0, currency) : `+${fmt(actual - planned, currency)}`, cls: 'text-[var(--success)]' }
    return { text: fmt(remaining, currency), cls: 'text-[var(--text-2)]' }
  }
  if (remaining < 0) return { text: `-${fmt(Math.abs(remaining), currency)}`, cls: 'text-[var(--danger)] font-medium' }
  if (remaining === 0) return { text: fmt(0, currency), cls: 'text-[var(--text-3)]' }
  return { text: fmt(remaining, currency), cls: 'text-[var(--warning)] font-semibold' }
}

const PILL = {
  green: 'bg-[var(--success-bg)] text-[var(--success)]',
  amber: 'bg-[var(--warning-bg)] text-[var(--warning)]',
  red:   'bg-[var(--danger-bg)] text-[var(--danger)]',
}

function StatusPill({ tone, icon: Icon, children }) {
  return (
    <span className={cn('inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap', PILL[tone])}>
      {Icon && <Icon size={11} />}{children}
    </span>
  )
}

function ItemProgress({ item }) {
  const planned   = Number(item.planned) || 0
  const actual    = Number(item.actual)  || 0
  const income    = item.type === 'income'
  const remaining = planned - actual

  if (planned > 0 && actual >= planned && !(item.type === 'expense' && remaining < 0))
    return <StatusPill tone="green" icon={CheckCircle2}>{income ? 'Received' : 'Paid'}</StatusPill>
  if (item.type === 'expense' && remaining < 0)
    return <StatusPill tone="red" icon={AlertTriangle}>Over</StatusPill>
  if (item.type === 'expense' && actual <= 0 && planned > 0)
    return <StatusPill tone="amber" icon={Clock}>Due</StatusPill>

  const pct = planned > 0 ? Math.min(100, (actual / planned) * 100) : 0
  const barColor = income
    ? (actual >= planned ? 'var(--success)' : 'var(--accent)')
    : (actual > planned ? 'var(--danger)' : actual >= planned ? 'var(--success)' : 'var(--warning)')
  return (
    <div style={{ height: 6, background: 'var(--surface-2)', borderRadius: 999, overflow: 'hidden', width: '100%' }}>
      <div style={{ height: '100%', width: `${pct}%`, background: barColor, borderRadius: 999, transition: 'width .4s ease' }} />
    </div>
  )
}

/* ── One item row (desktop table / mobile card) ─────────────────────────── */
function TableRow({ item, currency, onEdit, onDelete, editActual, actualInput, setActualInput, onEditActual, onSaveActual, onCancelActual, onMarkPaid }) {
  const isIncome = item.type === 'income'
  const r = remainingOf(item, currency)
  return (
    <div className={cn(
      'group px-6 py-3 grid grid-cols-12 gap-2 items-center border-b border-[var(--border)] transition-colors',
      isIncome ? 'hover:brightness-95' : 'hover:bg-[var(--surface-2)]'
    )}
    style={isIncome ? { background: 'var(--success-bg)' } : {}}>
      <div className="col-span-4 min-w-0">
        <div className="flex items-center gap-2.5">
          <CategoryIcon name={item.category} type={item.type} />
          <span className="text-sm font-medium text-[var(--text-1)] truncate">{item.category}</span>
          {item.accountId && <Landmark size={11} className="text-[var(--accent-text)] shrink-0" title="Posts to a bank account" />}
          {item.cardName && <CreditCardIcon size={11} className="text-[var(--accent-text)] shrink-0" title={item.autoActual ? `Actual = ${item.cardName} payments` : `Typed by hand (${item.cardName})`} />}
          {item.notes && <StickyNote size={11} className="text-[var(--warning)] shrink-0" />}
        </div>
        {item.notes && <p className="text-[11px] text-[var(--text-3)] mt-0.5 italic leading-snug truncate pl-8">{item.notes}</p>}
      </div>

      <span className="col-span-2 text-sm text-right text-[var(--text-2)]">{fmt(item.planned, currency)}</span>

      <div className="col-span-2 flex items-center justify-end gap-1.5">
        {editActual === item.id ? (
          <>
            <input
              type="number" value={actualInput} placeholder={item.cardName ? 'Auto' : ''}
              onChange={e => setActualInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') onSaveActual(item.id); if (e.key === 'Escape') onCancelActual() }}
              className="h-7 w-20 rounded-[var(--radius-md)] px-2 text-sm bg-[var(--surface)] text-[var(--text-1)] outline-none border border-[var(--accent)]"
              autoFocus
            />
            <button onClick={() => onSaveActual(item.id)} className="text-[var(--success)]"><Check size={14} /></button>
            <button onClick={onCancelActual} className="text-[var(--danger)]"><X size={14} /></button>
          </>
        ) : (
          <>
            {isUnpaid(item) && <PaidTick item={item} onMarkPaid={onMarkPaid} />}
            <button
              onClick={() => onEditActual(item)}
              className="text-sm font-medium text-[var(--text-1)] hover:text-[var(--accent-text)] transition-colors"
            >
              {fmt(item.actual, currency)}
            </button>
          </>
        )}
      </div>

      <span className={cn('col-span-2 text-sm text-right font-medium', r.cls)}>{r.text}</span>

      <div className="col-span-2 flex items-center gap-2">
        <div className="flex-1 min-w-0"><ItemProgress item={item} /></div>
        <div className="opacity-0 group-hover:opacity-100 flex gap-1 shrink-0 transition-opacity">
          <button onClick={() => onEdit(item)} className="text-[var(--text-3)] hover:text-[var(--accent-text)] p-0.5 transition-colors"><Pencil size={12} /></button>
          <button onClick={() => onDelete(item.id)} className="text-[var(--text-3)] hover:text-[var(--danger)] p-0.5 transition-colors"><Trash2 size={12} /></button>
        </div>
      </div>
    </div>
  )
}

function MobileRow({ item, currency, onEdit, onDelete, editActual, actualInput, setActualInput, onEditActual, onSaveActual, onCancelActual, onMarkPaid }) {
  return (
    <div className={cn('px-4 py-3', item.type === 'income' && 'bg-[var(--success-bg)]')}>
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <CategoryIcon name={item.category} type={item.type} />
            <span className="text-sm font-medium text-[var(--text-1)] truncate">{item.category}</span>
            {item.accountId && <Landmark size={11} className="text-[var(--accent-text)] shrink-0" />}
            {item.cardName && <CreditCardIcon size={11} className="text-[var(--accent-text)] shrink-0" />}
            {item.notes && <StickyNote size={11} className="text-[var(--warning)] shrink-0" />}
          </div>
          {item.autoActual && <p className="text-[11px] text-[var(--text-3)] mt-0.5 leading-snug pl-8">Paid = {item.cardName} payments</p>}
          {item.notes && <p className="text-[11px] text-[var(--text-3)] italic mt-0.5 leading-snug pl-8">{item.notes}</p>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button onClick={() => onEdit(item)} className="text-[var(--text-2)] p-0.5"><Pencil size={14} /></button>
          <button onClick={() => onDelete(item.id)} className="text-[var(--danger)] p-0.5"><Trash2 size={14} /></button>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 mb-2">
        {editActual === item.id ? (
          <div className="flex items-center gap-1.5 flex-1">
            <input type="number" value={actualInput} placeholder={item.cardName ? 'Auto' : ''} onChange={e => setActualInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') onSaveActual(item.id); if (e.key === 'Escape') onCancelActual() }} className="h-7 flex-1 rounded-[var(--radius-md)] px-2 text-sm bg-[var(--surface-2)] text-[var(--text-1)] outline-none border border-[var(--accent)]" autoFocus />
            <button onClick={() => onSaveActual(item.id)} className="text-[var(--success)]"><Check size={15} /></button>
            <button onClick={onCancelActual} className="text-[var(--danger)]"><X size={15} /></button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button onClick={() => onEditActual(item)} className="text-left">
              <span className="text-sm font-medium text-[var(--text-1)]">{fmt(item.actual, currency)}</span>
              <span className="text-xs text-[var(--text-2)]"> / {fmt(item.planned, currency)}</span>
            </button>
            {isUnpaid(item) && <PaidTick item={item} onMarkPaid={onMarkPaid} />}
          </div>
        )}
        <ItemProgress item={item} />
      </div>
    </div>
  )
}

/* ── One-tap "paid as planned" ───────────────────────────────────────────── */
function PaidTick({ item, onMarkPaid }) {
  const income = item.type === 'income'
  return (
    <button
      onClick={() => onMarkPaid([item.id])}
      title={income ? 'Received the planned amount' : 'Paid the planned amount'}
      // An action, not a status: outlined accent, so it can't be mistaken for
      // the green "Paid" pill a settled line shows.
      className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold text-[var(--accent-text)] border border-[var(--accent)] bg-transparent hover:bg-[var(--accent-light)] active:scale-95 transition-all shrink-0"
    >
      <Check size={11} strokeWidth={3} />{income ? 'Mark received' : 'Mark paid'}
    </button>
  )
}

/* ── Grouped ledger: collapsible category cards ──────────────────────────── */
function GroupAccordion({
  items, groups, carriedByGroupId, currency,
  totalIncome, totalExpenses, net,
  onEdit, onDelete, onAddToGroup,
  editActual, actualInput, setActualInput,
  onEditActual, onSaveActual, onCancelActual, onMarkPaid,
}) {
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState(null)
  const q = query.trim().toLowerCase()
  const isSearching = q.length > 0

  const filtered = isSearching
    ? items.filter(i => (i.category || '').toLowerCase().includes(q) || (i.notes || '').toLowerCase().includes(q))
    : items

  let buckets = groupItems(filtered, groups)
  if (isSearching) buckets = buckets.filter(b => b.items.length > 0)
  const soleGroup = buckets.length === 1

  return (
    <div style={CARD}>
      {/* Card header — stacks on mobile, side-by-side on desktop */}
      <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)' }}>
        <div className="flex md:hidden items-center justify-between gap-2 mb-2.5">
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-1)' }}>Budget Overview</h2>
        </div>
        <div className="flex md:hidden" style={{ position: 'relative' }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-3)', pointerEvents: 'none' }} />
          <input
            value={query} onChange={e => setQuery(e.target.value)} placeholder="Search categories…"
            style={{ width: '100%', height: 36, paddingLeft: 30, paddingRight: query ? 32 : 12, borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--border)', fontSize: 13, color: 'var(--text-1)', outline: 'none', fontFamily: 'inherit' }}
            onFocus={e => e.target.style.borderColor = 'var(--accent)'}
            onBlur={e => e.target.style.borderColor = 'var(--border)'}
          />
          {query && (
            <button onClick={() => setQuery('')} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', lineHeight: 0, padding: 0 }}>
              <X size={13} />
            </button>
          )}
        </div>
        <div className="hidden md:flex items-center justify-between gap-3">
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-1)' }}>Budget Overview</h2>
          <div style={{ position: 'relative', width: 180, flexShrink: 0 }}>
            <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-3)', pointerEvents: 'none' }} />
            <input
              value={query} onChange={e => setQuery(e.target.value)} placeholder="Search…"
              style={{ width: '100%', height: 34, paddingLeft: 30, paddingRight: query ? 28 : 10, borderRadius: 9, background: 'var(--surface-2)', border: '1px solid var(--border)', fontSize: 13, color: 'var(--text-1)', outline: 'none', fontFamily: 'inherit' }}
              onFocus={e => e.target.style.borderColor = 'var(--accent)'}
              onBlur={e => e.target.style.borderColor = 'var(--border)'}
            />
            {query && (
              <button onClick={() => setQuery('')} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', lineHeight: 0, padding: 0 }}>
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {buckets.length === 0 ? (
        <div style={{ padding: '32px 24px', textAlign: 'center', fontSize: 13, color: 'var(--text-3)' }}>
          No categories match "{query}"
        </div>
      ) : (
        <div className="divide-y divide-[var(--border)]">
          {buckets.map(bucket => {
            const expanded = isSearching || soleGroup || expandedId === bucket.group.id
            const { planned, actual } = groupTotals(bucket)
            const carried = carriedByGroupId[bucket.group.id] || 0
            const isIncomeGroup = bucket.items.length > 0 && bucket.items.every(i => i.type === 'income')
            return (
              <div key={bucket.group.id}>
                <button
                  onClick={() => setExpandedId(id => id === bucket.group.id ? null : bucket.group.id)}
                  className="w-full flex items-center gap-3 px-5 py-3.5 text-left hover:bg-[var(--surface-2)] transition-colors"
                >
                  <CategoryIcon name={bucket.group.name} type={isIncomeGroup ? 'income' : 'expense'} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-sm font-semibold text-[var(--text-1)] truncate">{bucket.group.name}</span>
                      {carried > 0 && (
                        <span className="shrink-0 whitespace-nowrap text-[9px] font-bold uppercase text-[var(--success)] bg-[var(--success-bg)] px-1.5 py-0.5 rounded-full">
                          +{fmt(carried, currency)} in
                        </span>
                      )}
                    </div>
                    <ProgressBar value={actual} max={planned || 1} kind={isIncomeGroup ? 'income' : 'expense'} />
                  </div>
                  <span className="text-xs font-semibold text-[var(--text-1)] whitespace-nowrap shrink-0">
                    {fmt(actual, currency)} / {fmt(planned, currency)}
                  </span>
                  {expanded ? <ChevronUp size={15} className="text-[var(--text-3)] shrink-0" /> : <ChevronDown size={15} className="text-[var(--text-3)] shrink-0" />}
                </button>

                {expanded && (
                  <div className="border-t border-[var(--border)]">
                    {(() => {
                      const rowItems = bucket.items
                      return rowItems.length > 0 && (
                        <>
                          <div className="hidden md:block">
                            {rowItems.map(item => (
                              <TableRow
                                key={item.id} item={item} currency={currency}
                                onEdit={onEdit} onDelete={onDelete} onMarkPaid={onMarkPaid}
                                editActual={editActual} actualInput={actualInput} setActualInput={setActualInput}
                                onEditActual={onEditActual} onSaveActual={onSaveActual} onCancelActual={onCancelActual}
                              />
                            ))}
                          </div>
                          <div className="md:hidden divide-y divide-[var(--border)]">
                            {rowItems.map(item => (
                              <MobileRow
                                key={item.id} item={item} currency={currency}
                                onEdit={onEdit} onDelete={onDelete} onMarkPaid={onMarkPaid}
                                editActual={editActual} actualInput={actualInput} setActualInput={setActualInput}
                                onEditActual={onEditActual} onSaveActual={onSaveActual} onCancelActual={onCancelActual}
                              />
                            ))}
                          </div>
                        </>
                      )
                    })()}

                    {/* Mark every unpaid line paid as planned. Card lines still
                        waiting for their payment SMS are left for the SMS. */}
                    {(() => {
                      const unpaid = bucket.items.filter(i => isUnpaid(i) && !i.autoActual)
                      return unpaid.length > 1 && (
                        <button
                          onClick={() => onMarkPaid(unpaid.map(i => i.id))}
                          className="w-full flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-[var(--success)] hover:bg-[var(--surface-2)] transition-colors border-b border-[var(--border)]"
                        >
                          <CheckCheck size={13} /> Mark all {unpaid.length} paid as planned
                        </button>
                      )
                    })()}

                    {bucket.group.id !== 'other' && (
                      <button
                        onClick={() => onAddToGroup(bucket.group.id)}
                        className="w-full flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--surface-2)] transition-colors"
                      >
                        <Plus size={12} /> Add item to {bucket.group.name}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <BudgetSummaryFooter income={totalIncome} expenses={totalExpenses} net={net} currency={currency} />
    </div>
  )
}

/* ── Remaining to Pay ───────────────────────────────────────────────────── */
// "Unpaid" only makes sense for actual bills — a rollover group's unspent
// balance is savings, not something owed, so it's excluded here. Card-bill
// lines count: planned statement not yet paid is a real due.
function RemainingToPay({ items, groups, currency, className }) {
  const excludedGroupIds = new Set((groups || []).filter(g => g.rollover).map(g => g.id))
  const pending = items
    .filter(i => i.type === 'expense' && !excludedGroupIds.has(i.groupId) && Number(i.planned) - Number(i.actual) > 0)
    .map(i => ({ ...i, remaining: Number(i.planned) - Number(i.actual) }))
    .sort((a, b) => b.remaining - a.remaining)
  const total      = pending.reduce((s, i) => s + i.remaining, 0)
  const caughtUp   = pending.length === 0

  return (
    <div style={{ ...CARD, overflow: 'hidden' }} className={className}>
      {!caughtUp && <div style={{ height: 3, background: 'linear-gradient(90deg,#F08C2E,#f5a623)' }} />}
      <div style={{ padding: '16px 20px 14px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Clock size={15} color={caughtUp ? 'var(--success)' : 'var(--warning)'} />
          <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-1)' }}>Remaining to Pay</span>
          {!caughtUp && (
            <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--warning)', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', padding: '1px 7px', borderRadius: 999 }}>
              {pending.length}
            </span>
          )}
        </div>
        {!caughtUp && <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--warning)' }}>{fmt(total, currency)}</span>}
      </div>

      {caughtUp ? (
        <div style={{ padding: '24px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 8 }}>
          <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--success-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Check size={17} color="var(--success)" />
          </div>
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', margin: 0 }}>All caught up</p>
          <p style={{ fontSize: 11, color: 'var(--text-3)', margin: 0 }}>Every planned expense is fully paid.</p>
        </div>
      ) : (
        <div>
          {pending.map((item, i) => (
            <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 20px', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
              <CategoryIcon name={item.category} type={item.type} />
              <span style={{ fontSize: 13.5, color: 'var(--text-1)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.category}
              </span>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-1)', flexShrink: 0 }}>
                {fmt(item.remaining, currency)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ── Budget Summary Panel (right column on desktop) ────────────────────── */
function BudgetSummaryPanel({ items, groups, currency, totalPlannedExp, totalExpenses }) {
  const spentPct  = totalPlannedExp > 0 ? Math.min(999, Math.round((totalExpenses / totalPlannedExp) * 100)) : 0
  const isOver    = spentPct > 100
  const barColor  = isOver
    ? 'linear-gradient(90deg,#E05656,#f87171)'
    : spentPct >= 80
      ? 'linear-gradient(90deg,#F08C2E,#f5a623)'
      : 'var(--brand-gradient)'

  const overBudget = items.filter(
    i => i.type === 'expense' && Number(i.actual) > Number(i.planned) && Number(i.planned) > 0
  )

  return (
    <div className="space-y-4">
      <RemainingToPay items={items} groups={groups} currency={currency} className="hidden md:block" />

      {/* Budget Utilization */}
      <div style={{ ...CARD, overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px 14px', borderBottom: '1px solid var(--border)' }}>
          <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-1)' }}>Budget Utilization</span>
        </div>
        <div style={{ padding: '20px 20px 22px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 14 }}>
            <span style={{ fontSize: 42, fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1, color: isOver ? 'var(--danger)' : 'var(--text-1)' }}>
              {spentPct}%
            </span>
            <span style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 4 }}>of expenses budget</span>
          </div>
          {/* Gradient progress bar */}
          <div style={{ height: 8, background: 'var(--surface-2)', borderRadius: 999, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${Math.min(100, spentPct)}%`, background: barColor, borderRadius: 999, transition: 'width .5s ease' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 11.5, color: 'var(--text-3)' }}>
            <span>{fmt(totalExpenses, currency)} spent</span>
            <span>{fmt(totalPlannedExp, currency)} planned</span>
          </div>
        </div>
      </div>

      {/* Over budget items */}
      {overBudget.length > 0 && (
        <div style={{ ...CARD, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px 14px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} color="var(--danger)" />
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-1)' }}>Over Budget</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--danger)', background: 'var(--danger-bg)', padding: '1px 7px', borderRadius: 999 }}>
              {overBudget.length}
            </span>
          </div>
          <div>
            {overBudget.map((item, i) => {
              const over = Number(item.actual) - Number(item.planned)
              return (
                <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 20px', borderTop: i > 0 ? '1px solid var(--rowline)' : 'none' }}>
                  <CategoryIcon name={item.category} type={item.type} />
                  <span style={{ fontSize: 13.5, color: 'var(--text-1)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.category}</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--danger)', flexShrink: 0 }}>+{fmt(over, currency)}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

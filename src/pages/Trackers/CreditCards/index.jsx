import { useState } from 'react'
import { Pencil, Trash2, CreditCard as CreditCardIcon, Plus, ChevronDown, ChevronUp, ShoppingBag, Wallet, ClipboardPaste, ListFilter } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Input, Select } from '@/components/ui/Input'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { EmptyState } from '@/components/shared/EmptyState'
import { FAB } from '@/components/shared/FAB'
import { BankLogo } from '@/components/shared/BankLogo'
import { AddFromSmsModal } from '@/components/shared/AddFromSmsModal'
import { useCreditCards, useCardTransactions } from '@/hooks/useCreditCards'
import { summarizeCardSpend } from '@/utils/cardSpend'
import { useApp } from '@/context/AppContext'
import { formatCurrency } from '@/utils/currencyFormatter'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { formatDate, toDateInput, formatMonthKey } from '@/utils/dateHelpers'
import toast from 'react-hot-toast'
import { cn } from '@/utils/cn'

const BLANK_CARD = { cardName: '', last4: '', creditLimit: '', availableBalance: '', paymentDueDay: '' }
const blankTxn = () => ({ type: 'purchase', amount: '', merchant: '', date: toDateInput(new Date()), affectsBalance: true, excludeFromBudget: false })

const isThisMonth = (iso) => {
  if (!iso) return false
  const d = new Date(iso)
  const now = new Date()
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
}

const isLastMonth = (iso) => {
  if (!iso) return false
  const d = new Date(iso)
  const now = new Date()
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  return d.getFullYear() === prev.getFullYear() && d.getMonth() === prev.getMonth()
}

export default function CreditCardsPage() {
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState(BLANK_CARD)
  const [deleteId, setDeleteId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [txnCard, setTxnCard] = useState(null)
  const [editingTxn, setEditingTxn] = useState(null)
  const [deleteTxnId, setDeleteTxnId] = useState(null)
  const [showAddFromSms, setShowAddFromSms] = useState(false)
  const [allTxnsCardId, setAllTxnsCardId] = useState(undefined)
  const [dueEditCard, setDueEditCard] = useState(null)

  const { cards: allCards, isLoading, addMutation, updateMutation, deleteMutation } = useCreditCards()
  const { transactions: allTxns, addMutation: addTxnMutation, updateMutation: updateTxnMutation, deleteMutation: deleteTxnMutation } = useCardTransactions()
  const { activeCurrency } = useApp()

  // Scope to the active currency world, same as Bank Accounts.
  const cards = allCards.filter(c => normCurrency(c.currency) === activeCurrency)
  const cardIds = new Set(cards.map(c => c.id))
  const txns = allTxns.filter(t => cardIds.has(t.cardId))

  const { spent: spentThisMonth, limit: totalLimit } = summarizeCardSpend(cards, allTxns)
  const totalAvailable = cards.reduce((s, c) => s + Number(c.availableBalance ?? c.creditLimit ?? 0), 0)

  const openAdd = () => { setForm({ ...BLANK_CARD, currency: activeCurrency }); setEditId(null); setShowForm(true) }
  const openEdit = (c) => {
    setForm({
      cardName: c.cardName || '', last4: c.last4 || '', creditLimit: String(c.creditLimit || ''),
      availableBalance: String(c.availableBalance ?? c.creditLimit ?? ''), currency: normCurrency(c.currency),
      paymentDueDay: c.paymentDueDay ? String(c.paymentDueDay) : '',
    })
    setEditId(c.id)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.cardName.trim()) return toast.error('Enter a card name')
    if (!/^\d{4}$/.test(form.last4)) return toast.error('Enter the last 4 digits')
    const dueDay = form.paymentDueDay === '' ? null : Number(form.paymentDueDay)
    if (dueDay !== null && !(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31)) return toast.error('Due day must be 1–31')
    setSaving(true)
    try {
      const creditLimit = Number(form.creditLimit) || 0
      // Leave "Available Balance" blank on a brand-new card to assume the full
      // limit is untouched; fill it in for a card already mid-cycle elsewhere.
      const availableBalance = form.availableBalance.trim() === '' ? creditLimit : Number(form.availableBalance)
      const data = {
        cardName: form.cardName.trim(), last4: form.last4, creditLimit, availableBalance,
        currency: normCurrency(form.currency || activeCurrency),
        paymentDueDay: dueDay,
      }
      if (editId) await updateMutation.mutateAsync({ id: editId, data })
      else await addMutation.mutateAsync(data)
      setShowForm(false)
      toast.success(editId ? 'Updated' : 'Card added')
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync(deleteId)
      setDeleteId(null)
      toast.success('Card removed')
    } catch (err) { console.error(err); toast.error('Failed to delete') }
  }

  const handleDeleteTxn = async () => {
    try {
      await deleteTxnMutation.mutateAsync(deleteTxnId)
      setDeleteTxnId(null)
      toast.success('Transaction deleted')
    } catch (err) { console.error(err); toast.error('Failed to delete') }
  }

  return (
    <>
      <div className="px-4 md:px-8 pt-4 md:pt-6 pb-28 md:pb-6 space-y-4 animate-fade-in">

        {cards.length > 0 && (
          <Card className="overflow-hidden" style={{ background: 'var(--brand-gradient)', border: 'none', boxShadow: 'var(--brand-glow)' }}>
            <CardContent className="pt-4">
              <p className="text-sm mb-1" style={{ color: 'rgba(255,255,255,0.70)' }}>Spent This Month</p>
              <p className="text-3xl font-bold text-white">{formatCurrency(spentThisMonth, activeCurrency)}</p>
              <p className="text-xs mt-2" style={{ color: 'rgba(255,255,255,0.60)' }}>
                {formatCurrency(totalAvailable, activeCurrency)} available of {formatCurrency(totalLimit, activeCurrency)}
              </p>
            </CardContent>
          </Card>
        )}

        {!isLoading && cards.length === 0 && (
          <EmptyState
            icon={<CreditCardIcon size={26} />}
            title="No credit cards yet"
            description="Add a card to start tracking spend"
            action={<Button onClick={openAdd}>Add Card</Button>}
          />
        )}

        {cards.length > 0 && (
          <button
            onClick={() => setAllTxnsCardId('all')}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] text-sm font-medium text-[var(--accent-text)] hover:bg-[var(--surface-2)] transition-colors"
          >
            <ListFilter size={14} /> All Transactions
          </button>
        )}

        {cards.map(c => (
          <CardRow
            key={c.id}
            card={c}
            transactions={txns.filter(t => t.cardId === c.id)}
            onEdit={() => openEdit(c)}
            onDelete={() => setDeleteId(c.id)}
            onAddTxn={() => setTxnCard(c)}
            onEditTxn={setEditingTxn}
            onDeleteTxn={setDeleteTxnId}
            onViewAll={() => setAllTxnsCardId(c.id)}
            onEditDue={() => setDueEditCard(c)}
          />
        ))}

        {cards.length > 0 && (
          <button
            onClick={() => setShowAddFromSms(true)}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] text-sm font-medium text-[var(--accent-text)] hover:bg-[var(--surface-2)] transition-colors"
          >
            <ClipboardPaste size={14} /> Add from SMS
          </button>
        )}
      </div>

      <FAB onClick={openAdd} label="Add card" />

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editId ? 'Edit Card' : 'Add Card'}>
        <div className="space-y-4">
          <Input label="Card Name" value={form.cardName} onChange={e => setForm(f => ({ ...f, cardName: e.target.value }))} placeholder="e.g. FAB Visa Signature" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Last 4 Digits" value={form.last4} maxLength={4} onChange={e => setForm(f => ({ ...f, last4: e.target.value.replace(/\D/g, '').slice(0, 4) }))} placeholder="7208" />
            <Select label="Currency" value={form.currency || activeCurrency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
              {CURRENCIES.map(cur => <option key={cur.code} value={cur.code}>{cur.label}</option>)}
            </Select>
          </div>
          <Input label={`Credit Limit (${form.currency || activeCurrency})`} type="number" value={form.creditLimit} onChange={e => setForm(f => ({ ...f, creditLimit: e.target.value }))} placeholder="0" />
          <Input
            label={`Current Available Balance (${form.currency || activeCurrency})`}
            type="number" value={form.availableBalance}
            onChange={e => setForm(f => ({ ...f, availableBalance: e.target.value }))}
            placeholder={form.creditLimit || '0'}
            hint="Leave blank on a brand-new card to assume the full limit is available. Fill in if the card already has spend on it."
          />
          <Input
            label="Payment Due Day (optional)"
            type="number" min="1" max="31" inputMode="numeric" value={form.paymentDueDay}
            onChange={e => setForm(f => ({ ...f, paymentDueDay: e.target.value.replace(/\D/g, '').slice(0, 2) }))}
            placeholder="e.g. 23"
            hint="Day of the month the bill must be paid. Used for your due reminders."
          />
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setShowForm(false)} className="flex-1">Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      </Modal>

      <TxnModal
        card={txnCard || cards.find(c => c.id === editingTxn?.cardId)}
        editTxn={editingTxn}
        onClose={() => { setTxnCard(null); setEditingTxn(null) }}
        addMutation={addTxnMutation}
        updateMutation={updateTxnMutation}
        updateCardMutation={updateMutation}
      />

      <ConfirmModal open={!!deleteId} onClose={() => setDeleteId(null)} onConfirm={handleDelete} title="Remove Card?" description="This will delete the card and its transaction history." loading={deleteMutation.isPending} />

      <ConfirmModal open={!!deleteTxnId} onClose={() => setDeleteTxnId(null)} onConfirm={handleDeleteTxn} title="Delete transaction?" description="This won't adjust the card's available balance." loading={deleteTxnMutation.isPending} />

      <AddFromSmsModal open={showAddFromSms} onClose={() => setShowAddFromSms(false)} />

      <DueEditModal card={dueEditCard} onClose={() => setDueEditCard(null)} updateMutation={updateMutation} />

      <AllTransactionsModal
        open={allTxnsCardId !== undefined}
        initialCardId={allTxnsCardId}
        onClose={() => setAllTxnsCardId(undefined)}
        cards={cards}
        transactions={txns}
        cur={activeCurrency}
        onEditTxn={(t) => { setEditingTxn(t); setAllTxnsCardId(undefined) }}
        onDeleteTxn={setDeleteTxnId}
      />
    </>
  )
}

function CardRow({ card, transactions, onEdit, onDelete, onAddTxn, onEditTxn, onDeleteTxn, onViewAll, onEditDue }) {
  const [expanded, setExpanded] = useState(false)
  const cur = normCurrency(card.currency)
  const limit = Number(card.creditLimit) || 0
  const available = Number(card.availableBalance ?? limit)
  const used = Math.max(limit - available, 0)
  const spentThisMonth = transactions
    .filter(t => t.type === 'purchase' && isThisMonth(t.date))
    .reduce((s, t) => s + (Number(t.amount) || 0), 0)
  const sorted = [...transactions].sort((a, b) => new Date(b.date) - new Date(a.date))

  // Due = last month's statement (every purchase, unlike the budget's
  // excludeFromBudget filter — the bank still bills you for those). A manual
  // override only applies for the month it was set in, so it can't go stale.
  const autoDue = transactions
    .filter(t => t.type === 'purchase' && isLastMonth(t.date))
    .reduce((s, t) => s + (Number(t.amount) || 0), 0)
  const hasOverride = card.dueAmountMonth === formatMonthKey() && card.dueAmount != null
  const due = hasOverride ? Number(card.dueAmount) : autoDue
  const paid = transactions
    .filter(t => t.type === 'payment' && isThisMonth(t.date))
    .reduce((s, t) => s + (Number(t.amount) || 0), 0)
  const billSettled = due > 0 && paid >= due

  return (
    <Card>
      <CardContent className="pt-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <BankLogo name={card.cardName} size={44} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--text-1)] truncate">{card.cardName}</p>
              <p className="text-xs text-[var(--text-2)]">•••• {card.last4}</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button onClick={onAddTxn} title="Log transaction" className="text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors"><Plus size={16} /></button>
            <button onClick={onEdit} title="Edit card" className="text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors"><Pencil size={15} /></button>
            <button onClick={onDelete} title="Remove card" className="text-[var(--text-3)] hover:text-[var(--danger)] transition-colors"><Trash2 size={15} /></button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-3)]">Spent This Month</p>
            <p className="text-lg font-bold text-[var(--text-1)] mt-1">{formatCurrency(spentThisMonth, cur)}</p>
          </div>
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-3)]">Available</p>
            <p className="text-lg font-bold text-[var(--text-1)] mt-1">{formatCurrency(available, cur)}</p>
          </div>
        </div>

        <div className="mt-3">
          <ProgressBar value={used} max={limit} kind="expense" />
          <p className="text-xs text-[var(--text-2)] mt-4">{formatCurrency(used, cur)} used of {formatCurrency(limit, cur)} limit</p>
        </div>

        {due > 0 && (
          <div className="mt-4 pt-3 border-t border-[var(--border)] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-3)]">This Month's Bill</p>
                <button onClick={onEditDue} title="Edit due amount" className="text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors"><Pencil size={11} /></button>
              </div>
              <p className="text-xs text-[var(--text-2)] mt-1">
                Due {formatCurrency(due, cur)}{!hasOverride && ' (auto)'}
                {hasOverride && card.dueFromSms && card.dueDate && <> by {formatDate(card.dueDate)} (bank SMS)</>} · Paid {formatCurrency(paid, cur)}
              </p>
            </div>
            <span className={cn(
              'text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full shrink-0',
              billSettled ? 'bg-[var(--success-bg)] text-[var(--success)]' : 'bg-[var(--warning-bg)] text-[var(--warning)]'
            )}>
              {billSettled ? 'Paid' : `${formatCurrency(Math.max(due - paid, 0), cur)} left`}
            </span>
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-[var(--border)]">
          <button onClick={() => setExpanded(v => !v)} className="flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity">
            {expanded ? <>Hide transactions <ChevronUp size={13} /></> : <>Transactions <ChevronDown size={13} /></>}
          </button>
        </div>

        {expanded && (
          <div className="mt-3 space-y-3">
            {sorted.length === 0 && <p className="text-xs text-[var(--text-3)]">No transactions yet.</p>}
            {sorted.slice(0, 15).map(t => (
              <TransactionRow key={t.id} t={t} cur={cur} onEdit={onEditTxn} onDelete={onDeleteTxn} />
            ))}
            {sorted.length > 15 && (
              <button onClick={onViewAll} className="text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity">
                View all {sorted.length} transactions →
              </button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function TransactionRow({ t, cur, onEdit, onDelete, cardName }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className={cn(
        'w-7 h-7 rounded-full flex items-center justify-center shrink-0',
        t.type === 'payment' ? 'bg-[var(--success-bg)] text-[var(--success)]' : 'bg-[var(--danger-bg)] text-[var(--danger)]'
      )}>
        {t.type === 'payment' ? <Wallet size={13} /> : <ShoppingBag size={13} />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <p className="text-xs font-medium text-[var(--text-1)] truncate">{t.merchant || (t.type === 'payment' ? 'Payment' : 'Purchase')}</p>
          {t.excludeFromBudget && (
            <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wide text-[var(--text-3)] bg-[var(--surface-3)] px-1.5 py-px rounded-full">Excluded</span>
          )}
        </div>
        <p className="text-[11px] text-[var(--text-3)] truncate">
          {formatDate(t.date)}
          {cardName && ` · ${cardName}`}
          {t.originalCurrency && t.originalCurrency !== cur && ` · ${t.originalCurrency} ${Number(t.originalAmount).toFixed(2)}`}
        </p>
      </div>
      <span className={cn('text-xs font-semibold tabular-nums shrink-0', t.type === 'payment' ? 'text-[var(--success)]' : 'text-[var(--danger)]')}>
        {t.type === 'payment' ? '+' : '−'}{formatCurrency(Math.abs(Number(t.amount) || 0), cur)}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <button onClick={() => onEdit?.(t)} title="Edit transaction" className="p-1 text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors"><Pencil size={12} /></button>
        <button onClick={() => onDelete?.(t.id)} title="Delete transaction" className="p-1 text-[var(--text-3)] hover:text-[var(--danger)] transition-colors"><Trash2 size={12} /></button>
      </div>
    </div>
  )
}

// Every card's transactions land in one Firestore collection already (see
// useCardTransactions), so filtering is plain client-side array work — no
// need for a second query shape or a dedicated page.
function AllTransactionsModal({ open, initialCardId, onClose, cards, transactions, cur, onEditTxn, onDeleteTxn }) {
  const [cardId, setCardId] = useState('all')
  const [type, setType] = useState('all')
  const [month, setMonth] = useState('')
  const [search, setSearch] = useState('')
  const [syncedFor, setSyncedFor] = useState(undefined)

  // Re-seed the card filter whenever this is (re)opened, honoring a "view all
  // for this card" launch from a CardRow vs. a plain "All Transactions" open.
  if (open && syncedFor !== initialCardId) {
    setCardId(initialCardId || 'all')
    setSyncedFor(initialCardId)
  }
  if (!open && syncedFor !== undefined) setSyncedFor(undefined)

  const filtered = transactions
    .filter(t => cardId === 'all' || t.cardId === cardId)
    .filter(t => type === 'all' || t.type === type)
    .filter(t => !month || (t.date || '').startsWith(month))
    .filter(t => !search.trim() || (t.merchant || '').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => new Date(b.date) - new Date(a.date))

  const cardName = (id) => cards.find(c => c.id === id)?.cardName || ''

  return (
    <Modal open={open} onClose={onClose} title="All Transactions">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Select label="Card" value={cardId} onChange={e => setCardId(e.target.value)}>
            <option value="all">All Cards</option>
            {cards.map(c => <option key={c.id} value={c.id}>{c.cardName}</option>)}
          </Select>
          <Select label="Type" value={type} onChange={e => setType(e.target.value)}>
            <option value="all">All</option>
            <option value="purchase">Purchases</option>
            <option value="payment">Payments</option>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Month" type="month" value={month} onChange={e => setMonth(e.target.value)} />
          <Input label="Search merchant" value={search} onChange={e => setSearch(e.target.value)} placeholder="e.g. Lulu" />
        </div>

        <div className="pt-1 border-t border-[var(--border)]" />

        <div className="max-h-[45vh] overflow-y-auto space-y-3">
          {filtered.length === 0 && <p className="text-xs text-[var(--text-3)]">No matching transactions.</p>}
          {filtered.map(t => (
            <TransactionRow key={t.id} t={t} cur={cur} onEdit={onEditTxn} onDelete={onDeleteTxn} cardName={cardId === 'all' ? cardName(t.cardId) : null} />
          ))}
        </div>

        {filtered.length > 0 && (
          <p className="text-xs text-[var(--text-2)] pt-2 border-t border-[var(--border)]">
            {filtered.length} transaction{filtered.length !== 1 ? 's' : ''}
          </p>
        )}
      </div>
    </Modal>
  )
}

// Manual fallback for the two rarely-used cards that don't have an SMS
// automation wired up — the FAB webhook does this automatically for the main card.
function TxnModal({ card, editTxn, onClose, addMutation, updateMutation, updateCardMutation }) {
  const [form, setForm] = useState(blankTxn())
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState(null)

  const key = editTxn?.id || card?.id || null
  if (key && loadedFor !== key) {
    setForm(editTxn
      ? { type: editTxn.type || 'purchase', amount: String(editTxn.amount ?? ''), merchant: editTxn.merchant || '', date: editTxn.date || toDateInput(new Date()), affectsBalance: false, excludeFromBudget: !!editTxn.excludeFromBudget }
      : blankTxn())
    setLoadedFor(key)
  }
  if (!key && loadedFor !== null) setLoadedFor(null)

  if (!card) return null
  const cur = normCurrency(card.currency)

  const submit = async () => {
    const amount = Number(form.amount) || 0
    if (amount <= 0) return toast.error('Enter an amount')
    setSaving(true)
    try {
      if (editTxn) {
        await updateMutation.mutateAsync({
          id: editTxn.id,
          data: { type: form.type, amount, merchant: form.merchant.trim(), date: form.date, excludeFromBudget: form.type === 'purchase' ? form.excludeFromBudget : false },
        })
        toast.success('Transaction updated')
      } else {
        await addMutation.mutateAsync({
          cardId: card.id, last4: card.last4, type: form.type,
          amount, merchant: form.merchant.trim(), date: form.date,
          excludeFromBudget: form.type === 'purchase' ? form.excludeFromBudget : false,
        })
        const limit = Number(card.creditLimit) || 0
        const available = Number(card.availableBalance ?? limit)
        if (form.affectsBalance) {
          const nextAvailable = form.type === 'purchase' ? available - amount : available + amount
          await updateCardMutation.mutateAsync({ id: card.id, data: { availableBalance: nextAvailable } })
        }
        toast.success('Transaction logged')
      }
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to save transaction') }
    finally { setSaving(false) }
  }

  return (
    <Modal open={!!key} onClose={onClose} title={editTxn ? 'Edit Transaction' : `Log Transaction — ${card.cardName}`}>
      <div className="space-y-4">
        <Select label="Type" value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
          <option value="purchase">Purchase</option>
          <option value="payment">Payment</option>
        </Select>
        <Input label={`Amount (${cur})`} type="number" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} placeholder="0" />
        {form.type === 'purchase' && (
          <Input label="Merchant (optional)" value={form.merchant} onChange={e => setForm(f => ({ ...f, merchant: e.target.value }))} placeholder="e.g. Lulu Hypermarket" />
        )}
        <Input label="Date" type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
        {form.type === 'purchase' && (
          <label className="flex items-start gap-2.5 text-xs text-[var(--text-2)] cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.excludeFromBudget}
              onChange={e => setForm(f => ({ ...f, excludeFromBudget: e.target.checked }))}
            />
            <span>
              Don't count as personal spending
              <span className="block text-[var(--text-3)] mt-0.5">
                For a bill paid off the card and settled immediately — keeps it out of the Credit Cards budget.
              </span>
            </span>
          </label>
        )}
        {!editTxn && (
          <label className="flex items-start gap-2.5 text-xs text-[var(--text-2)] cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.affectsBalance}
              onChange={e => setForm(f => ({ ...f, affectsBalance: e.target.checked }))}
            />
            <span>
              Adjust current available balance
              <span className="block text-[var(--text-3)] mt-0.5">
                Uncheck for a backdated entry already reflected in your latest balance (e.g. catching up on past days).
              </span>
            </span>
          </label>
        )}
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={submit} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}

// Override applies to the current month only (dueAmountMonth), so it can
// never go stale — a fresh month silently falls back to the auto-calculated
// figure until edited again.
function DueEditModal({ card, onClose, updateMutation }) {
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState(null)

  if (card && loadedFor !== card.id) {
    setValue(card.dueAmountMonth === formatMonthKey() && card.dueAmount != null ? String(card.dueAmount) : '')
    setLoadedFor(card.id)
  }
  if (!card && loadedFor !== null) setLoadedFor(null)

  if (!card) return null
  const cur = normCurrency(card.currency)

  const save = async (data) => {
    setSaving(true)
    try {
      await updateMutation.mutateAsync({ id: card.id, data })
      toast.success('Due amount updated')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  return (
    <Modal open={!!card} onClose={onClose} title={`Due Amount — ${card.cardName}`}>
      <div className="space-y-4">
        <Input
          label={`This month's due (${cur})`}
          type="number" value={value}
          onChange={e => setValue(e.target.value)}
          placeholder="Auto-calculated from last month's purchases"
        />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => save({ dueAmount: null, dueAmountMonth: null, dueFromSms: false })} disabled={saving} className="flex-1">Use calculated</Button>
          <Button onClick={() => save({ dueAmount: Number(value) || 0, dueAmountMonth: formatMonthKey(), dueFromSms: false })} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}

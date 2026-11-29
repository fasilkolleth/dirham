import { useState, useEffect } from 'react'
import { Pencil, Trash2, Wallet, PiggyBank, Plus, X, ArrowLeftRight, Receipt, Users, Coins, CalendarClock, ChevronDown, ChevronUp, ChevronRight, Eye, EyeOff, MessageCircleWarning, ClipboardPaste, Check, Sparkles, Undo2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Input, Select } from '@/components/ui/Input'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { EmptyState } from '@/components/shared/EmptyState'
import { FAB } from '@/components/shared/FAB'
import { useBankAccounts, useBalanceHistory } from '@/hooks/useBankAccounts'
import { useTransfers } from '@/hooks/useTransfers'
import { useBankTransactions, usePendingPostings, useUnrecognizedSms } from '@/hooks/useBankTransactions'
import { useLending } from '@/hooks/useLending'
import { useBorrowing } from '@/hooks/useBorrowing'
import { useBudget } from '@/hooks/useBudget'
import { useBudgetGroups } from '@/hooks/useBudgetGroups'
import { useCreditCards, useCardTransactions } from '@/hooks/useCreditCards'
import { applyCardPayments } from '@/utils/budgetGroups'
import { suggestBudgetLine, suggestCountedLine, suggestLoan, isCardBill } from '@sms/smsMatch.js'
import { currentMonthKey } from '@/utils/dateHelpers'
import { DEFAULT_CURRENCY } from '@/utils/currencies'
import { useApp } from '@/context/AppContext'
import { BankLogo } from '@/components/shared/BankLogo'
import { AccountPicker } from '@/components/shared/AccountPicker'
import { AddFromSmsModal } from '@/components/shared/AddFromSmsModal'
import { formatCurrency } from '@/utils/currencyFormatter'
import { normCurrency, CURRENCIES } from '@/utils/currencies'
import { formatDate, toDateInput } from '@/utils/dateHelpers'
import toast from 'react-hot-toast'
import { setFlagOn } from '@/services/firestore'
import { cn } from '@/utils/cn'

const BLANK = { bankName: '', accountType: 'savings', balance: '', accountNumber: '' }
const ACCOUNT_TYPES = ['savings', 'current', 'investment', 'salary', 'joint', 'other']

const newId = () =>
  (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

const sumAllocations = (allocations = []) =>
  allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0)

export default function BankBalancesPage() {
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState(BLANK)
  const [deleteId, setDeleteId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [allocAccount, setAllocAccount] = useState(null)
  const [showTransfer, setShowTransfer] = useState(false)
  const [deleteTransferRec, setDeleteTransferRec] = useState(null)

  const { accounts: allAccounts, isLoading, addMutation, updateMutation, deleteMutation } = useBankAccounts()
  const { transfers: allTransfers, addMutation: addTransferMutation, deleteMutation: deleteTransferMutation } = useTransfers()
  const { transactions: bankTxns, updateMutation: updateTxnMutation, dismissMutation, linkToLoanMutation, createLoanMutation, confirmDisbursementMutation, fileMutation, unfileMutation, unlinkLoanMutation } = useBankTransactions()
  const { lendings } = useLending()
  const { borrowings } = useBorrowing()
  const [reviewTxn, setReviewTxn] = useState(null)
  const [unrecognizedSms, setUnrecognizedSms] = useState(null)
  const [showAddFromSms, setShowAddFromSms] = useState(false)
  const [showAllReview, setShowAllReview] = useState(false)
  const [showAllSms, setShowAllSms] = useState(false)
  const { sumFor } = usePendingPostings()
  const { unresolved: unresolvedSms, resolveMutation: resolveSmsMutation, recordMutation: recordSmsMutation } = useUnrecognizedSms()
  const { activeCurrency, balancesHidden, toggleBalancesHidden } = useApp()

  // Scope everything on this page to the active currency world.
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === activeCurrency)
  const totalBalance = accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0)
  const accountIds = new Set(accounts.map(a => a.id))
  const transfers = allTransfers.filter(t => accountIds.has(t.fromAccountId) || accountIds.has(t.toAccountId))

  // Bank SMS that didn't line up with anything the app already knew about —
  // i.e. spending we never recorded. Everything else is confirmed and silent.
  // Card bill payments are left out: they reach the budget through the card.
  const unreviewed = bankTxns.filter(t => !t.matchedHistoryId && !t.dismissed && !isCardBill(t) && (!t.accountId || accountIds.has(t.accountId)))

  // One-tap guesses for this month's unreviewed money (functions/smsMatch.js):
  // the SMS carry no names, so it's by amount — an unpaid budget line of about
  // this size, or a loan with exactly this much left.
  const monthKey = currentMonthKey()
  const budgetDocId = activeCurrency === DEFAULT_CURRENCY ? monthKey : `${monthKey}__${activeCurrency}`
  const { budget } = useBudget(monthKey)
  const { groups } = useBudgetGroups()
  const { cards } = useCreditCards()
  const { transactions: cardTxns } = useCardTransactions()
  const budgetLines = applyCardPayments(budget?.items || [], groups, cards.filter(c => normCurrency(c.currency) === activeCurrency), cardTxns, monthKey)
    .filter(i => !i.cardName) // card bills come from the card's own payments
  const openLoans = [
    ...lendings.filter(l => l.status !== 'settled' && normCurrency(l.currency) === activeCurrency)
      .map(l => ({ id: l.id, kind: 'lending', name: l.borrowerName, amount: l.amountLent, remaining: l.balanceRemaining, date: l.dateLent ? toDateInput(l.dateLent) : '' })),
    ...borrowings.filter(b => b.status !== 'settled' && normCurrency(b.currency) === activeCurrency)
      .map(b => ({ id: b.id, kind: 'borrowing', name: b.lenderName, amount: b.amountBorrowed, remaining: b.balanceRemaining, date: b.dateBorrowed ? toDateInput(b.dateBorrowed) : '' })),
  ]
  const suggestFor = (t) => {
    if (String(t.date || '').slice(0, 7) !== monthKey) return null
    const loan = suggestLoan(openLoans, t)
    if (loan) return { kind: loan.kind, loanId: loan.id, label: t.direction === 'credit' ? `${loan.name} repaying you` : `Repaying ${loan.name}` }
    const line = suggestBudgetLine(budgetLines, t)
    if (line) return { kind: 'budget', category: line.category, label: line.category }
    const paid = suggestCountedLine(budgetLines, t)
    return paid ? { kind: 'counted', category: paid.category, label: `${paid.category}, already counted` } : null
  }
  // Hide rows that need no review (one, older ones, or all), with Undo.
  const hideRows = async (coll, field, ids, label) => {
    try { await setFlagOn(coll, ids, field, true) } catch (err) { console.error(err); return toast.error('Failed to update') }
    toast(tt => (
      <span className="flex items-center gap-3 text-sm">
        {label}
        <button className="font-semibold text-[var(--accent-text)]"
          onClick={() => { toast.dismiss(tt.id); setFlagOn(coll, ids, field, false) }}>Undo</button>
      </span>
    ), { icon: '✓' })
  }
  const olderIds = unreviewed.filter(t => !String(t.date || '').startsWith(monthKey)).map(t => t.id)
  const hideTxns = (ids, label) => hideRows('bank_transactions', 'dismissed', ids, label)
  const hideSms = (ids, label) => hideRows('unrecognized_sms', 'resolved', ids, label)

  // remember = file the same kind of payment automatically from now on.
  const acceptSuggestion = async (t, sug, remember = true) => {
    try {
      if (sug.kind === 'counted') await fileMutation.mutateAsync({ txn: t, docId: budgetDocId, category: sug.category, remember: true, counted: true })
      else if (sug.kind === 'budget') await fileMutation.mutateAsync({ txn: t, docId: budgetDocId, category: sug.category, remember })
      else {
        // Amount alone can't prove who paid: always offer an immediate Undo.
        await linkToLoanMutation.mutateAsync({ txn: t, kind: sug.kind, loanId: sug.loanId })
        toast(tt => (
          <span className="flex items-center gap-3 text-sm">
            Recorded: {sug.label}
            <button className="font-semibold text-[var(--accent-text)]"
              onClick={() => { toast.dismiss(tt.id); unlinkLoanMutation.mutate(t) }}>Undo</button>
          </span>
        ), { icon: '✓', duration: 8000 })
        return true
      }
      toast.success(sug.kind === 'counted' ? `Got it · next time it goes to ${sug.category} automatically`
        : sug.kind === 'budget' ? `Added to ${sug.category}${remember ? ' · will do this automatically' : ''}` : 'Repayment recorded')
      return true
    } catch (err) { console.error(err); toast.error('Failed to save'); return false }
  }

  const openAdd = () => { setForm({ ...BLANK, currency: activeCurrency }); setEditId(null); setShowForm(true) }
  const openEdit = (acc) => {
    setForm({ bankName: acc.bankName || '', accountType: acc.accountType || 'savings', balance: String(acc.balance || ''), currency: normCurrency(acc.currency), accountNumber: acc.accountNumber || '' })
    setEditId(acc.id)
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.bankName.trim()) return toast.error('Enter a bank name')
    setSaving(true)
    try {
      const data = { ...form, balance: Number(form.balance) || 0, currency: normCurrency(form.currency || activeCurrency) }
      if (editId) await updateMutation.mutateAsync({ id: editId, data, logHistory: true })
      else await addMutation.mutateAsync(data)
      setShowForm(false)
      toast.success(editId ? 'Updated' : 'Account added')
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  const handleDelete = async () => {
    try {
      await deleteMutation.mutateAsync(deleteId)
      setDeleteId(null)
      toast.success('Account removed')
    } catch (err) { console.error(err); toast.error('Failed to delete') }
  }

  const handleDeleteTransfer = async () => {
    try {
      await deleteTransferMutation.mutateAsync(deleteTransferRec)
      setDeleteTransferRec(null)
      toast.success('Transfer reversed')
    } catch (err) { console.error(err); toast.error('Failed to reverse') }
  }

  return (
    <>
      <div className="px-4 md:px-8 pt-4 md:pt-6 pb-28 md:pb-6 space-y-4 animate-fade-in">

        {/* Total balance hero */}
        {accounts.length > 0 && (
          <Card
            className="overflow-hidden"
            style={{ background: 'var(--brand-gradient)', border: 'none', boxShadow: 'var(--brand-glow)' }}
          >
            <CardContent className="pt-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm mb-1" style={{ color: 'rgba(255,255,255,0.70)' }}>Total Balance</p>
                  <p className="text-3xl font-bold text-white">
                    <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(9px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
                      {formatCurrency(totalBalance, activeCurrency)}
                    </span>
                  </p>
                  <p className="text-xs mt-1" style={{ color: 'rgba(255,255,255,0.60)' }}>
                    Across {accounts.length} account{accounts.length !== 1 ? 's' : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={toggleBalancesHidden}
                    aria-label={balancesHidden ? 'Show balances' : 'Hide balances'}
                    className="inline-flex items-center justify-center w-9 h-9 rounded-full text-white bg-white/20 hover:bg-white/30 transition-colors backdrop-blur-sm"
                  >
                    {balancesHidden ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                  {accounts.length >= 2 && (
                    <button
                      onClick={() => setShowTransfer(true)}
                      className="inline-flex items-center gap-1.5 px-3 h-9 rounded-[var(--radius-md)] text-sm font-semibold text-white bg-white/20 hover:bg-white/30 transition-colors backdrop-blur-sm"
                    >
                      <ArrowLeftRight size={15} /> Transfer
                    </button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {!isLoading && accounts.length === 0 && (
          <EmptyState
            icon={<Wallet size={26} />}
            title="No accounts yet"
            description="Add your bank accounts to track balances"
            action={<Button onClick={openAdd}>Add Account</Button>}
          />
        )}

        {accounts.map(acc => (
          <AccountCard
            key={acc.id}
            acc={acc}
            onAllocate={() => setAllocAccount(acc)}
            onEdit={() => openEdit(acc)}
            onDelete={() => setDeleteId(acc.id)}
            pendingSum={sumFor(acc.id)}
            txns={bankTxns.filter(t => t.accountId === acc.id)}
            onReviewTxn={setReviewTxn}
          />
        ))}

        {unresolvedSms.length > 0 && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-2 px-1">
              <p className="section-label flex items-center gap-1.5 text-[var(--danger)]">
                <MessageCircleWarning size={13} /> Unrecognized Messages · {unresolvedSms.length}
              </p>
              <button onClick={() => hideSms(unresolvedSms.map(s => s.id), `Dismissed ${unresolvedSms.length} messages`)}
                className="text-xs font-semibold text-[var(--accent-text)] shrink-0">Dismiss all</button>
            </div>
            <Card>
              <CardContent className="py-1 divide-y divide-[var(--border)]">
                {(showAllSms ? unresolvedSms : unresolvedSms.slice(0, 8)).map(s => (
                  <div key={s.id} className="flex items-center gap-2">
                  <button
                    onClick={() => setUnrecognizedSms(s)}
                    className="flex-1 min-w-0 flex items-center justify-between gap-2 py-2.5 text-left active:opacity-70 transition-opacity"
                  >
                    <div className="min-w-0">
                      <p className="text-sm text-[var(--text-1)] truncate">{s.rawText}</p>
                      <p className="text-xs text-[var(--text-3)]">Couldn't read this one - tap to review</p>
                    </div>
                    <ChevronRight size={14} className="text-[var(--text-3)] shrink-0" />
                  </button>
                  <button onClick={() => hideSms([s.id], 'Dismissed')} aria-label="Dismiss"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] active:scale-95 transition-all shrink-0">
                    <X size={15} />
                  </button>
                  </div>
                ))}
                {unresolvedSms.length > 8 && (
                  <button onClick={() => setShowAllSms(v => !v)} className="w-full py-2.5 text-xs font-semibold text-[var(--accent-text)]">
                    {showAllSms ? 'Show less' : `Show all ${unresolvedSms.length}`}
                  </button>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {unreviewed.length > 0 && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-2 px-1">
              <p className="section-label">Review · {unreviewed.length}</p>
              {olderIds.length > 0 ? (
                <button onClick={() => hideTxns(olderIds, `Cleared ${olderIds.length} from earlier months`)}
                  className="text-xs font-semibold text-[var(--accent-text)] shrink-0">Clear {olderIds.length} from earlier months</button>
              ) : (
                <button onClick={() => hideTxns(unreviewed.map(t => t.id), `Dismissed ${unreviewed.length}`)}
                  className="text-xs font-semibold text-[var(--accent-text)] shrink-0">Dismiss all</button>
              )}
            </div>
            <Card>
              <CardContent className="py-1 divide-y divide-[var(--border)]">
                {(showAllReview ? unreviewed : unreviewed.slice(0, 8)).map(t => {
                  const sug = suggestFor(t)
                  return (
                    <div key={t.id} className="flex items-center gap-2 py-2.5">
                      <button onClick={() => setReviewTxn(t)} className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left active:opacity-70 transition-opacity">
                        <div className="min-w-0">
                          <p className="text-sm text-[var(--text-1)] truncate">{t.description || 'Unlabelled'}</p>
                          {sug ? (
                            <p className="text-xs text-[var(--accent-text)] truncate flex items-center gap-1">
                              <Sparkles size={11} className="shrink-0" /> {sug.label}?
                            </p>
                          ) : (
                            <p className="text-xs text-[var(--text-3)] truncate">
                              {formatDate(t.date)}{t.accountId ? '' : ' · unknown account'}
                            </p>
                          )}
                        </div>
                        <span className={cn('text-sm font-semibold tabular-nums shrink-0', t.direction === 'credit' ? 'text-[var(--success)]' : 'text-[var(--text-1)]')}>
                          {t.direction === 'credit' ? '+' : '\u2212'}{formatCurrency(t.amount, activeCurrency)}
                        </span>
                      </button>
                      {sug && (
                        <button
                          onClick={() => acceptSuggestion(t, sug)}
                          aria-label={`Yes, ${sug.label}`}
                          className="w-8 h-8 rounded-full flex items-center justify-center bg-[var(--success-bg)] text-[var(--success)] hover:brightness-95 active:scale-95 transition-all shrink-0"
                        >
                          <Check size={15} strokeWidth={3} />
                        </button>
                      )}
                      <button onClick={() => hideTxns([t.id], 'Dismissed')} aria-label="Dismiss"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] active:scale-95 transition-all shrink-0">
                    <X size={15} />
                  </button>
                    </div>
                  )
                })}
                {unreviewed.length > 8 && (
                  <button onClick={() => setShowAllReview(v => !v)} className="w-full py-2.5 text-xs font-semibold text-[var(--accent-text)]">
                    {showAllReview ? 'Show less' : `Show all ${unreviewed.length}`}
                  </button>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {transfers.length > 0 && (
          <div>
            <p className="section-label mb-2 px-1">Recent Transfers</p>
            <Card>
              <CardContent className="py-1 divide-y divide-[var(--border)]">
                {transfers.slice(0, 8).map(t => (
                  <div key={t.id} className="flex items-center justify-between gap-2 py-2.5 group">
                    <div className="min-w-0">
                      <p className="text-sm text-[var(--text-1)] truncate">
                        <span className="font-medium">{t.fromName || 'Account'}</span>
                        <ArrowLeftRight size={11} className="inline mx-1.5 text-[var(--text-3)]" />
                        <span className="font-medium">{t.toName || 'Account'}</span>
                      </p>
                      <p className="text-xs text-[var(--text-3)] truncate">{formatDate(t.date)}{t.note ? ` · ${t.note}` : ''}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm font-semibold text-[var(--text-1)] tabular-nums">{formatCurrency(t.amount, activeCurrency)}</span>
                      <button
                        onClick={() => setDeleteTransferRec(t)}
                        title="Reverse this transfer"
                        className="text-[var(--text-3)] hover:text-[var(--danger)] transition-all md:opacity-0 md:group-hover:opacity-100"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        )}

        {accounts.length > 0 && (
          <button
            onClick={() => setShowAddFromSms(true)}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] text-sm font-medium text-[var(--accent-text)] hover:bg-[var(--surface-2)] transition-colors"
          >
            <ClipboardPaste size={14} /> Add from SMS
          </button>
        )}
      </div>

      <FAB onClick={openAdd} label="Add account" />

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editId ? 'Edit Account' : 'Add Account'}>
        <div className="space-y-4">
          <Input label="Bank Name" value={form.bankName} onChange={e => setForm(f => ({ ...f, bankName: e.target.value }))} placeholder="e.g. Emirates NBD, ADCB" />
          <div className="grid grid-cols-2 gap-3">
            <Select label="Account Type" value={form.accountType} onChange={e => setForm(f => ({ ...f, accountType: e.target.value }))}>
              {ACCOUNT_TYPES.map(t => <option key={t} value={t} className="capitalize">{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
            </Select>
            <Select label="Currency" value={form.currency || activeCurrency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
              {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
            </Select>
          </div>
          <Input label={`Current Balance (${form.currency || activeCurrency})`} type="number" value={form.balance} onChange={e => setForm(f => ({ ...f, balance: e.target.value }))} placeholder="0" />
          <div>
            <Input label="Full Account Number (optional)" value={form.accountNumber} onChange={e => setForm(f => ({ ...f, accountNumber: e.target.value }))} placeholder="e.g. 1012342919501" />
            <p className="text-xs text-[var(--text-3)] mt-1.5">
              Enter it and this account updates itself from bank SMS — balance comes straight from the bank, and your linked cheques/budget items get confirmed automatically.
            </p>
          </div>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setShowForm(false)} className="flex-1">Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      </Modal>

      <AllocationsModal
        account={allocAccount}
        onClose={() => setAllocAccount(null)}
        updateMutation={updateMutation}
      />

      {showTransfer && (
        <TransferModal
          accounts={accounts}
          onClose={() => setShowTransfer(false)}
          addMutation={addTransferMutation}
        />
      )}

      <ReviewModal
        txn={reviewTxn}
        onClose={() => setReviewTxn(null)}
        updateMutation={updateTxnMutation}
        dismissMutation={dismissMutation}
        linkToLoanMutation={linkToLoanMutation}
        unfileMutation={unfileMutation}
        unlinkLoanMutation={unlinkLoanMutation}
        fileMutation={fileMutation}
        budgetDocId={budgetDocId}
        lineNames={budgetLines.map(l => l.category)}
        suggestion={reviewTxn ? suggestFor(reviewTxn) : null}
        onAcceptSuggestion={acceptSuggestion}
        createLoanMutation={createLoanMutation}
        confirmDisbursementMutation={confirmDisbursementMutation}
        activeLendings={lendings.filter(l => l.status !== 'settled')}
        activeBorrowings={borrowings.filter(b => b.status !== 'settled')}
      />

      <UnrecognizedSmsModal
        sms={unrecognizedSms}
        onClose={() => setUnrecognizedSms(null)}
        accounts={accounts}
        resolveMutation={resolveSmsMutation}
        recordMutation={recordSmsMutation}
      />

      <AddFromSmsModal open={showAddFromSms} onClose={() => setShowAddFromSms(false)} />

      <ConfirmModal open={!!deleteId} onClose={() => setDeleteId(null)} onConfirm={handleDelete} title="Remove Account?" description="This will delete the account and its history." loading={deleteMutation.isPending} />

      <ConfirmModal
        open={!!deleteTransferRec}
        onClose={() => setDeleteTransferRec(null)}
        onConfirm={handleDeleteTransfer}
        title="Reverse this transfer?"
        description={deleteTransferRec ? `${formatCurrency(deleteTransferRec.amount, activeCurrency)} will move back from ${deleteTransferRec.toName || 'the destination'} to ${deleteTransferRec.fromName || 'the source'}.` : ''}
        loading={deleteTransferMutation.isPending}
      />
    </>
  )
}

// Any bank SMS transaction, matched or not. Every row opens this: rename its
// title, or link it to a loan repayment (no account re-posting — the balance
// is already true from the SMS, this only labels it). An unresolved one (no
// match yet, not dismissed) additionally offers Dismiss / Add to Budget.
function ReviewModal({ txn, onClose, updateMutation, dismissMutation, linkToLoanMutation, createLoanMutation, confirmDisbursementMutation, activeLendings = [], activeBorrowings = [], fileMutation, unfileMutation, unlinkLoanMutation, budgetDocId, lineNames = [], suggestion, onAcceptSuggestion }) {
  const { activeCurrency } = useApp()
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [showLoans, setShowLoans] = useState(false)
  const [showExisting, setShowExisting] = useState(false)
  const [showNewLoan, setShowNewLoan] = useState(false)
  const [newLoanName, setNewLoanName] = useState('')
  const [saving, setSaving] = useState(false)
  const [remember, setRemember] = useState(true)

  useEffect(() => {
    setTitle(txn?.description || '')
    setShowLoans(false)
    setCategory('')
    setShowExisting(false)
    setShowNewLoan(false)
    setNewLoanName('')
    setRemember(true)
  }, [txn?.id])

  if (!txn) return null

  // Credit = someone paid YOU back → matches an existing Lending record as a
  // repayment. Debit = you paid someone back → matches an existing Borrowing
  // record. The direction already tells us which list is relevant.
  const isCredit = txn.direction === 'credit'
  const kind = isCredit ? 'lending' : 'borrowing'
  const loanOptions = isCredit ? activeLendings : activeBorrowings
  // The other case entirely: this transaction isn't a repayment on anything
  // that already exists — it's the loan itself. A debit you handed to a
  // friend is a brand-new Lending; a credit someone handed you is a brand-new
  // Borrowing. Opposite of the repayment kind above.
  const newLoanKind = isCredit ? 'borrowing' : 'lending'
  // Records of that same new-loan kind that already exist — you may have
  // added the loan by hand before this transaction showed up, in which case
  // it just needs matching, not a brand-new record.
  const existingOptions = newLoanKind === 'lending' ? activeLendings : activeBorrowings
  const unresolved = !txn.matchedHistoryId && !txn.dismissed
  const titleChanged = title.trim() !== (txn.description || '')

  const handleSaveTitle = async () => {
    setSaving(true)
    try {
      await updateMutation.mutateAsync({ id: txn.id, data: { description: title.trim() } })
      toast.success('Saved')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  const handleDismiss = async () => {
    try {
      await dismissMutation.mutateAsync(txn.id)
      toast.success('Dismissed')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to dismiss') }
  }

  const handleLink = async (loanId) => {
    setSaving(true)
    try {
      await linkToLoanMutation.mutateAsync({ txn, kind, loanId })
      toast.success('Linked')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to link') }
    finally { setSaving(false) }
  }

  const handleConfirmExisting = async (loanId) => {
    setSaving(true)
    try {
      await confirmDisbursementMutation.mutateAsync({ txn, kind: newLoanKind, loanId })
      toast.success('Linked')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to link') }
    finally { setSaving(false) }
  }

  const handleCreateLoan = async () => {
    if (!newLoanName.trim()) return toast.error('Enter a name')
    setSaving(true)
    try {
      await createLoanMutation.mutateAsync({ txn, kind: newLoanKind, personName: newLoanName, currency: activeCurrency })
      toast.success('Saved')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  // Adds to the line of that name (or a new one) — this month's budget.
  const handleAddToBudget = async () => {
    if (!category.trim()) return toast.error('Pick or type a budget line')
    setSaving(true)
    try {
      await fileMutation.mutateAsync({ txn, docId: budgetDocId, category, remember })
      toast.success(`Added to ${category.trim()}${remember ? ' · will do this automatically' : ''}`)
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to add') }
    finally { setSaving(false) }
  }

  const handleAccept = async () => {
    setSaving(true)
    if (await onAcceptSuggestion(txn, suggestion, remember)) onClose()
    setSaving(false)
  }

  const handleUnlink = async () => {
    setSaving(true)
    try {
      await unlinkLoanMutation.mutateAsync(txn)
      toast.success(`Removed the repayment from ${txn.loanLink.person || 'the loan'}`)
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to undo') }
    finally { setSaving(false) }
  }

  const handleUnfile = async () => {
    setSaving(true)
    try {
      await unfileMutation.mutateAsync(txn)
      toast.success(txn.autoApplied.path ? `Undone: ${txn.autoApplied.category} is pending again` : `Removed from ${txn.autoApplied.category}`)
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to undo') }
    finally { setSaving(false) }
  }

  return (
    <Modal open={!!txn} onClose={onClose} title={unresolved ? 'Unreviewed Transaction' : 'Bank Transaction'}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-xs text-[var(--text-3)]">{formatDate(txn.date)}{txn.accountId ? '' : ' · unknown account'}</p>
          <span className={cn('text-base font-semibold tabular-nums', isCredit ? 'text-[var(--success)]' : 'text-[var(--text-1)]')}>
            {isCredit ? '+' : '−'}{formatCurrency(txn.amount, activeCurrency)}
          </span>
        </div>

        {txn.loanLink && (
          <div className="flex items-center gap-3 rounded-[var(--radius-md)] bg-[var(--success-bg)] px-3 py-2.5">
            <Check size={15} className="text-[var(--success)] shrink-0" />
            <p className="flex-1 min-w-0 text-sm text-[var(--text-1)]">
              Recorded as a repayment {txn.loanLink.kind === 'lending' ? 'from' : 'to'} <span className="font-semibold">{txn.loanLink.person || 'someone'}</span>
            </p>
            <button onClick={handleUnlink} disabled={saving} className="flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] shrink-0">
              <Undo2 size={13} /> Undo
            </button>
          </div>
        )}

        {txn.autoApplied && (
          <div className="flex items-center gap-3 rounded-[var(--radius-md)] bg-[var(--success-bg)] px-3 py-2.5">
            <Check size={15} className="text-[var(--success)] shrink-0" />
            <p className="flex-1 min-w-0 text-sm text-[var(--text-1)]">
              {txn.autoApplied.path ? (txn.autoApplied.kind === 'fee' ? 'Marked paid:' : 'Marked cleared:') : txn.autoApplied.amount ? 'Added to' : 'Already counted in'} <span className="font-semibold">{txn.autoApplied.category}</span>
              {(txn.autoApplied.ruleId || txn.autoApplied.path) && <span className="block text-[11px] text-[var(--text-3)]">{txn.autoApplied.path ? 'Matched automatically by amount' : 'Filed automatically for this kind of payment'}</span>}
            </p>
            <button onClick={handleUnfile} disabled={saving} className="flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] shrink-0">
              <Undo2 size={13} /> Undo
            </button>
          </div>
        )}

        {unresolved && suggestion && (
          <div className="rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--accent-light)] p-3 space-y-2.5">
            <div className="flex items-start gap-2">
              <Sparkles size={14} className="text-[var(--accent-text)] shrink-0 mt-0.5" />
              <p className="text-sm text-[var(--text-1)]">Looks like <span className="font-semibold">{suggestion.label}</span></p>
            </div>
            {suggestion.kind === 'counted' && (
              <p className="text-xs text-[var(--text-2)]">This line is already paid, so nothing gets added. Nest just learns it and files this payment there automatically from next month.</p>
            )}
            {suggestion.kind === 'budget' && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-2)]">
                <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
                Do this automatically next time
              </label>
            )}
            <Button onClick={handleAccept} disabled={saving} className="w-full"><Check size={14} /> Yes, that's right</Button>
          </div>
        )}

        <Input label="Title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Unlabelled" />

        {loanOptions.length > 0 && !showLoans && (
          <button
            onClick={() => setShowLoans(true)}
            className="w-full text-sm font-medium text-[var(--accent-text)] text-left py-1"
          >
            Link to a loan →
          </button>
        )}

        {showLoans && (
          <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border)] p-1">
            {loanOptions.map(l => (
              <button
                key={l.id}
                disabled={saving}
                onClick={() => handleLink(l.id)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--surface-2)] text-left transition-colors"
              >
                <span className="text-sm text-[var(--text-1)] truncate">{l.borrowerName || l.lenderName || 'Untitled'}</span>
                <span className="text-xs text-[var(--text-2)] tabular-nums shrink-0">{formatCurrency(l.balanceRemaining, activeCurrency)} left</span>
              </button>
            ))}
          </div>
        )}

        {existingOptions.length > 0 && !showExisting && (
          <button
            onClick={() => setShowExisting(true)}
            className="w-full text-sm font-medium text-[var(--accent-text)] text-left py-1"
          >
            Or match it to a loan you already added →
          </button>
        )}

        {showExisting && (
          <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border)] p-1">
            {existingOptions.map(l => (
              <button
                key={l.id}
                disabled={saving}
                onClick={() => handleConfirmExisting(l.id)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--surface-2)] text-left transition-colors"
              >
                <span className="text-sm text-[var(--text-1)] truncate">{l.borrowerName || l.lenderName || 'Untitled'}</span>
                <span className="text-xs text-[var(--text-2)] tabular-nums shrink-0">{formatCurrency(l.amountLent ?? l.amountBorrowed, activeCurrency)}</span>
              </button>
            ))}
          </div>
        )}

        {!showNewLoan && (
          <button
            onClick={() => setShowNewLoan(true)}
            className="w-full text-sm font-medium text-[var(--accent-text)] text-left py-1"
          >
            + Log as a new loan you {newLoanKind === 'lending' ? 'gave' : 'took'}
          </button>
        )}

        {showNewLoan && (
          <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
            <Input
              label={newLoanKind === 'lending' ? "Who'd you lend it to?" : "Who'd you borrow it from?"}
              value={newLoanName}
              onChange={e => setNewLoanName(e.target.value)}
              placeholder="Name"
            />
            <Button onClick={handleCreateLoan} disabled={saving} className="w-full">{saving ? 'Saving…' : 'Save as New Loan'}</Button>
          </div>
        )}

        {unresolved && (
          <div className="border-t border-[var(--border)] pt-4 space-y-3">
            <Input label="Or add to a budget line" list="budget-lines" value={category} onChange={e => setCategory(e.target.value)} placeholder="Pick a line or type a new one" />
            <datalist id="budget-lines">{lineNames.map(n => <option key={n} value={n} />)}</datalist>
            {!suggestion && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-2)]">
                <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
                Do this automatically for this kind of payment
              </label>
            )}
            <div className="flex gap-3">
              <Button variant="secondary" onClick={handleDismiss} disabled={saving} className="flex-1">Dismiss</Button>
              <Button onClick={handleAddToBudget} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Add to Budget'}</Button>
            </div>
          </div>
        )}

        <div className="flex gap-3 border-t border-[var(--border)] pt-4">
          <Button variant="secondary" onClick={onClose} className="flex-1">Close</Button>
          <Button onClick={handleSaveTitle} disabled={saving || !titleChanged} className="flex-1">{saving ? 'Saving…' : 'Save Title'}</Button>
        </div>
      </div>
    </Modal>
  )
}

// Manual fallback for an SMS neither parser could understand — shows the raw
// text so nothing is guessed, and either records it as a real transaction
// (same "bank SMS is truth" balance handling as the automated path) or
// dismisses it if it turns out not to matter (promo text, an OTP, etc).
function UnrecognizedSmsModal({ sms, onClose, accounts = [], resolveMutation, recordMutation }) {
  const { activeCurrency } = useApp()
  const [accountId, setAccountId] = useState('')
  const [direction, setDirection] = useState('debit')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(toDateInput(new Date()))
  const [description, setDescription] = useState('')
  const [balanceAfter, setBalanceAfter] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setAccountId('')
    setDirection('debit')
    setAmount('')
    setDate(toDateInput(new Date()))
    setDescription('')
    setBalanceAfter('')
  }, [sms?.id])

  if (!sms) return null

  const handleDismiss = async () => {
    setSaving(true)
    try {
      await resolveMutation.mutateAsync(sms.id)
      toast.success('Dismissed')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to dismiss') }
    finally { setSaving(false) }
  }

  const handleRecord = async () => {
    if (!accountId) return toast.error('Pick an account')
    const amt = Number(amount)
    if (!amt || amt <= 0) return toast.error('Enter an amount')
    setSaving(true)
    try {
      await recordMutation.mutateAsync({
        smsId: sms.id,
        accountId,
        data: {
          direction, amount: amt, date, description: description.trim(),
          balanceAfter: balanceAfter.trim() === '' ? null : Number(balanceAfter),
          rawText: sms.rawText,
        },
      })
      toast.success('Transaction recorded')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to record') }
    finally { setSaving(false) }
  }

  return (
    <Modal open={!!sms} onClose={onClose} title="Unrecognized Message">
      <div className="space-y-4">
        <div className="rounded-[var(--radius-md)] bg-[var(--surface-2)] p-3">
          <p className="text-xs text-[var(--text-2)] whitespace-pre-wrap leading-relaxed">{sms.rawText}</p>
        </div>
        <p className="text-xs text-[var(--text-3)]">
          I couldn't read this one automatically. Fill in what it says below to record it, or dismiss it if it's not a transaction.
        </p>

        <AccountPicker label="Account" accounts={accounts} value={accountId} onChange={setAccountId} noneLabel="Pick one" />

        <div className="grid grid-cols-2 gap-3">
          <Select label="Direction" value={direction} onChange={e => setDirection(e.target.value)}>
            <option value="debit">Money out</option>
            <option value="credit">Money in</option>
          </Select>
          <Input label={`Amount (${activeCurrency})`} type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" />
        </div>

        <Input label="Date" type="date" value={date} onChange={e => setDate(e.target.value)} />
        <Input label="Description (optional)" value={description} onChange={e => setDescription(e.target.value)} placeholder="e.g. Loan EMI" />
        <Input
          label={`Balance after, if the SMS said one (${activeCurrency})`}
          type="number" value={balanceAfter} onChange={e => setBalanceAfter(e.target.value)}
          placeholder="Leave blank to just apply the amount"
        />

        <div className="flex gap-3 border-t border-[var(--border)] pt-4">
          <Button variant="secondary" onClick={handleDismiss} disabled={saving} className="flex-1">Dismiss</Button>
          <Button onClick={handleRecord} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Record Transaction'}</Button>
        </div>
      </div>
    </Modal>
  )
}


// One account: minimal by default (logo, balance, a "Details" toggle). Expanding
// reveals allocations + recent activity, so cards stay short until you want more.
function AccountCard({ acc, onAllocate, onEdit, onDelete, pendingSum = 0, txns = [], onReviewTxn }) {
  const [expanded, setExpanded] = useState(false)
  const { balancesHidden } = useApp()
  const cur = normCurrency(acc.currency)
  const allocations = acc.allocations || []
  const allocated = sumAllocations(allocations)
  const free = (Number(acc.balance) || 0) - allocated
  const overAllocated = free < 0
  const smsTracked = !!acc.accountNumber

  return (
    <Card>
      <CardContent className="pt-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <BankLogo name={acc.bankName} size={44} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--text-1)] truncate">{acc.bankName}</p>
              <p className="text-xs text-[var(--text-2)] capitalize">{acc.accountType}</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button onClick={onAllocate} title="Allocate balance" className={cn('transition-colors', allocations.length ? 'text-[var(--accent-text)]' : 'text-[var(--text-3)] hover:text-[var(--accent-text)]')}><PiggyBank size={15} /></button>
            <button onClick={onEdit} title="Edit account" className="text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors"><Pencil size={15} /></button>
            <button onClick={onDelete} title="Remove account" className="text-[var(--text-3)] hover:text-[var(--danger)] transition-colors"><Trash2 size={15} /></button>
          </div>
        </div>

        <div className="mt-5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-3)]">
            {smsTracked ? 'Balance · from bank SMS' : 'Balance'}
          </p>
          <p className="text-[1.7rem] leading-tight font-bold text-[var(--text-1)] tracking-tight mt-1">
            <span style={{ display: 'inline-block', filter: balancesHidden ? 'blur(7px)' : 'blur(0px)', userSelect: balancesHidden ? 'none' : 'auto', transition: 'filter .25s ease' }}>
              {formatCurrency(acc.balance, cur)}
            </span>
          </p>
          {pendingSum !== 0 && (
            <p className="text-xs text-[var(--text-2)] mt-1.5">
              {formatCurrency(pendingSum, cur)} pending · projected{' '}
              <span className="font-semibold text-[var(--text-1)]">{formatCurrency((Number(acc.balance) || 0) + pendingSum, cur)}</span>
            </p>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-[var(--border)] flex items-center justify-between gap-2">
          <button onClick={() => setExpanded(v => !v)} className="flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity">
            {expanded ? <>Hide details <ChevronUp size={13} /></> : <>Details <ChevronDown size={13} /></>}
          </button>
          {!expanded && allocations.length > 0 && (
            <span className="text-xs text-[var(--text-2)]">
              <span className={cn('font-semibold', overAllocated ? 'text-[var(--danger)]' : 'text-[var(--success)]')}>{formatCurrency(free, cur)}</span> free
            </span>
          )}
        </div>

        {expanded && (
          <div className="mt-4">
            {allocations.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="section-label">Allocated</p>
                  <p className="text-xs text-[var(--text-2)]">{formatCurrency(allocated, cur)} of {formatCurrency(acc.balance, cur)}</p>
                </div>
                <ProgressBar value={allocated} max={Number(acc.balance) || 0} kind="expense" />
                <div className="space-y-1.5 pt-0.5">
                  {allocations.map(a => (
                    <div key={a.id} className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-2)] truncate pr-2">{a.label || 'Untitled'}</span>
                      <span className="text-[var(--text-1)] font-medium shrink-0">{formatCurrency(Number(a.amount) || 0, cur)}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between text-xs pt-1.5 border-t border-[var(--border)]">
                  <span className={cn('font-medium', overAllocated ? 'text-[var(--danger)]' : 'text-[var(--text-2)]')}>{overAllocated ? 'Over-allocated' : 'Free to use'}</span>
                  <span className={cn('font-semibold', overAllocated ? 'text-[var(--danger)]' : 'text-[var(--success)]')}>{formatCurrency(free, cur)}</span>
                </div>
              </div>
            )}
            {txns.length > 0 && (
              <div className={cn(allocations.length > 0 && 'mt-4 pt-4 border-t border-[var(--border)]')}>
                <p className="section-label mb-2">From Bank</p>
                <div className="space-y-1.5">
                  {txns.slice(0, 6).map(t => (
                    <button
                      key={t.id}
                      onClick={() => onReviewTxn?.(t)}
                      className="w-full flex items-center justify-between gap-2 text-xs -mx-1 px-1 py-0.5 rounded-[var(--radius-sm)] text-left hover:bg-[var(--surface-2)] active:opacity-70 transition-colors"
                    >
                      <span className="text-[var(--text-2)] truncate pr-2 flex items-center">
                        {t.autoApplied ? t.autoApplied.category : (t.description || 'Unlabelled')}
                        {(t.matchedHistoryId || t.autoApplied) && <span className="text-[var(--success)] ml-1.5">✓</span>}
                        <ChevronRight size={12} className="text-[var(--text-3)] ml-1 shrink-0" />
                      </span>
                      <span className={cn('font-medium shrink-0 tabular-nums', t.direction === 'credit' ? 'text-[var(--success)]' : 'text-[var(--text-1)]')}>
                        {t.direction === 'credit' ? '+' : '−'}{formatCurrency(t.amount, cur)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className={cn((allocations.length > 0 || txns.length > 0) && 'mt-4 pt-4 border-t border-[var(--border)]')}>
              <AccountActivity accountId={acc.id} currency={cur} />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function TransferModal({ accounts, onClose, addMutation }) {
  const { activeCurrency } = useApp()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(toDateInput(new Date()))
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const fromAcc = accounts.find(a => a.id === from)
  const toAcc = accounts.find(a => a.id === to)
  const amt = Number(amount) || 0
  const insufficient = fromAcc && amt > (Number(fromAcc.balance) || 0)

  const submit = async () => {
    if (!from || !to) return toast.error('Pick both accounts')
    if (from === to) return toast.error('Choose two different accounts')
    if (amt <= 0) return toast.error('Enter an amount')
    setSaving(true)
    try {
      await addMutation.mutateAsync({
        fromAccountId: from, toAccountId: to,
        fromName: fromAcc?.bankName || '', toName: toAcc?.bankName || '',
        amount: amt, date, note: note.trim(),
      })
      toast.success('Transfer recorded')
      onClose()
    } catch (err) { console.error(err); toast.error('Transfer failed') }
    finally { setSaving(false) }
  }

  return (
    <Modal open onClose={onClose} title="Transfer money">
      <div className="space-y-4">
        <Select label="From account" value={from} onChange={e => { const v = e.target.value; setFrom(v); if (v === to) setTo('') }}>
          <option value="">Select account</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.bankName} · {formatCurrency(a.balance, activeCurrency)}</option>)}
        </Select>
        <Select label="To account" value={to} onChange={e => setTo(e.target.value)}>
          <option value="">Select account</option>
          {accounts.filter(a => a.id !== from).map(a => <option key={a.id} value={a.id}>{a.bankName}</option>)}
        </Select>
        <Input label={`Amount (${activeCurrency})`} type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" />
        {insufficient && (
          <p className="text-xs text-[var(--warning)] -mt-2">
            More than {fromAcc.bankName}'s balance — it will go negative.
          </p>
        )}
        <Input label="Date" type="date" value={date} onChange={e => setDate(e.target.value)} />
        <Input label="Note (optional)" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Monthly savings" />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={submit} disabled={saving} className="flex-1">{saving ? 'Transferring…' : 'Transfer'}</Button>
        </div>
      </div>
    </Modal>
  )
}

function AllocationsModal({ account, onClose, updateMutation }) {
  const [rows, setRows] = useState([])
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState(null)

  // Re-seed the editor whenever a different account is opened.
  if (account && loadedFor !== account.id) {
    setRows((account.allocations || []).map(a => ({ id: a.id || newId(), label: a.label || '', amount: String(a.amount ?? '') })))
    setLoadedFor(account.id)
  }
  if (!account && loadedFor !== null) setLoadedFor(null)

  if (!account) return null
  const cur = normCurrency(account.currency)

  const balance = Number(account.balance) || 0
  const allocated = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)
  const free = balance - allocated
  const overAllocated = free < 0

  const addRow = () => setRows(r => [...r, { id: newId(), label: '', amount: '' }])
  const removeRow = (id) => setRows(r => r.filter(x => x.id !== id))
  const updateRow = (id, patch) => setRows(r => r.map(x => x.id === id ? { ...x, ...patch } : x))

  const handleSave = async () => {
    const allocations = rows
      .filter(r => r.label.trim() || Number(r.amount) > 0)
      .map(r => ({ id: r.id, label: r.label.trim(), amount: Number(r.amount) || 0 }))
    setSaving(true)
    try {
      await updateMutation.mutateAsync({ id: account.id, data: { allocations } })
      toast.success('Allocations saved')
      onClose()
    } catch (err) { console.error(err); toast.error('Failed to save allocations') }
    finally { setSaving(false) }
  }

  return (
    <Modal open={!!account} onClose={onClose} title={`Allocate — ${account.bankName}`}>
      <div className="space-y-4">
        <p className="text-xs text-[var(--text-2)] leading-relaxed">
          Earmark parts of this {formatCurrency(balance, cur)} balance for specific purposes. Whatever's left is free to spend.
        </p>

        <div className="space-y-2">
          {rows.map(row => (
            <div key={row.id} className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <Input
                  placeholder="Purpose (e.g. Emergency fund)"
                  value={row.label}
                  onChange={e => updateRow(row.id, { label: e.target.value })}
                />
              </div>
              <div className="w-28 shrink-0">
                <Input
                  type="number"
                  placeholder="0"
                  value={row.amount}
                  onChange={e => updateRow(row.id, { amount: e.target.value })}
                />
              </div>
              <button
                onClick={() => removeRow(row.id)}
                className="h-10 w-9 shrink-0 flex items-center justify-center rounded-[var(--radius-md)] text-[var(--text-3)] hover:text-[var(--danger)] hover:bg-[var(--surface-2)] transition-all"
                title="Remove"
              >
                <X size={15} />
              </button>
            </div>
          ))}

          <Button variant="ghost" size="sm" onClick={addRow} className="w-full">
            <Plus size={14} /> Add allocation
          </Button>
        </div>

        {/* Live summary */}
        <div className="rounded-[var(--radius-md)] bg-[var(--surface-2)] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--text-2)]">Allocated</span>
            <span className="text-[var(--text-1)] font-medium">{formatCurrency(allocated, cur)}</span>
          </div>
          <ProgressBar value={allocated} max={balance} kind="expense" />
          <div className="flex items-center justify-between text-xs pt-0.5">
            <span className={cn('font-medium', overAllocated ? 'text-[var(--danger)]' : 'text-[var(--text-2)]')}>
              {overAllocated ? 'Over-allocated by' : 'Free to use'}
            </span>
            <span className={cn('font-semibold', overAllocated ? 'text-[var(--danger)]' : 'text-[var(--success)]')}>
              {formatCurrency(Math.abs(free), cur)}
            </span>
          </div>
        </div>

        <div className="flex gap-3">
          <Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  )
}

// Icon per posting source so the user can tell at a glance what moved the money.
const ACTIVITY_ICON = {
  transfer: ArrowLeftRight,
  budget: Wallet,
  lending: Users,
  lending_repayment: Users,
  owned_cheque: Receipt,
  rented_cheque: Receipt,
  emi_payment: CalendarClock, // legacy entries
}

// What the APP initiated: cheque clearings, budget posts, lending, transfers
// and manual edits — newest first. Once an SMS confirms a posting, it's
// shown under "From Bank" instead (the bank's own record of it, with the
// bank's own description) — so confirmed postings drop out of this list to
// avoid showing the same money movement twice. Unconfirmed accounts (no
// accountNumber on file) never get confirmedAt, so nothing here is ever hidden.
function AccountActivity({ accountId, currency }) {
  const { data: history = [] } = useBalanceHistory(accountId)
  const [showAll, setShowAll] = useState(false)

  // Normalize both shapes (signed delta + reason, or manual old→new) into one list.
  const txns = history
    .filter(h => typeof h.delta !== 'number' || !h.confirmedAt)
    .map(h => {
      const isDelta = typeof h.delta === 'number'
      const delta = isDelta ? h.delta : (Number(h.newBalance) || 0) - (Number(h.oldBalance) || 0)
      const label = isDelta ? (h.reason || 'Adjustment') : 'Manual adjustment'
      const Icon = isDelta ? (ACTIVITY_ICON[h.sourceType] || Coins) : Pencil
      return { id: h.id, date: h.date, delta, label, Icon }
    })

  if (!txns.length) {
    return <p className="text-xs text-[var(--text-3)]">No activity yet.</p>
  }

  const shown = showAll ? txns.slice(0, 25) : txns.slice(0, 5)

  return (
    <div>
      <p className="section-label mb-2.5">Recent Activity</p>
      <div className="space-y-3">
        {shown.map(t => (
          <div key={t.id} className="flex items-center gap-2.5">
            <div className={cn(
              'w-7 h-7 rounded-full flex items-center justify-center shrink-0',
              t.delta >= 0 ? 'bg-[var(--success-bg)] text-[var(--success)]' : 'bg-[var(--danger-bg)] text-[var(--danger)]'
            )}>
              <t.Icon size={13} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[var(--text-1)] truncate">{t.label}</p>
              <p className="text-[11px] text-[var(--text-3)]">{formatDate(t.date)}</p>
            </div>
            <span className={cn('text-xs font-semibold tabular-nums shrink-0', t.delta >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]')}>
              {t.delta >= 0 ? '+' : '−'}{formatCurrency(Math.abs(t.delta), currency)}
            </span>
          </div>
        ))}
      </div>
      {txns.length > 5 && (
        <button
          onClick={() => setShowAll(v => !v)}
          className="mt-3 flex items-center gap-0.5 text-xs font-medium text-[var(--accent-text)] hover:opacity-80 transition-opacity"
        >
          {showAll ? <>Show less <ChevronUp size={12} /></> : <>View all activity <ChevronDown size={12} /></>}
        </button>
      )}
    </div>
  )
}

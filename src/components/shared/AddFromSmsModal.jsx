import { useState } from 'react'
import { X } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { AccountPicker } from '@/components/shared/AccountPicker'
import { useCreditCards, useCardTransactions } from '@/hooks/useCreditCards'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useBankTransactions } from '@/hooks/useBankTransactions'
import { useApp } from '@/context/AppContext'
import { normCurrency } from '@/utils/currencies'
import toast from 'react-hot-toast'
import { parseCardSms, resolveCardAmount } from '@sms/smsParser.js'
import { parseBankSms, maskMatches } from '@sms/bankSmsParser.js'

const blankCardForm = () => ({ cardId: '', last4: '', bank: '', type: 'purchase', amount: '', originalAmount: '', originalCurrency: 'AED', merchant: '', date: '', availableBalance: '' })
const blankBankForm = () => ({ accountId: '', direction: 'debit', amount: '', description: '', date: '', balanceAfter: '' })

const buildCardForm = (parsed, cards) => {
  const cardDoc = cards.find(c => c.last4 === parsed.last4)
  const amount = resolveCardAmount(parsed, cardDoc?.availableBalance)
  return {
    cardId: cardDoc?.id || '', last4: parsed.last4, bank: parsed.bank, type: parsed.type,
    amount: String(amount), originalAmount: String(parsed.originalAmount), originalCurrency: parsed.originalCurrency,
    merchant: parsed.merchant || '', date: parsed.date || '', availableBalance: parsed.availableBalance ?? '',
  }
}

const buildBankForm = (parsed, accounts) => {
  const accountDoc = accounts.find(a => maskMatches(parsed.mask, a.accountNumber))
  return {
    accountId: accountDoc?.id || '', direction: parsed.direction, amount: String(parsed.amount),
    description: parsed.description || '', date: parsed.date || '', balanceAfter: parsed.balanceAfter ?? '',
  }
}

// Paste an SMS (yours or a backlog from days ago) and it's parsed with the
// exact same shared logic the live webhook uses — same detection, same
// amount/date resolution. A card-bill-payment message is both a card charge
// AND a bank debit, so both sections can appear at once, each saved
// independently. Nothing recognized at all → add either kind by hand.
export function AddFromSmsModal({ open, onClose }) {
  const { activeCurrency } = useApp()
  const { cards: allCards } = useCreditCards()
  const { addFromSmsMutation: addCardFromSms } = useCardTransactions()
  const { accounts: allAccounts } = useBankAccounts()
  const { addFromSmsMutation: addBankFromSms } = useBankTransactions()

  const cards = allCards.filter(c => normCurrency(c.currency) === activeCurrency)
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === activeCurrency)

  const [text, setText] = useState('')
  const [stage, setStage] = useState('paste') // 'paste' | 'preview'
  const [sections, setSections] = useState([]) // [{ id, kind: 'card'|'bank', form }]
  const [saving, setSaving] = useState({})

  const reset = () => {
    setText('')
    setStage('paste')
    setSections([])
    setSaving({})
  }

  const handleClose = () => { reset(); onClose() }

  const handleParse = () => {
    if (!text.trim()) return toast.error('Paste the SMS text first')
    const cardParsed = parseCardSms(text)
    const bankParsed = parseBankSms(text)

    const next = []
    if (cardParsed) next.push({ id: 'card', kind: 'card', form: buildCardForm(cardParsed, cards) })
    if (bankParsed) next.push({ id: 'bank', kind: 'bank', form: buildBankForm(bankParsed, accounts) })

    setSections(next)
    setStage('preview')
  }

  const addSection = (kind) => {
    setSections(s => [...s, { id: `${kind}-${Date.now()}`, kind, form: kind === 'card' ? blankCardForm() : blankBankForm() }])
  }
  const removeSection = (id) => setSections(s => s.filter(x => x.id !== id))
  const updateSection = (id, patch) => setSections(s => s.map(x => x.id === id ? { ...x, form: { ...x.form, ...patch } } : x))

  const handleSave = async (section) => {
    const { id, kind, form } = section
    if (!form.date) return toast.error('Pick a date')
    const amt = Number(form.amount)
    if (!amt || amt <= 0) return toast.error('Enter an amount')
    if (kind === 'card' && !form.cardId) return toast.error('Pick a card')
    if (kind === 'bank' && !form.accountId) return toast.error('Pick an account')

    setSaving(s => ({ ...s, [id]: true }))
    try {
      if (kind === 'card') {
        await addCardFromSms.mutateAsync({
          cardId: form.cardId, last4: form.last4, bank: form.bank, type: form.type,
          amount: amt,
          originalAmount: form.originalAmount ? Number(form.originalAmount) : amt,
          originalCurrency: form.originalCurrency || activeCurrency,
          merchant: form.merchant.trim(), date: form.date,
          availableBalance: form.availableBalance === '' ? null : Number(form.availableBalance),
          rawText: text,
        })
      } else {
        await addBankFromSms.mutateAsync({
          accountId: form.accountId, mask: null, direction: form.direction, amount: amt,
          description: form.description.trim(), date: form.date,
          balanceAfter: form.balanceAfter === '' ? null : Number(form.balanceAfter),
          rawText: text,
        })
      }
      toast.success('Transaction added')
      setSections(s => {
        const remaining = s.filter(x => x.id !== id)
        if (remaining.length === 0) { setStage('paste'); setText('') }
        return remaining
      })
    } catch (err) { console.error(err); toast.error('Failed to add') }
    finally { setSaving(s => ({ ...s, [id]: false })) }
  }

  const hasCard = sections.some(s => s.kind === 'card')
  const hasBank = sections.some(s => s.kind === 'bank')

  return (
    <Modal open={open} onClose={handleClose} title="Add from SMS">
      <div className="space-y-4">
        {stage === 'paste' && (
          <>
            <Textarea
              label="Paste the SMS text"
              value={text}
              onChange={e => setText(e.target.value)}
              rows={6}
              placeholder="Paste the full message here — a purchase, a payment, a debit, a credit…"
            />
            <div className="flex gap-3">
              <Button variant="secondary" onClick={handleClose} className="flex-1">Cancel</Button>
              <Button onClick={handleParse} className="flex-1">Parse</Button>
            </div>
          </>
        )}

        {stage === 'preview' && (
          <>
            {sections.length === 0 && (
              <p className="text-sm text-[var(--text-2)] text-center py-2">
                Couldn't detect a known SMS format. Add it manually below.
              </p>
            )}

            {sections.map(s => (
              <div key={s.id} className="rounded-[var(--radius-md)] border border-[var(--border)] p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-3)]">
                    {s.kind === 'card' ? 'Credit Card Transaction' : 'Bank Transaction'}
                  </p>
                  <button onClick={() => removeSection(s.id)} className="text-[var(--text-3)] hover:text-[var(--danger)] transition-colors">
                    <X size={14} />
                  </button>
                </div>

                {s.kind === 'card' ? (
                  <CardSection cards={cards} form={s.form} currency={activeCurrency} onChange={patch => updateSection(s.id, patch)} />
                ) : (
                  <BankSection accounts={accounts} form={s.form} currency={activeCurrency} onChange={patch => updateSection(s.id, patch)} />
                )}

                <Button onClick={() => handleSave(s)} disabled={saving[s.id]} className="w-full">
                  {saving[s.id] ? 'Saving…' : `Add ${s.kind === 'card' ? 'Card' : 'Bank'} Transaction`}
                </Button>
              </div>
            ))}

            {(!hasBank || !hasCard) && (
              <div className="flex items-center gap-3">
                {!hasBank && (
                  <button onClick={() => addSection('bank')} className="text-xs font-medium text-[var(--accent-text)]">
                    + Add a bank transaction
                  </button>
                )}
                {!hasCard && (
                  <button onClick={() => addSection('card')} className="text-xs font-medium text-[var(--accent-text)]">
                    + Add a card transaction
                  </button>
                )}
              </div>
            )}

            <Button variant="secondary" onClick={() => setStage('paste')} className="w-full">
              ← Back to paste
            </Button>
          </>
        )}
      </div>
    </Modal>
  )
}

function CardSection({ cards, form, currency, onChange }) {
  return (
    <div className="space-y-3">
      <Select
        label="Card"
        value={form.cardId}
        onChange={e => {
          const c = cards.find(c => c.id === e.target.value)
          onChange({ cardId: e.target.value, last4: c?.last4 || form.last4, bank: c?.cardName || form.bank })
        }}
      >
        <option value="">{form.last4 ? `No match — pick a card (ending ${form.last4})` : 'Select card'}</option>
        {cards.map(c => <option key={c.id} value={c.id}>{c.cardName} •••• {c.last4}</option>)}
      </Select>
      <div className="grid grid-cols-2 gap-3">
        <Select label="Type" value={form.type} onChange={e => onChange({ type: e.target.value })}>
          <option value="purchase">Purchase</option>
          <option value="payment">Payment</option>
        </Select>
        <Input label={`Amount (${currency})`} type="number" value={form.amount} onChange={e => onChange({ amount: e.target.value })} placeholder="0" />
      </div>
      {form.type === 'purchase' && (
        <Input label="Merchant (optional)" value={form.merchant} onChange={e => onChange({ merchant: e.target.value })} placeholder="e.g. Lulu Hypermarket" />
      )}
      <Input label="Date" type="date" value={form.date} onChange={e => onChange({ date: e.target.value })} />
    </div>
  )
}

function BankSection({ accounts, form, currency, onChange }) {
  return (
    <div className="space-y-3">
      <AccountPicker label="Account" accounts={accounts} value={form.accountId} onChange={v => onChange({ accountId: v })} noneLabel="Pick one" />
      <div className="grid grid-cols-2 gap-3">
        <Select label="Direction" value={form.direction} onChange={e => onChange({ direction: e.target.value })}>
          <option value="debit">Money out</option>
          <option value="credit">Money in</option>
        </Select>
        <Input label={`Amount (${currency})`} type="number" value={form.amount} onChange={e => onChange({ amount: e.target.value })} placeholder="0" />
      </div>
      <Input label="Description (optional)" value={form.description} onChange={e => onChange({ description: e.target.value })} placeholder="e.g. Loan EMI" />
      <Input label="Date" type="date" value={form.date} onChange={e => onChange({ date: e.target.value })} />
      <Input
        label={`Balance after, if the SMS said one (${currency})`}
        type="number" value={form.balanceAfter} onChange={e => onChange({ balanceAfter: e.target.value })}
        placeholder="Leave blank to just apply the amount"
      />
    </div>
  )
}

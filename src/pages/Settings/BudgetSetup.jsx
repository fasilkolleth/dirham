import { useState } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal, Plus, Landmark, CreditCard, ArrowUp, ArrowDown, Trash2 } from 'lucide-react'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Input'
import { CategoryIcon } from '@/components/shared/CategoryIcon'
import { AccountPicker } from '@/components/shared/AccountPicker'
import { useBudget } from '@/hooks/useBudget'
import { useBudgetGroups } from '@/hooks/useBudgetGroups'
import { useBankAccounts } from '@/hooks/useBankAccounts'
import { useCreditCards } from '@/hooks/useCreditCards'
import { useApp } from '@/context/AppContext'
import { formatCurrency } from '@/utils/currencyFormatter'
import { normCurrency } from '@/utils/currencies'
import { cn } from '@/utils/cn'
import { cardForItem } from '@/utils/budgetGroups'
import toast from 'react-hot-toast'

// One place for the monthly plan: categories (config/budget_groups, shared
// by AED/INR) each holding their recurring lines (the per-currency budget
// template). The Budget page's "Load from Template" copies these lines into
// a month, unchanged.

const SEED_GROUPS = [
  { name: 'Credit Cards',      fixed: false, rollover: false, cardLinked: true },
  { name: 'Monthly Meals',     fixed: true,  rollover: false, cardLinked: false },
  { name: 'Rent',              fixed: true,  rollover: false, cardLinked: false },
  { name: 'Loans',             fixed: true,  rollover: false, cardLinked: false },
  { name: 'Emergency',         fixed: false, rollover: true,  cardLinked: false },
  { name: 'Wifi & Mobile',     fixed: true,  rollover: false, cardLinked: false },
  { name: 'Transfer to India', fixed: false, rollover: false, cardLinked: false },
]
const UNCAT = '__uncategorised'
const INCOME = '__income'

const sum = (lines) => lines.reduce((s, l) => s + (Number(l.planned) || 0), 0)

export function BudgetSetup() {
  const { template, saveTemplateMutation } = useBudget()
  const { groups, isLoading: groupsLoading, saveMutation: saveGroupsMutation } = useBudgetGroups()
  const { activeCurrency: cur } = useApp()
  const { accounts: allAccounts } = useBankAccounts()
  const { cards: allCards } = useCreditCards()
  const accounts = allAccounts.filter(a => normCurrency(a.currency) === cur)
  const cards = allCards.filter(c => normCurrency(c.currency) === cur)
  const lines = template?.items || []

  const [expanded, setExpanded] = useState(() => new Set())
  const [lineSheet, setLineSheet] = useState(null)    // { id|null, form }
  const [groupSheet, setGroupSheet] = useState(null)  // { id|null, form }
  const [deleteGroup, setDeleteGroup] = useState(null)

  const saveLines = (items) => saveTemplateMutation.mutateAsync({ items })
  const saveGroups = (next) => saveGroupsMutation.mutateAsync(next)
  const toggle = (id) => setExpanded(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  // ── Sections: each category's expense lines, then uncategorised, then income.
  const groupIds = new Set(groups.map(g => g.id))
  const expenseLines = lines.filter(l => l.type !== 'income')
  const incomeLines = lines.filter(l => l.type === 'income')
  const uncategorised = expenseLines.filter(l => !groupIds.has(l.groupId))
  const sections = [
    ...groups.map(g => ({ id: g.id, group: g, title: g.name, lines: expenseLines.filter(l => l.groupId === g.id) })),
    ...(uncategorised.length ? [{ id: UNCAT, title: 'Uncategorised', lines: uncategorised }] : []),
    { id: INCOME, title: 'Income', income: true, lines: incomeLines },
  ]
  const totalIncome = sum(incomeLines)
  const totalSpend = sum(expenseLines)
  const left = totalIncome - totalSpend

  // ── Lines
  const openLine = (line, defaults = {}) => setLineSheet({
    id: line?.id || null,
    form: {
      category: line?.category || '', planned: line ? String(line.planned ?? '') : '',
      type: line?.type || defaults.type || 'expense', groupId: line?.groupId ?? defaults.groupId ?? '',
      accountId: line?.accountId || '',
      // Same link the Budget page uses: saved cardId, else matched by name.
      cardId: (line && cardForItem(line, cards)?.id) || '',
    },
  })
  const submitLine = async () => {
    const { id, form } = lineSheet
    if (!form.category.trim()) return toast.error('Give the line a name')
    const isCardGroup = groups.find(g => g.id === form.groupId)?.cardLinked && form.type === 'expense'
    const data = {
      category: form.category.trim(), planned: Number(form.planned) || 0, type: form.type,
      groupId: form.type === 'income' ? '' : form.groupId,
      // A card bill line takes its paid amount from the card; the payment SMS
      // already moves the bank balance, so it never posts to an account too.
      accountId: isCardGroup && form.cardId ? '' : form.accountId,
      ...(isCardGroup ? { cardId: form.cardId } : {}),
    }
    const next = id
      ? lines.map(l => {
          if (l.id !== id) return l
          const base = { ...l }
          if (!isCardGroup) delete base.cardId // moved out of the card-bills category
          return { ...base, ...data }
        })
      : [...lines, { ...data, id: crypto.randomUUID() }]
    await saveLines(next)
    setLineSheet(null)
    toast.success(id ? 'Saved' : 'Line added')
  }
  const removeLine = async () => {
    await saveLines(lines.filter(l => l.id !== lineSheet.id))
    setLineSheet(null)
    toast.success('Line removed')
  }

  // ── Categories
  const openGroup = (g) => setGroupSheet({
    id: g?.id || null,
    form: { name: g?.name || '', fixed: !!g?.fixed, rollover: !!g?.rollover, cardLinked: !!g?.cardLinked },
  })
  const submitGroup = async () => {
    const { id, form } = groupSheet
    if (!form.name.trim()) return toast.error('Give the category a name')
    const gid = id || crypto.randomUUID()
    const saved = { ...(groups.find(g => g.id === gid) || {}), ...form, name: form.name.trim(), id: gid }
    let next = id ? groups.map(g => g.id === gid ? saved : g) : [...groups, saved]
    if (saved.cardLinked) next = next.map(g => g.id === gid ? g : { ...g, cardLinked: false }) // only one card-bills category
    await saveGroups(next)
    if (!id) setExpanded(s => new Set(s).add(gid))
    setGroupSheet(null)
    toast.success(id ? 'Saved' : 'Category added')
  }
  const moveGroup = async (id, dir) => {
    const i = groups.findIndex(g => g.id === id), j = i + dir
    if (i < 0 || j < 0 || j >= groups.length) return
    const next = [...groups]
    ;[next[i], next[j]] = [next[j], next[i]]
    await saveGroups(next)
  }
  // Deleting a category never deletes money plans: its lines move to Uncategorised.
  const confirmDeleteGroup = async () => {
    const id = deleteGroup.id
    if (lines.some(l => l.groupId === id)) await saveLines(lines.map(l => l.groupId === id ? { ...l, groupId: '' } : l))
    await saveGroups(groups.filter(g => g.id !== id))
    setDeleteGroup(null)
    setGroupSheet(null)
    toast.success('Category removed')
  }
  const seed = async () => {
    if (groupsLoading || groups.length) return
    await saveGroups(SEED_GROUPS.map(g => ({ ...g, id: crypto.randomUUID() })))
    toast.success('Example categories added')
  }

  const lineForm = lineSheet?.form
  const setLineForm = (patch) => setLineSheet(s => ({ ...s, form: { ...s.form, ...patch } }))
  const lineGroup = groups.find(g => g.id === lineForm?.groupId)
  const lineIsCard = !!lineGroup?.cardLinked && lineForm?.type === 'expense' && cards.length > 0
  const groupForm = groupSheet?.form
  const setGroupForm = (patch) => setGroupSheet(s => ({ ...s, form: { ...s.form, ...patch } }))
  const groupIndex = groups.findIndex(g => g.id === groupSheet?.id)
  const deleteCount = deleteGroup ? lines.filter(l => l.groupId === deleteGroup.id).length : 0

  return (
    <>
      {/* Summary */}
      <div className="py-4 border-b border-[var(--border)]">
        <p className="text-xs text-[var(--text-3)] leading-relaxed">
          Your plan for every month. On the Budget page, <span className="font-semibold text-[var(--text-2)]">Load from Template</span> copies these lines into the month.
        </p>
        {lines.length > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Stat label="Income" value={formatCurrency(totalIncome, cur)} />
            <Stat label="Planned spend" value={formatCurrency(totalSpend, cur)} />
            <Stat label={left >= 0 ? 'Left to save' : 'Short by'} value={formatCurrency(Math.abs(left), cur)} tone={left >= 0 ? 'good' : 'bad'} />
          </div>
        )}
      </div>

      {/* Seeding replaces the categories doc: only offer it once it has loaded empty. */}
      {!groupsLoading && groups.length === 0 && (
        <div className="py-6 text-center space-y-3">
          <p className="text-xs text-[var(--text-3)] leading-relaxed">Group your monthly money plan into a few categories like Rent, Loans and Credit Cards.</p>
          <Button onClick={seed} className="w-full">Start with example setup</Button>
        </div>
      )}

      {/* Category sections */}
      <div className="divide-y divide-[var(--border)]">
        {sections.map(sec => {
          const open = expanded.has(sec.id)
          const g = sec.group
          return (
            <div key={sec.id}>
              <div className="flex items-center gap-1">
                <button onClick={() => toggle(sec.id)} className="flex-1 min-w-0 flex items-center gap-3 py-3 text-left">
                  {open ? <ChevronDown size={15} className="text-[var(--text-3)] shrink-0" /> : <ChevronRight size={15} className="text-[var(--text-3)] shrink-0" />}
                  <CategoryIcon name={sec.title} type={sec.income ? 'income' : 'expense'} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-[var(--text-1)] truncate">{sec.title}</p>
                    <p className="text-[11px] text-[var(--text-3)] truncate">
                      {[
                        `${sec.lines.length} line${sec.lines.length !== 1 ? 's' : ''}`,
                        g?.cardLinked && 'card bills', g?.fixed && 'fixed', g?.rollover && 'rolls over',
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <span className="text-sm font-semibold text-[var(--text-1)] tabular-nums shrink-0">{formatCurrency(sum(sec.lines), cur)}</span>
                </button>
                {g && (
                  <button onClick={() => openGroup(g)} aria-label={`${g.name} options`}
                    className="w-8 h-8 flex items-center justify-center rounded-[var(--radius-md)] text-[var(--text-3)] hover:text-[var(--accent-text)] hover:bg-[var(--surface-2)] transition-all shrink-0">
                    <MoreHorizontal size={16} />
                  </button>
                )}
              </div>

              {open && (
                <div className="pb-2 pl-7">
                  {sec.lines.map(l => (
                    <button key={l.id} onClick={() => openLine(l)}
                      className="w-full flex items-center gap-2 py-2.5 px-3 -mx-1 rounded-[var(--radius-md)] text-left hover:bg-[var(--surface-2)] transition-colors">
                      <span className="flex-1 min-w-0 text-sm text-[var(--text-1)] truncate">{l.category}</span>
                      {sec.group?.cardLinked && cardForItem(l, cards) && <CreditCard size={12} className="text-[var(--accent-text)] shrink-0" />}
                      {l.accountId && <Landmark size={12} className="text-[var(--accent-text)] shrink-0" />}
                      <span className="text-sm text-[var(--text-2)] tabular-nums shrink-0">{formatCurrency(l.planned, cur)}</span>
                    </button>
                  ))}
                  <button
                    onClick={() => openLine(null, sec.income ? { type: 'income' } : { groupId: g?.id || '' })}
                    className="flex items-center gap-1.5 py-2.5 px-2 -mx-1 text-xs font-semibold text-[var(--accent-text)] hover:text-[var(--accent)] transition-colors">
                    <Plus size={13} /> {sec.income ? 'Add income' : 'Add line'}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <button onClick={() => openGroup(null)}
        className="w-full flex items-center justify-center gap-1.5 py-3 border-t border-[var(--border)] text-sm font-semibold text-[var(--accent-text)] hover:bg-[var(--surface-2)] transition-colors">
        <Plus size={14} /> New category
      </button>

      {/* Line sheet */}
      <Modal open={!!lineSheet} onClose={() => setLineSheet(null)} title={lineSheet?.id ? 'Edit line' : lineForm?.type === 'income' ? 'Add income' : 'Add line'}>
        {lineForm && (
          <div className="space-y-4">
            <Input label="Name" value={lineForm.category} onChange={e => setLineForm({ category: e.target.value })}
              placeholder={lineForm.type === 'income' ? 'e.g. Salary' : 'e.g. Rent, Wifi, FAB card bill'} autoFocus={!lineSheet.id} />
            <Input label={`Monthly amount (${cur})`} type="number" inputMode="decimal" value={lineForm.planned}
              onChange={e => setLineForm({ planned: e.target.value })} placeholder="0" />
            {lineForm.type !== 'income' && groups.length > 0 && (
              <Select label="Category" value={lineForm.groupId} onChange={e => setLineForm({ groupId: e.target.value })}>
                <option value="">Uncategorised</option>
                {groups.map(gr => <option key={gr.id} value={gr.id}>{gr.name}</option>)}
              </Select>
            )}
            {lineIsCard && (
              <Select label="Paid amount comes from" value={lineForm.cardId} onChange={e => setLineForm({ cardId: e.target.value })}
                hint={lineForm.cardId ? "Each month's actual = this card's bill payments." : 'You type the paid amount each month.'}>
                <option value="">Typed by hand</option>
                {cards.map(c => <option key={c.id} value={c.id}>{c.cardName} payments</option>)}
              </Select>
            )}
            {accounts.length > 0 && !(lineIsCard && lineForm.cardId) && (
              <AccountPicker
                label={lineForm.type === 'income' ? 'Receive into account (optional)' : 'Pay from account (optional)'}
                hint="When linked, the month's actual moves this account's balance. Leave as None for things tracked elsewhere (EMIs, rent cheques)."
                accounts={accounts} value={lineForm.accountId} onChange={v => setLineForm({ accountId: v })} noneLabel="None"
              />
            )}
            <div className="flex gap-3 pt-1">
              {lineSheet.id && (
                <Button variant="secondary" onClick={removeLine} aria-label="Delete line" className="px-3 text-[var(--danger)]"><Trash2 size={15} /></Button>
              )}
              <Button variant="secondary" onClick={() => setLineSheet(null)} className="flex-1">Cancel</Button>
              <Button onClick={submitLine} className="flex-1">Save</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Category sheet */}
      <Modal open={!!groupSheet} onClose={() => setGroupSheet(null)} title={groupSheet?.id ? 'Category' : 'New category'}>
        {groupForm && (
          <div className="space-y-4">
            <Input label="Name" value={groupForm.name} onChange={e => setGroupForm({ name: e.target.value })} placeholder="e.g. Rent, Loans" autoFocus={!groupSheet.id} />
            <div className="rounded-[var(--radius-lg)] border border-[var(--border)] divide-y divide-[var(--border)]">
              <Toggle label="Fixed bills" hint="Same amount every month (rent, loans, wifi)." checked={groupForm.fixed} onChange={v => setGroupForm({ fixed: v })} />
              <Toggle label="Rolls over" hint="Shows last month's unspent amount (e.g. emergency fund)." checked={groupForm.rollover} onChange={v => setGroupForm({ rollover: v })} />
              <Toggle label="Credit card bills" hint="Lines here can take their paid amount from a card's bill payments. Only one category." checked={groupForm.cardLinked} onChange={v => setGroupForm({ cardLinked: v })} />
            </div>
            {groupSheet.id && (
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => moveGroup(groupSheet.id, -1)} disabled={groupIndex <= 0} className="flex-1"><ArrowUp size={14} /> Move up</Button>
                <Button variant="secondary" onClick={() => moveGroup(groupSheet.id, 1)} disabled={groupIndex >= groups.length - 1} className="flex-1"><ArrowDown size={14} /> Move down</Button>
              </div>
            )}
            <div className="flex gap-3 pt-1">
              {groupSheet.id && (
                <Button variant="secondary" onClick={() => setDeleteGroup(groups[groupIndex])} aria-label="Delete category" className="px-3 text-[var(--danger)]"><Trash2 size={15} /></Button>
              )}
              <Button variant="secondary" onClick={() => setGroupSheet(null)} className="flex-1">Cancel</Button>
              <Button onClick={submitGroup} className="flex-1">Save</Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={!!deleteGroup}
        onClose={() => setDeleteGroup(null)}
        onConfirm={confirmDeleteGroup}
        title={`Delete "${deleteGroup?.name}"?`}
        description={deleteCount
          ? `Its ${deleteCount} line${deleteCount !== 1 ? 's' : ''} will move to Uncategorised. Months already set up keep their lines.`
          : 'Months already set up keep their lines.'}
      />
    </>
  )
}

function Stat({ label, value, tone }) {
  return (
    <div className="rounded-[var(--radius-md)] bg-[var(--surface-2)] px-2.5 py-2 min-w-0">
      <p className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-3)] truncate">{label}</p>
      <p className={cn('text-xs font-bold mt-0.5 tabular-nums truncate',
        tone === 'good' ? 'text-[var(--success)]' : tone === 'bad' ? 'text-[var(--danger)]' : 'text-[var(--text-1)]')}>{value}</p>
    </div>
  )
}

function Toggle({ label, hint, checked, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
      className="w-full flex items-center gap-3 px-3.5 py-3 text-left">
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-[var(--text-1)]">{label}</span>
        <span className="block text-[11px] text-[var(--text-3)] mt-0.5 leading-snug">{hint}</span>
      </span>
      <span className={cn('relative w-10 h-6 rounded-full transition-colors shrink-0', checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-3)]')}>
        <span className={cn('absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform', checked && 'translate-x-4')} />
      </span>
    </button>
  )
}

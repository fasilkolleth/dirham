import { useState, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors, useDraggable, useDroppable,
} from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import {
  format, addMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, isToday,
} from 'date-fns'
import {
  Plus, Check, Bell, ChevronDown, ChevronLeft, ChevronRight, Trash2, GripVertical,
} from 'lucide-react'
import { Layout } from '@/components/layout/Layout'
import { Header } from '@/components/layout/Header'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Modal, ConfirmModal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { FAB } from '@/components/shared/FAB'
import { usePlans } from '@/hooks/usePlans'
import { useCalendarSync } from '@/hooks/useCalendarSync'
import { updatePlan } from '@/services/firestore'
import { getWeekendDates, getWeekdayDates, toDateInput, fromDateInput } from '@/utils/dateHelpers'
import { cn } from '@/utils/cn'
import toast from 'react-hot-toast'

const BLANK = { title: '', date: '', time: '', emoji: '' }

function formatTime12(t) {
  const [h, m] = t.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return `${h12}:${String(m).padStart(2, '0')} ${period}`
}

export default function PlannerPage() {
  const [showForm, setShowForm] = useState(false)
  const [editId, setEditId] = useState(null)
  const [form, setForm] = useState(BLANK)
  const [deleteId, setDeleteId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [activePlan, setActivePlan] = useState(null)

  const location = useLocation()
  // Deep-link from Dashboard's "This week" strip — arrives fresh (new route mount) with a date to select.
  const linkedDate = location.state?.date
  const [monthCursor, setMonthCursor] = useState(() => (linkedDate ? fromDateInput(linkedDate) : new Date()) || new Date())
  const [selectedDateStr, setSelectedDateStr] = useState(() => linkedDate || null)

  const { plans, addMutation, updateMutation, deleteMutation } = usePlans()
  const calSync = useCalendarSync()
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  const plansByDate = useMemo(() => {
    const map = new Map()
    plans.forEach(p => {
      if (!map.has(p.date)) map.set(p.date, [])
      map.get(p.date).push(p)
    })
    for (const arr of map.values()) arr.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'))
    return map
  }, [plans])

  const today = new Date()
  const { sat, sun } = getWeekendDates(today)
  const satStr = toDateInput(sat)
  const sunStr = toDateInput(sun)
  const weekdays = getWeekdayDates(today)

  const satPlans = plansByDate.get(satStr) || []
  const sunPlans = plansByDate.get(sunStr) || []

  const openAdd = (dateStr) => { setForm({ ...BLANK, date: dateStr }); setEditId(null); setShowForm(true) }
  const openEdit = (plan) => {
    setForm({ title: plan.title, date: plan.date, time: plan.time || '', emoji: plan.emoji || '' })
    setEditId(plan.id)
    setShowForm(true)
  }
  const handleToggle = (plan) => updateMutation.mutate({ id: plan.id, data: { done: !plan.done } })

  // Keeps the Google Calendar event (and its reminder date/time) in sync with a plan.
  const resyncCalendar = async (planData) => {
    const eventId = await calSync.sync({
      type: 'plan',
      title: planData.title,
      dueDate: planData.date,
      reminderTime: planData.time || undefined,
      existingEventId: planData.calendarEventId ?? null,
    })
    if (eventId !== undefined) await updatePlan(planData.id, { calendarEventId: eventId ?? null })
  }

  const handleSave = async () => {
    if (!form.title.trim()) return toast.error("What's the plan?")
    if (!form.date) return toast.error('Pick a date')
    setSaving(true)
    try {
      const prev = editId ? plans.find(p => p.id === editId) : null
      const data = { title: form.title.trim(), date: form.date, time: form.time || '', emoji: form.emoji || '📌' }
      let docId = editId
      if (editId) {
        await updateMutation.mutateAsync({ id: editId, data })
      } else {
        const docRef = await addMutation.mutateAsync({ ...data, done: false })
        docId = docRef.id
      }
      await resyncCalendar({ id: docId, title: data.title, date: data.date, time: data.time, calendarEventId: prev?.calendarEventId })
      setShowForm(false)
      toast.success(editId ? 'Updated' : 'Plan added')
    } catch (err) { console.error(err); toast.error('Failed') }
    finally { setSaving(false) }
  }

  const handleDelete = async () => {
    try {
      const plan = plans.find(p => p.id === deleteId)
      await calSync.remove(plan?.calendarEventId)
      await deleteMutation.mutateAsync(deleteId)
      setDeleteId(null)
      toast.success('Removed')
    } catch (err) { console.error(err); toast.error('Failed') }
  }

  const handleDragStart = (event) => setActivePlan(plans.find(p => p.id === event.active.id) || null)

  const handleDragEnd = async (event) => {
    const { active, over } = event
    setActivePlan(null)
    if (!over) return
    const plan = plans.find(p => p.id === active.id)
    const newDate = String(over.id)
    if (!plan || newDate === plan.date) return
    try {
      await updateMutation.mutateAsync({ id: plan.id, data: { date: newDate } })
      await resyncCalendar({ ...plan, date: newDate })
    } catch (err) { console.error(err); toast.error('Failed to move plan') }
  }

  return (
    <Layout>
      <Header className="md:hidden" title="Planner" hideCurrency />

      <div className="hidden md:block px-8 pt-8 pb-2">
        <h1 style={{ margin: 0, fontSize: 27, fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--text-1)', lineHeight: 1.2 }}>
          Planner
        </h1>
        <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-2)' }}>
          This week's plans, synced to Google Calendar.
        </p>
      </div>

      <div className="px-4 md:px-8 pt-4 md:pt-4 pb-28 md:pb-6 animate-fade-in">

        <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          <div className="md:grid md:grid-cols-[1fr_300px] md:gap-6 md:items-start">
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <DayColumn label="Saturday" dateStr={satStr} dateLabel={format(sat, 'MMMM d')} isToday={isToday(sat)}
                  dayPlans={satPlans} onAdd={openAdd} onEdit={openEdit} onToggle={handleToggle} />
                <DayColumn label="Sunday" dateStr={sunStr} dateLabel={format(sun, 'MMMM d')} isToday={isToday(sun)}
                  dayPlans={sunPlans} onAdd={openAdd} onEdit={openEdit} onToggle={handleToggle} />
              </div>

              <WeekdayStrip weekdays={weekdays} plansByDate={plansByDate} onAdd={openAdd} onToggle={handleToggle} onEdit={openEdit} />
            </div>

            <MonthPeek
              monthCursor={monthCursor}
              onPrevMonth={() => setMonthCursor(m => addMonths(m, -1))}
              onNextMonth={() => setMonthCursor(m => addMonths(m, 1))}
              plansByDate={plansByDate}
              selectedDateStr={selectedDateStr}
              onSelectDate={setSelectedDateStr}
              weekendStrs={[satStr, sunStr]}
              onAdd={openAdd}
              onToggle={handleToggle}
              onEdit={openEdit}
              className="mt-4 md:mt-0"
            />
          </div>

          <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }}>
            {activePlan ? <div className="w-56"><PlanRow plan={activePlan} /></div> : null}
          </DragOverlay>
        </DndContext>
      </div>

      <FAB onClick={() => openAdd(toDateInput(today))} label="Add plan"
        style={{ background: 'var(--brand-gradient)', boxShadow: 'var(--brand-glow)' }} />

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editId ? 'Edit Plan' : 'New Plan'}>
        <div className="space-y-4">
          <Input label="What's the plan?" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
            placeholder="e.g. Gym, Movie night, Call mom" autoFocus />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Date" type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
            <Input label="Time (optional)" type="time" value={form.time} onChange={e => setForm(f => ({ ...f, time: e.target.value }))} />
          </div>
          <Input label="Emoji (optional)" value={form.emoji} onChange={e => setForm(f => ({ ...f, emoji: e.target.value.slice(0, 2) }))}
            placeholder="📌" className="w-20" />
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setShowForm(false)} className="flex-1">Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save'}</Button>
          </div>
          {editId && (
            <button
              onClick={() => { setShowForm(false); setDeleteId(editId) }}
              className="w-full flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--danger)] pt-1"
            >
              <Trash2 size={12} /> Delete plan
            </button>
          )}
        </div>
      </Modal>

      <ConfirmModal
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Plan?"
        description="This will also remove its Google Calendar reminder."
        loading={deleteMutation.isPending}
      />
    </Layout>
  )
}

// ─── Plan row — plain, standard row: checkbox, emoji, title, time ───────────

function PlanRow({ plan, onEdit, onToggle }) {
  return (
    <div
      onClick={onEdit}
      className={cn('flex items-center gap-2.5 py-2.5 px-1 border-t border-[var(--rowline)] first:border-t-0', onEdit && 'cursor-pointer hover:bg-[var(--surface-2)] transition-colors rounded-[var(--radius-sm)]')}
    >
      {onToggle && (
        <button onClick={e => { e.stopPropagation(); onToggle() }}
          className="shrink-0 w-5 h-5 rounded-full border-[1.5px] flex items-center justify-center transition-colors"
          style={{ borderColor: plan.done ? 'var(--success)' : 'var(--border-strong)', background: plan.done ? 'var(--success)' : 'transparent' }}>
          {plan.done && <Check size={11} className="text-white" strokeWidth={3} />}
        </button>
      )}
      <span className="text-base leading-none shrink-0">{plan.emoji || '📌'}</span>
      <span className={cn('text-sm font-medium truncate flex-1', plan.done ? 'line-through text-[var(--text-3)]' : 'text-[var(--text-1)]')}>
        {plan.title}
      </span>
      {plan.time && <span className="text-[11px] font-medium text-[var(--text-3)] shrink-0 tabular-nums">{formatTime12(plan.time)}</span>}
      {plan.calendarEventId && <Bell size={12} className="text-[var(--accent)] shrink-0" />}
    </div>
  )
}

function DraggablePlanRow({ plan, onEdit, onToggle }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: plan.id })
  const style = {
    transform: CSS.Translate.toString(transform),
    background: isDragging ? 'var(--surface)' : 'transparent',
    borderRadius: isDragging ? 'var(--radius-md)' : 0,
    boxShadow: isDragging ? 'var(--shadow-lg)' : 'none',
    opacity: isDragging ? 0.97 : 1,
  }
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={onEdit}
      className="flex items-center gap-2 py-2.5 px-1 border-t border-[var(--rowline)] first:border-t-0 cursor-grab active:cursor-grabbing touch-none select-none hover:bg-[var(--surface-2)] transition-colors rounded-[var(--radius-sm)]">
      <GripVertical size={13} className="shrink-0 text-[var(--text-3)]" />
      <button onClick={e => { e.stopPropagation(); onToggle() }} onPointerDown={e => e.stopPropagation()}
        className="shrink-0 w-5 h-5 rounded-full border-[1.5px] flex items-center justify-center transition-colors"
        style={{ borderColor: plan.done ? 'var(--success)' : 'var(--border-strong)', background: plan.done ? 'var(--success)' : 'transparent' }}>
        {plan.done && <Check size={11} className="text-white" strokeWidth={3} />}
      </button>
      <span className="text-base leading-none shrink-0">{plan.emoji || '📌'}</span>
      <span className={cn('text-sm font-medium truncate flex-1', plan.done ? 'line-through text-[var(--text-3)]' : 'text-[var(--text-1)]')}>
        {plan.title}
      </span>
      {plan.time && <span className="text-[11px] font-medium text-[var(--text-3)] shrink-0 tabular-nums">{formatTime12(plan.time)}</span>}
      {plan.calendarEventId && <Bell size={12} className="text-[var(--accent)] shrink-0" />}
    </div>
  )
}

// ─── Day Column (Saturday / Sunday) ──────────────────────────────────────────

function DayColumn({ label, dateStr, dateLabel, isToday: today, dayPlans, onAdd, onEdit, onToggle }) {
  const total = dayPlans.length
  const done = dayPlans.filter(p => p.done).length
  const { setNodeRef, isOver } = useDroppable({ id: dateStr })

  return (
    <Card>
      <CardContent className="pt-4 pb-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16, color: 'var(--text-1)', letterSpacing: '-0.01em' }}>
              {label}
            </h2>
            {today && (
              <span className="text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full shrink-0"
                style={{ background: 'var(--accent-light)', color: 'var(--accent-text)' }}>
                Today
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-medium text-[var(--text-3)]">{dateLabel}</span>
            {total > 0 && (
              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: 'var(--surface-2)', color: 'var(--text-2)' }}>
                {done}/{total}
              </span>
            )}
          </div>
        </div>

        <div
          ref={setNodeRef}
          className="rounded-[var(--radius-md)] p-1.5 -m-1.5 transition-all"
          style={{
            background: isOver ? 'var(--accent-light)' : 'transparent',
            outline: isOver ? '1.5px dashed var(--accent)' : '1.5px dashed transparent',
            outlineOffset: '-1px',
          }}
        >
          {dayPlans.map(plan => (
            <DraggablePlanRow key={plan.id} plan={plan} onEdit={() => onEdit(plan)} onToggle={() => onToggle(plan)} />
          ))}
          <button onClick={() => onAdd(dateStr)}
            className="w-full text-left px-1 py-2.5 text-[11px] font-medium text-[var(--text-3)] hover:text-[var(--accent)] transition-colors">
            + add a plan
          </button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Weekday Strip (collapsed by default) ────────────────────────────────────

function WeekdayStrip({ weekdays, plansByDate, onAdd, onToggle, onEdit }) {
  const [expanded, setExpanded] = useState(false)
  const totalCount = weekdays.reduce((s, d) => s + (plansByDate.get(toDateInput(d))?.length || 0), 0)

  return (
    <Card>
      <CardContent className="pt-4 pb-4">
        <button onClick={() => setExpanded(v => !v)} className="w-full flex items-center justify-between">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold text-[var(--text-1)]">Weekdays</p>
            {totalCount > 0 && <span className="text-[11px] text-[var(--text-3)]">{totalCount} planned</span>}
          </div>
          <ChevronDown size={15} className={cn('text-[var(--text-3)] transition-transform', expanded && 'rotate-180')} />
        </button>
        {expanded && (
          <div className="mt-3 space-y-3">
            {weekdays.map(d => {
              const dateStr = toDateInput(d)
              const dayPlans = plansByDate.get(dateStr) || []
              return (
                <div key={dateStr}>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-xs font-semibold text-[var(--text-2)]">{format(d, 'EEEE, d MMM')}</p>
                    <button onClick={() => onAdd(dateStr)} className="text-[var(--accent)]"><Plus size={13} /></button>
                  </div>
                  <div>
                    {dayPlans.map(plan => (
                      <PlanRow key={plan.id} plan={plan} onEdit={() => onEdit(plan)} onToggle={() => onToggle(plan)} />
                    ))}
                    {dayPlans.length === 0 && <p className="text-[11px] text-[var(--text-3)] py-1">Nothing planned</p>}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Month Peek (compact calendar; sidebar on desktop, accordion on mobile) ──

function MonthPeek({ monthCursor, onPrevMonth, onNextMonth, plansByDate, selectedDateStr, onSelectDate, weekendStrs, onAdd, onToggle, onEdit, className }) {
  const [expanded, setExpanded] = useState(false)

  const gridStart = startOfWeek(startOfMonth(monthCursor), { weekStartsOn: 1 })
  const gridEnd = endOfWeek(endOfMonth(monthCursor), { weekStartsOn: 1 })
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd })
  const selectedPlans = selectedDateStr ? (plansByDate.get(selectedDateStr) || []) : []

  return (
    <Card className={className}>
      <CardContent className="pt-4 pb-4 relative">
        <button onClick={() => setExpanded(v => !v)} className="md:hidden w-full flex items-center justify-between mb-1">
          <span className="text-sm font-semibold text-[var(--text-1)]">{format(monthCursor, 'MMMM yyyy')}</span>
          <ChevronDown size={15} className={cn('text-[var(--text-3)] transition-transform', expanded && 'rotate-180')} />
        </button>

        <div className={cn(expanded ? 'block' : 'hidden', 'md:block')}>
          <div className="flex items-center justify-between mb-3 mt-1 md:mt-0">
            <button onClick={onPrevMonth} className="p-1 text-[var(--text-3)] hover:text-[var(--text-1)]"><ChevronLeft size={15} /></button>
            <span className="hidden md:inline text-sm font-semibold text-[var(--text-1)]">{format(monthCursor, 'MMMM yyyy')}</span>
            <button onClick={onNextMonth} className="p-1 text-[var(--text-3)] hover:text-[var(--text-1)]"><ChevronRight size={15} /></button>
          </div>

          <div className="grid grid-cols-7 gap-1 mb-1">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
              <div key={i} className="text-center text-[10px] font-semibold text-[var(--text-3)]">{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {days.map(d => {
              const dateStr = toDateInput(d)
              const dayPlans = plansByDate.get(dateStr) || []
              const inMonth = isSameMonth(d, monthCursor)
              const isWeekendDay = weekendStrs.includes(dateStr)
              const selected = dateStr === selectedDateStr
              return (
                <button key={dateStr} onClick={() => onSelectDate(dateStr === selectedDateStr ? null : dateStr)}
                  className="aspect-square flex flex-col items-center justify-center rounded-[var(--radius-md)] transition-colors"
                  style={{
                    background: selected ? 'var(--accent)' : isToday(d) ? 'var(--accent-light)' : isWeekendDay && inMonth ? 'var(--surface-2)' : 'transparent',
                    color: selected ? '#fff' : !inMonth ? 'var(--text-3)' : 'var(--text-1)',
                    opacity: inMonth ? 1 : 0.4,
                  }}>
                  <span className="text-[12px] font-medium">{format(d, 'd')}</span>
                  {dayPlans.length > 0 && (
                    <span className="w-1 h-1 rounded-full mt-0.5"
                      style={{ background: selected ? '#fff' : dayPlans.every(p => p.done) ? 'var(--success)' : 'var(--accent)' }} />
                  )}
                </button>
              )
            })}
          </div>

          {selectedDateStr && (
            <div className="mt-4 pt-4 border-t border-[var(--border)]">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-[var(--text-2)]">{format(fromDateInput(selectedDateStr), 'EEEE, d MMM')}</p>
                <button onClick={() => onAdd(selectedDateStr)} className="text-[var(--accent)]"><Plus size={13} /></button>
              </div>
              <div>
                {selectedPlans.map(plan => (
                  <PlanRow key={plan.id} plan={plan} onEdit={() => onEdit(plan)} onToggle={() => onToggle(plan)} />
                ))}
                {selectedPlans.length === 0 && <p className="text-[11px] text-[var(--text-3)] py-1">Nothing planned</p>}
              </div>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

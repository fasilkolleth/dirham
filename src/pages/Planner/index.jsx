import { useState, useMemo } from 'react'
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors, useDraggable, useDroppable,
} from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import {
  format, addMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, isToday,
} from 'date-fns'
import {
  Plus, Check, Bell, ChevronDown, ChevronLeft, ChevronRight, Trash2, Sunrise, Sun, Moon, Clock,
} from 'lucide-react'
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

const BLANK = { title: '', date: '', time: '', emoji: '', timeOfDay: '' }

const LANES = [
  { key: 'morning',   label: 'Morning',   icon: Sunrise, color: 'var(--warning)' },
  { key: 'afternoon', label: 'Afternoon', icon: Sun,      color: 'var(--accent)' },
  { key: 'evening',   label: 'Evening',   icon: Moon,     color: 'var(--info)' },
  { key: 'anytime',   label: 'Anytime',   icon: Clock,    color: 'var(--text-3)' },
]

function deriveTimeOfDay(time) {
  if (!time) return 'anytime'
  const h = Number(time.split(':')[0])
  if (h < 12) return 'morning'
  if (h < 17) return 'afternoon'
  return 'evening'
}

function groupByLane(dayPlans) {
  const groups = { morning: [], afternoon: [], evening: [], anytime: [] }
  dayPlans.forEach(p => {
    groups[groups[p.timeOfDay] ? p.timeOfDay : 'anytime'].push(p)
  })
  return groups
}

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
  const [monthCursor, setMonthCursor] = useState(new Date())
  const [selectedDateStr, setSelectedDateStr] = useState(null)
  const [activePlan, setActivePlan] = useState(null)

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
  const isWeekendNow = today.getDay() === 0 || today.getDay() === 6

  const satPlans = plansByDate.get(satStr) || []
  const sunPlans = plansByDate.get(sunStr) || []
  const weekendTotal = satPlans.length + sunPlans.length
  const weekendDone = satPlans.filter(p => p.done).length + sunPlans.filter(p => p.done).length

  const openAdd = (dateStr, lane = '') => { setForm({ ...BLANK, date: dateStr, timeOfDay: lane }); setEditId(null); setShowForm(true) }
  const openEdit = (plan) => {
    setForm({ title: plan.title, date: plan.date, time: plan.time || '', emoji: plan.emoji || '', timeOfDay: plan.timeOfDay || '' })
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
      const data = {
        title: form.title.trim(), date: form.date, time: form.time || '', emoji: form.emoji || '📌',
        timeOfDay: prev?.timeOfDay || form.timeOfDay || deriveTimeOfDay(form.time),
      }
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
    const [newDate, newLane] = String(over.id).split(':')
    if (!plan || (newDate === plan.date && newLane === plan.timeOfDay)) return
    try {
      await updateMutation.mutateAsync({ id: plan.id, data: { date: newDate, timeOfDay: newLane } })
      if (newDate !== plan.date) await resyncCalendar({ ...plan, date: newDate })
    } catch (err) { console.error(err); toast.error('Failed to move plan') }
  }

  return (
    <>
      <div className="px-4 md:px-8 pt-4 md:pt-6 pb-28 md:pb-6 animate-fade-in">

        {/* Weekend banner */}
        <div className="overflow-hidden" style={{ borderRadius: 'var(--radius-lg)', background: 'var(--brand-gradient)', boxShadow: 'var(--brand-glow)' }}>
          <div className="px-5 py-5">
            <p className="text-xs font-semibold mb-2 uppercase tracking-widest" style={{ color: 'rgba(255,255,255,0.65)' }}>
              {isWeekendNow ? 'This Weekend' : 'Coming Up'}
            </p>
            <div className="flex items-end justify-between gap-4">
              <p className="font-extrabold text-white" style={{ fontSize: 22, letterSpacing: '-0.02em' }}>
                {format(sat, 'EEE d')} – {format(sun, 'EEE d MMM')}
              </p>
              {weekendTotal > 0 && (
                <div className="text-right shrink-0">
                  <p className="text-white text-sm font-bold">{weekendDone} / {weekendTotal}</p>
                  <p className="text-[10px]" style={{ color: 'rgba(255,255,255,0.65)' }}>planned</p>
                </div>
              )}
            </div>
            {weekendTotal > 0 && (
              <div className="h-1.5 rounded-full overflow-hidden mt-3" style={{ background: 'rgba(255,255,255,0.25)' }}>
                <div className="h-full rounded-full transition-all duration-500" style={{ width: `${(weekendDone / weekendTotal) * 100}%`, background: '#fff' }} />
              </div>
            )}
          </div>
        </div>

        <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          <div className="md:grid md:grid-cols-[1fr_300px] md:gap-6 md:items-start mt-5">
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <DayColumn label="Saturday" dateStr={satStr} dateLabel={format(sat, 'd MMM')} isToday={isToday(sat)}
                  plansByLane={groupByLane(satPlans)} onAdd={openAdd} onEdit={openEdit} onToggle={handleToggle} />
                <DayColumn label="Sunday" dateStr={sunStr} dateLabel={format(sun, 'd MMM')} isToday={isToday(sun)}
                  plansByLane={groupByLane(sunPlans)} onAdd={openAdd} onEdit={openEdit} onToggle={handleToggle} />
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
              className="mt-5 md:mt-0"
            />
          </div>

          <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }}>
            {activePlan ? (
              <div className="w-56 shadow-[var(--shadow-lg)] rounded-[var(--radius-md)] rotate-2">
                <StaticCard plan={activePlan} laneColor={LANES.find(l => l.key === (activePlan.timeOfDay || 'anytime'))?.color} />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>

      <FAB onClick={() => openAdd(toDateInput(today))} label="Add plan" />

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
    </>
  )
}

// ─── Progress Ring ────────────────────────────────────────────────────────────

function ProgressRing({ pct, size = 32 }) {
  const strokeWidth = 3
  const r = (size - strokeWidth) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={strokeWidth} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--accent)" strokeWidth={strokeWidth}
          strokeDasharray={c} strokeDashoffset={c - (pct / 100) * c} strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 500ms ease' }} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-bold" style={{ fontSize: 9, color: 'var(--text-1)' }}>
        {pct}%
      </span>
    </div>
  )
}

// ─── Board Card (draggable) ───────────────────────────────────────────────────

function StaticCard({ plan, laneColor, onEdit, onToggle }) {
  return (
    <div onClick={onEdit}
      className={cn(
        'relative flex items-center gap-2 py-2 pl-3 pr-2 rounded-[var(--radius-md)] bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-xs)]',
        onEdit && 'cursor-pointer'
      )}>
      <div className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full" style={{ background: laneColor }} />
      {onToggle && (
        <button onClick={e => { e.stopPropagation(); onToggle() }}
          className="shrink-0 w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors"
          style={{ borderColor: plan.done ? 'var(--success)' : 'var(--border-strong)', background: plan.done ? 'var(--success)' : 'transparent' }}>
          {plan.done && <Check size={9} className="text-white" strokeWidth={3} />}
        </button>
      )}
      <span className="text-base leading-none shrink-0">{plan.emoji || '📌'}</span>
      <span className={cn('text-sm font-medium truncate flex-1', plan.done ? 'line-through text-[var(--text-3)]' : 'text-[var(--text-1)]')}>
        {plan.title}
      </span>
      {plan.time && <span className="text-[10px] font-medium text-[var(--text-3)] shrink-0 tabular-nums">{formatTime12(plan.time)}</span>}
      {plan.calendarEventId && <Bell size={11} className="text-[var(--accent)] shrink-0" />}
    </div>
  )
}

function BoardCard({ plan, laneColor, onEdit, onToggle }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: plan.id })
  const style = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.35 : 1,
  }
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={onEdit}
      className="relative flex items-center gap-2 py-2 pl-3 pr-2 rounded-[var(--radius-md)] bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-xs)] cursor-grab active:cursor-grabbing touch-none select-none">
      <div className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full" style={{ background: laneColor }} />
      <button onClick={e => { e.stopPropagation(); onToggle() }} onPointerDown={e => e.stopPropagation()}
        className="shrink-0 w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors"
        style={{ borderColor: plan.done ? 'var(--success)' : 'var(--border-strong)', background: plan.done ? 'var(--success)' : 'transparent' }}>
        {plan.done && <Check size={9} className="text-white" strokeWidth={3} />}
      </button>
      <span className="text-base leading-none shrink-0">{plan.emoji || '📌'}</span>
      <span className={cn('text-sm font-medium truncate flex-1', plan.done ? 'line-through text-[var(--text-3)]' : 'text-[var(--text-1)]')}>
        {plan.title}
      </span>
      {plan.time && <span className="text-[10px] font-medium text-[var(--text-3)] shrink-0 tabular-nums">{formatTime12(plan.time)}</span>}
      {plan.calendarEventId && <Bell size={11} className="text-[var(--accent)] shrink-0" />}
    </div>
  )
}

// ─── Lane (droppable) ─────────────────────────────────────────────────────────

function Lane({ id, label, Icon, color, plans, onAdd, onEdit, onToggle }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div ref={setNodeRef} className={cn('rounded-[var(--radius-md)] p-1 transition-colors', isOver && 'bg-[var(--accent-light)]')}>
      <div className="flex items-center gap-1.5 px-1 mb-1.5">
        <Icon size={11} style={{ color }} />
        <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-3)]">{label}</span>
      </div>
      <div className="space-y-1.5 min-h-[10px]">
        {plans.map(plan => (
          <BoardCard key={plan.id} plan={plan} laneColor={color} onEdit={() => onEdit(plan)} onToggle={() => onToggle(plan)} />
        ))}
      </div>
      {plans.length === 0 && (
        <button onClick={onAdd} className="w-full text-left px-1 py-1 text-[10px] text-[var(--text-3)] hover:text-[var(--accent-text)] transition-colors">
          + add
        </button>
      )}
    </div>
  )
}

// ─── Day Column (weekend board) ────────────────────────────────────────────────

function DayColumn({ label, dateStr, dateLabel, isToday: today, plansByLane, onAdd, onEdit, onToggle }) {
  const total = LANES.reduce((s, l) => s + plansByLane[l.key].length, 0)
  const done = LANES.reduce((s, l) => s + plansByLane[l.key].filter(p => p.done).length, 0)
  const pct = total > 0 ? Math.round((done / total) * 100) : 0

  return (
    <Card className={today ? 'ring-2 ring-[var(--accent)] ring-opacity-40' : ''}>
      <CardContent className="pt-4 pb-4 px-3">
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="text-sm font-bold text-[var(--text-1)]">{label}</p>
            <p className="text-[11px] text-[var(--text-3)]">{dateLabel}</p>
          </div>
          {total > 0 && <ProgressRing pct={pct} />}
        </div>
        <div className="space-y-3">
          {LANES.map(lane => (
            <Lane key={lane.key} id={`${dateStr}:${lane.key}`} label={lane.label} Icon={lane.icon} color={lane.color}
              plans={plansByLane[lane.key]} onAdd={() => onAdd(dateStr, lane.key)} onEdit={onEdit} onToggle={onToggle} />
          ))}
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
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-xs font-semibold text-[var(--text-2)]">{format(d, 'EEEE, d MMM')}</p>
                    <button onClick={() => onAdd(dateStr)} className="text-[var(--accent-text)]"><Plus size={13} /></button>
                  </div>
                  <div className="space-y-1.5">
                    {dayPlans.map(plan => (
                      <StaticCard key={plan.id} plan={plan} laneColor={LANES.find(l => l.key === (plan.timeOfDay || 'anytime'))?.color}
                        onEdit={() => onEdit(plan)} onToggle={() => onToggle(plan)} />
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
      <CardContent className="pt-4 pb-4">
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
                <button onClick={() => onAdd(selectedDateStr)} className="text-[var(--accent-text)]"><Plus size={13} /></button>
              </div>
              <div className="space-y-1.5">
                {selectedPlans.map(plan => (
                  <StaticCard key={plan.id} plan={plan} laneColor={LANES.find(l => l.key === (plan.timeOfDay || 'anytime'))?.color}
                    onEdit={() => onEdit(plan)} onToggle={() => onToggle(plan)} />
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

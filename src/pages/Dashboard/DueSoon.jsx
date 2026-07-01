import { Clock, ChevronRight, BellOff, CalendarClock, Receipt, FileText, Users, AlertTriangle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Card } from '@/components/ui/Card'
import { useAlerts } from '@/hooks/useAlerts'
import { daysUntil, formatDate } from '@/utils/dateHelpers'
import { cn } from '@/utils/cn'

const TYPE_ICON = { emi: CalendarClock, emi_due: CalendarClock, cheque: Receipt, contract: FileText, lending: Users }
const TYPE_ROUTE = { emi: '/trackers', emi_due: '/trackers', lending: '/trackers', cheque: '/properties', contract: '/properties' }
const TYPE_TAB   = { emi: 'emi', emi_due: 'emi', lending: 'lending' }

const POSITIVE_CHIP = 'bg-[var(--success-bg)] text-[var(--success)]'
const SEVERITY_CHIP = {
  high:   'bg-[var(--danger-bg)] text-[var(--danger)]',
  medium: 'bg-[var(--warning-bg)] text-[var(--warning)]',
  low:    'bg-[var(--info-bg)] text-[var(--info)]',
}

const MAX_SHOWN = 4

function relativeLabel(days) {
  if (days === null || days === undefined) return null
  if (days < 0)  return 'Overdue'
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  return `In ${days}d`
}

function urgencyLabel(days) {
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  return `in ${days} days`
}

// Build a smart callout when 2+ items share a tight deadline (≤1 day).
function buildCallout(sorted) {
  const tight = sorted.filter(a => {
    const d = daysUntil(a.dueDate)
    return d !== null && d <= 1
  })
  if (tight.length < 2) return null

  const days0 = tight.filter(a => daysUntil(a.dueDate) === 0)
  const days1 = tight.filter(a => daysUntil(a.dueDate) === 1)

  // Prefer "today" grouping; fall back to "tomorrow"
  const group = days0.length >= 2 ? days0 : days1
  const when  = days0.length >= 2 ? 'today' : 'tomorrow'

  if (group.length < 2) return null

  // Summarise by type
  const typeCounts = group.reduce((acc, a) => {
    const key = a.type === 'emi_due' ? 'emi' : a.type
    acc[key] = (acc[key] || 0) + 1
    return acc
  }, {})
  const parts = Object.entries(typeCounts).map(([type, count]) => {
    const labels = { emi: 'EMI', cheque: 'cheque', contract: 'contract', lending: 'repayment' }
    const label = labels[type] || type
    return `${count} ${count > 1 ? label + 's' : label}`
  })

  return {
    text: `${parts.join(' & ')} due ${when}`,
    urgency: when === 'today' ? 'high' : 'medium',
    count: group.length,
  }
}

export function DueSoon({ onViewAll, className }) {
  const { alerts } = useAlerts()
  const navigate = useNavigate()

  const sorted = [...alerts].sort((a, b) => (daysUntil(a.dueDate) ?? 9999) - (daysUntil(b.dueDate) ?? 9999))
  const shown  = sorted.slice(0, MAX_SHOWN)
  const callout = buildCallout(sorted)

  return (
    <Card className={className}>
      {/* Header */}
      <div className="px-4 md:px-5 pt-4 pb-3 border-b border-[var(--border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={15} className={alerts.length ? 'text-[var(--warning)]' : 'text-[var(--success)]'} />
          <h2 className="text-[14px] font-semibold text-[var(--text-1)]">Due Soon</h2>
          {alerts.length > 0 && (
            <span className="text-[10px] font-bold text-[var(--warning)] bg-[var(--warning-bg)] border border-[var(--warning-border)] px-1.5 py-0.5 rounded-full leading-none">
              {alerts.length}
            </span>
          )}
        </div>
        {alerts.length > MAX_SHOWN && (
          <button
            onClick={onViewAll}
            className="shrink-0 flex items-center gap-0.5 text-[12px] font-semibold text-[var(--accent-text)] hover:opacity-80 transition-opacity"
          >
            View all <ChevronRight size={12} />
          </button>
        )}
      </div>

      {/* Smart aggregation callout */}
      {callout && (
        <div className={cn(
          'mx-4 md:mx-5 mt-3 flex items-center gap-3 px-3.5 py-2.5 rounded-[var(--radius-md)]',
          callout.urgency === 'high'
            ? 'bg-[var(--danger-bg)] border border-[var(--danger-border)]'
            : 'bg-[var(--warning-bg)] border border-[var(--warning-border)]'
        )}>
          <AlertTriangle
            size={15}
            className={callout.urgency === 'high' ? 'text-[var(--danger)] shrink-0' : 'text-[var(--warning)] shrink-0'}
          />
          <p className={cn(
            'text-[12.5px] font-semibold capitalize',
            callout.urgency === 'high' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'
          )}>
            {callout.text}
          </p>
        </div>
      )}

      {/* Empty state */}
      {shown.length === 0 ? (
        <div className="px-4 md:px-5 py-8 flex flex-col items-center text-center gap-2">
          <div className="w-10 h-10 rounded-full bg-[var(--success-bg)] flex items-center justify-center text-[var(--success)]">
            <BellOff size={18} />
          </div>
          <p className="text-[13px] font-medium text-[var(--text-1)]">Nothing due soon</p>
          <p className="text-[11px] text-[var(--text-3)] leading-relaxed max-w-[220px]">
            Upcoming EMIs, cheques, contracts and repayments will appear here.
          </p>
        </div>
      ) : (
        /* iOS-style table rows */
        <div className={cn('divide-y divide-[var(--border)]', callout ? 'mt-2' : '')}>
          {shown.map(alert => {
            const Icon  = TYPE_ICON[alert.type] || Clock
            const chip  = alert.tone === 'positive' ? POSITIVE_CHIP : (SEVERITY_CHIP[alert.severity] || SEVERITY_CHIP.low)
            const route = TYPE_ROUTE[alert.type]
            const tab   = TYPE_TAB[alert.type]
            const days  = daysUntil(alert.dueDate)
            const label = relativeLabel(days)
            const isTight = days !== null && days <= 1

            return (
              <button
                key={alert.id}
                type="button"
                onClick={() => route && navigate(route, { state: tab ? { tab } : undefined })}
                disabled={!route}
                className="group w-full text-left px-4 md:px-5 py-3.5 flex items-center gap-3 transition-colors enabled:hover:bg-[var(--surface-2)] disabled:cursor-default active:bg-[var(--surface-2)]"
              >
                {/* Type icon badge */}
                <div className={cn('w-9 h-9 rounded-[var(--radius-md)] flex items-center justify-center shrink-0', chip)}>
                  <Icon size={16} />
                </div>

                {/* Title + description */}
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-[var(--text-1)] truncate leading-snug">{alert.title}</p>
                  <p className="text-[11px] text-[var(--text-3)] truncate mt-0.5 opacity-80">{alert.description}</p>
                </div>

                {/* Date badge */}
                {label && (
                  <span className={cn(
                    'shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full',
                    isTight
                      ? (days === 0 ? 'bg-[var(--danger-bg)] text-[var(--danger)]' : 'bg-[var(--warning-bg)] text-[var(--warning)]')
                      : 'text-[var(--text-3)]'
                  )}>
                    {label}
                  </span>
                )}

                {/* Navigation chevron */}
                {route && (
                  <ChevronRight
                    size={16}
                    className="shrink-0 text-[var(--text-3)] opacity-30 group-hover:opacity-70 transition-opacity"
                  />
                )}
              </button>
            )
          })}
        </div>
      )}
    </Card>
  )
}

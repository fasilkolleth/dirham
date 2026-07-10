import { NavLink } from 'react-router-dom'
import { LayoutDashboard, PiggyBank, Building2, BarChart3, CalendarHeart } from 'lucide-react'
import { cn } from '@/utils/cn'

const tabs = [
  { to: '/',           icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/budget',     icon: PiggyBank,        label: 'Budget' },
  { to: '/properties', icon: Building2,        label: 'Properties' },
  { to: '/trackers',   icon: BarChart3,        label: 'Trackers' },
  { to: '/planner',    icon: CalendarHeart,    label: 'Plan' },
]

export function BottomNav() {
  return (
    <nav className="bottom-nav fixed bottom-0 left-0 right-0 z-40 pb-safe">
      <div className="flex items-stretch h-[60px]">
        {tabs.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className="flex-1 flex flex-col items-center justify-center gap-[3px]"
          >
            {({ isActive }) => (
              <>
                <div className={cn(
                  'flex items-center justify-center w-[46px] h-[26px] rounded-full transition-all duration-200',
                  isActive ? 'bg-[var(--accent-light)]' : 'bg-transparent'
                )}>
                  <Icon
                    size={19}
                    strokeWidth={isActive ? 2.5 : 1.75}
                    style={{ color: isActive ? 'var(--accent)' : 'var(--text-3)', transition: 'color 0.2s' }}
                  />
                </div>
                <span style={{
                  fontSize: 10, fontWeight: 600, lineHeight: 1, letterSpacing: '-0.01em',
                  color: isActive ? 'var(--accent)' : 'var(--text-3)',
                  transition: 'color 0.2s',
                }}>
                  {label}
                </span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}

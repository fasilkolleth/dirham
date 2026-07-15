import { NavLink } from 'react-router-dom'
import { Home, Wallet, Building2, ChartNoAxesCombined, CalendarDays } from 'lucide-react'

const tabs = [
  { to: '/',           icon: Home,                label: 'Home' },
  { to: '/budget',     icon: Wallet,               label: 'Budget' },
  { to: '/properties', icon: Building2,            label: 'Properties' },
  { to: '/trackers',   icon: ChartNoAxesCombined,  label: 'Trackers' },
  { to: '/planner',    icon: CalendarDays,         label: 'Plan' },
]

export function BottomNav() {
  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-40 pb-safe bg-[var(--surface)]"
      style={{ borderTop: '1px solid var(--border)', boxShadow: '0 -2px 12px rgba(0,0,0,0.04)' }}
    >

      <div className="flex items-stretch h-[60px]">
        {tabs.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className="flex-1 flex flex-col items-center justify-center gap-[6px]"
          >
            {({ isActive }) => (
              <>
                <Icon
                  size={23}
                  strokeWidth={isActive ? 2.25 : 1.75}
                  style={{
                    color: isActive ? 'var(--accent)' : 'var(--text-3)',
                    fill: isActive ? 'var(--accent)' : 'none',
                    fillOpacity: isActive ? 0.16 : 0,
                    transition: 'color 0.2s, fill-opacity 0.2s',
                  }}
                />
                <span style={{
                  fontSize: 10.5, fontWeight: 600, lineHeight: 1, letterSpacing: '-0.01em',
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

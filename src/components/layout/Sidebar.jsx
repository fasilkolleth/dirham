import { NavLink } from 'react-router-dom'
import { LayoutDashboard, PiggyBank, Building2, BarChart3, CalendarHeart, Settings } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useApp } from '@/context/AppContext'
import { cn } from '@/utils/cn'

const tabs = [
  { to: '/',           icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/budget',     icon: PiggyBank,        label: 'Budget' },
  { to: '/properties', icon: Building2,        label: 'Properties' },
  { to: '/trackers',   icon: BarChart3,        label: 'Trackers' },
  { to: '/planner',    icon: CalendarHeart,    label: 'Plan' },
]

function DirhamLogoTile() {
  return (
    <div style={{
      width: 34, height: 34, borderRadius: 10,
      background: '#15171C',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      flexShrink: 0,
    }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <path d="M8 4 L8 20" stroke="white" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M8 4 C 20,4 20,20 8,20" stroke="white" strokeWidth="2.2" strokeLinecap="round" fill="none" />
        <line x1="4.5" y1="9"  x2="11.5" y2="9"  stroke="white" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="4.5" y1="15" x2="11.5" y2="15" stroke="white" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </div>
  )
}

export function Sidebar() {
  const { user } = useAuth()
  const { settings } = useApp()
  const initials = user?.displayName
    ? user.displayName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
    : 'U'
  const displayName = settings.preferredName?.trim() || user?.displayName?.split(' ')[0] || 'User'

  return (
    <aside className="sidebar fixed left-0 top-0 h-full w-[228px] flex flex-col z-40">

      {/* Logo */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '22px 20px 18px' }}>
        <DirhamLogoTile />
        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
          <span style={{ fontWeight: 800, fontSize: 16, letterSpacing: '-0.02em', color: 'var(--text-1)' }}>
            Dirham
          </span>
          <span style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 500 }}>
            Personal finance
          </span>
        </div>
      </div>

      {/* Navigation */}
      <nav style={{ flex: 1, padding: '4px 10px', display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto' }}>
        {tabs.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => cn(
              'flex items-center gap-[11px] px-3.5 rounded-[11px] text-[13.5px] font-semibold transition-all duration-150',
              'h-[42px] cursor-pointer select-none',
              isActive
                ? 'text-[var(--text-1)]'
                : 'text-[var(--text-2)] hover:bg-[var(--surface)]'
            )}
            style={({ isActive }) => isActive ? {
              background: 'var(--surface)',
              boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
            } : {}}
          >
            {({ isActive }) => (
              <>
                <Icon
                  size={17}
                  strokeWidth={isActive ? 2.5 : 1.8}
                  style={{ color: isActive ? 'var(--accent)' : 'var(--text-3)', flexShrink: 0 }}
                />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      {/* User footer */}
      {user && (
        <div style={{ padding: '10px 10px 14px', borderTop: '1px solid var(--border)' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 11,
            padding: '10px 12px', borderRadius: 12,
            background: 'var(--surface)',
            boxShadow: '0 4px 16px rgba(0,0,0,0.04)',
          }}>
            {user.photoURL ? (
              <img
                src={user.photoURL}
                style={{ width: 34, height: 34, borderRadius: '50%', flexShrink: 0, objectFit: 'cover' }}
                alt=""
              />
            ) : (
              <div style={{
                width: 34, height: 34, borderRadius: '50%',
                background: 'linear-gradient(135deg,#5B6CFF,#6F53FF)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#fff', fontWeight: 700, fontSize: 14, flexShrink: 0,
              }}>
                {initials}
              </div>
            )}
            <div style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}>
              <div style={{
                fontSize: 13, fontWeight: 700, color: 'var(--text-1)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {displayName}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-3)' }}>Pro plan</div>
            </div>
            <NavLink
              to="/settings"
              style={{ color: 'var(--text-3)', flexShrink: 0, lineHeight: 0 }}
              title="Settings"
            >
              <Settings size={15} strokeWidth={1.8} />
            </NavLink>
          </div>
        </div>
      )}
    </aside>
  )
}

import { useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Wallet, PiggyBank, Building2, RotateCcw, Users, CalendarHeart,
  Settings, Search,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useApp } from '@/context/AppContext'
import { LogoMark } from '@/components/shared/LogoMark'

const tabs = [
  { to: '/',           icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/trackers',   icon: Wallet,          label: 'Accounts', state: { tab: 'bank' } },
  { to: '/budget',     icon: PiggyBank,       label: 'Budget' },
  { to: '/properties', icon: Building2,       label: 'Properties' },
  { to: '/trackers',   icon: RotateCcw,       label: 'EMIs', state: { tab: 'emi' } },
  { to: '/trackers',   icon: Users,           label: 'Lending & Borrowing', state: { tab: 'lending' } },
  { to: '/planner',    icon: CalendarHeart,   label: 'Tasks & Calendar' },
]

// /trackers hosts four sub-tabs (bank/emi/lending/borrowing) behind one route,
// so three sidebar entries share a path and are told apart by nav state — the
// route itself defaults to 'bank' when none is passed (see TrackersPage).
function isTabActive(tab, location) {
  if (location.pathname !== tab.to) return false
  if (!tab.state) return true
  const currentSubTab = location.state?.tab || (tab.to === '/trackers' ? 'bank' : undefined)
  return currentSubTab === tab.state.tab
}

export function Sidebar() {
  const { user } = useAuth()
  const { settings, setSearchOpen } = useApp()
  const location = useLocation()
  const navigate = useNavigate()
  const initials = user?.displayName
    ? user.displayName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
    : 'U'
  const displayName = settings.preferredName?.trim() || user?.displayName?.split(' ')[0] || 'User'

  return (
    <aside className="sidebar fixed left-0 top-0 h-full w-[228px] flex flex-col z-40">

      {/* Logo */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '20px 16px 16px' }}>
        <LogoMark size={32} />
        <span style={{ fontWeight: 800, fontSize: 17, letterSpacing: '-0.02em', color: 'var(--sidebar-text-1)', fontFamily: 'var(--font-display)' }}>
          Nest
        </span>
      </div>

      {/* Search */}
      <button
        onClick={() => setSearchOpen(true)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          margin: '0 16px 18px', padding: '10px 12px',
          background: 'var(--sidebar-surface)', border: '1px solid var(--sidebar-border)',
          borderRadius: 12, cursor: 'pointer', textAlign: 'left',
        }}
      >
        <Search size={14} color="var(--sidebar-text-3)" strokeWidth={2} />
        <span style={{ fontSize: 12.5, color: 'var(--sidebar-text-3)', fontWeight: 500 }}>Search everything</span>
        <span style={{
          marginLeft: 'auto', fontSize: 10.5, fontWeight: 700, color: 'rgba(245,245,247,0.3)',
          border: '1px solid var(--sidebar-border)', borderRadius: 5, padding: '1px 5px',
        }}>⌘K</span>
      </button>

      {/* Navigation */}
      <nav style={{ flex: 1, padding: '0 10px', display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto' }}>
        {tabs.map(({ to, icon: Icon, label, state }) => {
          const isActive = isTabActive({ to, state }, location)
          return (
            <button
              key={label}
              onClick={() => navigate(to, state ? { state } : undefined)}
              style={{
                display: 'flex', alignItems: 'center', gap: 11, height: 40,
                padding: '0 12px', borderRadius: 11, border: 'none', cursor: 'pointer',
                fontSize: 13.5, fontWeight: isActive ? 700 : 600, textAlign: 'left',
                fontFamily: 'inherit', transition: 'background .15s',
                color: isActive ? 'var(--sidebar-text-1)' : 'var(--sidebar-text-2)',
                background: isActive ? 'var(--sidebar-active-bg)' : 'transparent',
              }}
            >
              <Icon
                size={17}
                strokeWidth={isActive ? 2.3 : 1.8}
                style={{ color: isActive ? 'var(--sidebar-active-icon)' : 'var(--sidebar-text-3)', flexShrink: 0 }}
              />
              {label}
            </button>
          )
        })}
      </nav>

      {/* User footer */}
      {user && (
        <div style={{ padding: '10px 10px 14px' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10,
            padding: '10px 12px', borderRadius: 14,
            background: 'var(--sidebar-surface)', border: '1px solid var(--sidebar-border)',
          }}>
            {user.photoURL ? (
              <img
                src={user.photoURL}
                style={{ width: 32, height: 32, borderRadius: '50%', flexShrink: 0, objectFit: 'cover' }}
                alt=""
              />
            ) : (
              <div style={{
                width: 32, height: 32, borderRadius: '50%',
                background: 'var(--brand-gradient)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#fff', fontWeight: 700, fontSize: 13, flexShrink: 0,
              }}>
                {initials}
              </div>
            )}
            <div style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}>
              <div style={{
                fontSize: 13, fontWeight: 700, color: 'var(--sidebar-text-1)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {displayName}
              </div>
              <div style={{ fontSize: 11, color: 'var(--sidebar-text-3)' }}>Private workspace</div>
            </div>
            <button
              onClick={() => navigate('/settings')}
              style={{ color: 'var(--sidebar-text-3)', flexShrink: 0, lineHeight: 0, background: 'none', border: 'none', cursor: 'pointer' }}
              title="Settings"
            >
              <Settings size={15} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}

import { BottomNav } from './BottomNav'
import { Sidebar } from './Sidebar'
import { cn } from '@/utils/cn'
import { useApp } from '@/context/AppContext'
import { GlobalSearch } from '@/components/search/GlobalSearch'
import { AIChat } from '@/pages/Dashboard/AIChat'

export function Layout({ children, className }) {
  const { searchOpen, setSearchOpen, chatState, closeChat } = useApp()

  return (
    <div className={cn('min-h-dvh bg-[var(--bg)]', className)}>
      <div className="hidden md:block">
        <Sidebar />
      </div>
      <main className="md:ml-[228px] pb-[calc(68px+env(safe-area-inset-bottom,0px))] md:pb-0 min-h-dvh">
        {children}
      </main>
      <div className="md:hidden">
        <BottomNav />
      </div>

      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      {chatState.open && <AIChat initialQuestion={chatState.question} onClose={closeChat} />}
    </div>
  )
}

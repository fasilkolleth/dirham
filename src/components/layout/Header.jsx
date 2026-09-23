import { cn } from '@/utils/cn'
import { ArrowLeft } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { CurrencySwitcher } from '@/components/shared/CurrencySwitcher'

export function Header({ title, subtitle, back, rightAction, className, hideTitleOnDesktop, hideCurrency, flat }) {
  const navigate = useNavigate()

  return (
    <header className={cn(
      flat ? 'px-5 md:px-8' : 'page-header sticky top-0 z-30 px-5 md:px-8',
      'pt-[calc(env(safe-area-inset-top,0px)+15px)] md:pt-[env(safe-area-inset-top,0px)]',
      className
    )}>
      <div className="flex items-center justify-between gap-3 h-14 md:h-[68px]">

        {/* Left — back button or title */}
        <div className="flex items-center gap-3 flex-1 min-w-0">
          {back && (
            <button
              onClick={() => navigate(-1)}
              className="w-8 h-8 -ml-1 flex items-center justify-center text-[var(--accent)] shrink-0 rounded-[var(--radius-md)] hover:bg-[var(--surface-2)] transition-colors"
            >
              <ArrowLeft size={20} />
            </button>
          )}

          <div className="flex-1 min-w-0">
            {title && (
              <h1 className={cn(
                'text-[20px] font-extrabold text-[var(--text-1)] leading-tight truncate tracking-tight',
                hideTitleOnDesktop && 'md:hidden'
              )}
              style={{ letterSpacing: '-0.025em' }}>
                {title}
              </h1>
            )}
            {subtitle && (
              <p className={cn(
                'text-[12px] text-[var(--text-2)] mt-0.5 truncate',
                hideTitleOnDesktop && 'md:hidden'
              )}>
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {/* Right — currency switcher + settings + page actions */}
        <div className="shrink-0 flex items-center gap-2">
          {!hideCurrency && (
            <div className="md:hidden">
              <CurrencySwitcher />
            </div>
          )}

{rightAction}
        </div>

      </div>
    </header>
  )
}

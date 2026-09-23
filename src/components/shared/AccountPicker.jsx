import { Ban, Check } from 'lucide-react'
import { BankLogo } from '@/components/shared/BankLogo'
import { getBankBrand } from '@/utils/bankBrand'
import { cn } from '@/utils/cn'

// A horizontally-scrolling row of tappable account chips — bank logo, account
// type as the headline (the thing that actually tells two accounts at the
// same bank apart — the logo alone can't), short bank code underneath.
// Selected one is ringed and checked. Same label/hint/value/onChange shape as
// <Select>, so it drops into the same spot; the "no account" option becomes
// its own leading chip instead of a <option> row.
export function AccountPicker({ label, hint, accounts = [], value, onChange, noneLabel = 'None' }) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      {label && <label className="text-xs font-medium text-[var(--text-2)]">{label}</label>}
      <div className="flex gap-2.5 overflow-x-auto pb-0.5 -mx-0.5 px-0.5">
        <Chip
          selected={!value}
          onClick={() => onChange('')}
          primary={noneLabel}
          icon={<div className="w-10 h-10 rounded-[var(--radius-md)] flex items-center justify-center bg-[var(--surface-2)] text-[var(--text-3)]"><Ban size={18} /></div>}
        />
        {accounts.map(a => {
          const brand = getBankBrand(a.bankName)
          return (
            <Chip
              key={a.id}
              selected={value === a.id}
              onClick={() => onChange(a.id)}
              primary={a.accountType ? a.accountType.charAt(0).toUpperCase() + a.accountType.slice(1) : a.bankName}
              secondary={a.accountType ? brand.short : null}
              icon={<BankLogo name={a.bankName} size={40} />}
            />
          )
        })}
      </div>
      {hint && <p className="text-xs text-[var(--text-3)]">{hint}</p>}
    </div>
  )
}

function Chip({ selected, onClick, primary, secondary, icon }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex flex-col items-center gap-1.5 shrink-0 w-[68px] py-2 rounded-[var(--radius-md)] border transition-colors',
        selected ? 'bg-[var(--accent-light)] border-[var(--accent)]' : 'bg-transparent border-transparent hover:bg-[var(--surface-2)]'
      )}
    >
      <div className="relative">
        {icon}
        {selected && (
          <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[var(--accent)] text-white flex items-center justify-center ring-2 ring-[var(--surface)]">
            <Check size={10} strokeWidth={3} />
          </span>
        )}
      </div>
      <span className="text-[11px] font-medium text-[var(--text-1)] truncate w-full text-center leading-tight">{primary}</span>
      {secondary && <span className="text-[10px] text-[var(--text-3)] truncate w-full text-center leading-tight -mt-1">{secondary}</span>}
    </button>
  )
}

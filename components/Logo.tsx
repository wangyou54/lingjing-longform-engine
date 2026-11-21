import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={cn('h-8 w-8', className)} aria-hidden>
      <rect x="1" y="1" width="38" height="38" rx="12" fill="#17171c" />
      <circle cx="20" cy="20" r="9.5" stroke="rgba(255,255,255,.82)" strokeWidth="1.2" />
      <path d="M20 6.5v5.2M20 28.3v5.2" stroke="rgba(255,255,255,.45)" strokeWidth="1.1" strokeLinecap="round" />
      <circle cx="20" cy="20" r="2.4" fill="#fff" />
      <path d="M28.4 11.6l-3.2 3.2M14.8 25.2l-3.2 3.2" stroke="rgba(255,255,255,.5)" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ compact = false, dark = false }: { compact?: boolean; dark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark />
      <div className="leading-none">
        <div className={cn('text-[16px] font-semibold tracking-tight', dark ? 'text-white' : 'text-ink-900')}>灵境</div>
        {!compact && (
          <div className={cn('mt-1 text-[9px] font-medium uppercase tracking-[0.2em]', dark ? 'text-white/45' : 'text-ink-400')}>
            Longform Engine
          </div>
        )}
      </div>
    </div>
  );
}

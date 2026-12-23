import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'slate',
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
  tone?: 'slate' | 'green' | 'red' | 'blue' | 'amber';
  className?: string;
}) {
  const toneClass = {
    slate: 'bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300',
    green: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300',
    red: 'bg-rose-100 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300',
    blue: 'bg-sky-100 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300',
    amber: 'bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300',
  }[tone];
  return (
    <div className={cn('surface flex items-start gap-3 p-3.5', className)}>
      {icon ? (
        <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-xl', toneClass)}>
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
          {label}
        </div>
        <div className="mt-0.5 text-xl font-bold leading-tight tracking-tight text-slate-900 dark:text-white">
          {value}
        </div>
        {hint ? <div className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">{hint}</div> : null}
      </div>
    </div>
  );
}

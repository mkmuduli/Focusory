import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';
import { Icon, type IconName } from './Icon';

export function Notice({
  tone = 'info',
  icon,
  children,
  className,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  icon?: IconName;
  children: ReactNode;
  className?: string;
}) {
  const config = {
    info: {
      box: 'border-sky-200 bg-sky-50/80 text-sky-900 dark:border-sky-400/20 dark:bg-sky-400/[0.07] dark:text-sky-100',
      icon: 'text-sky-600 dark:text-sky-300',
      defaultIcon: 'info' as IconName,
    },
    warning: {
      box: 'border-amber-200 bg-amber-50/80 text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/[0.07] dark:text-amber-100',
      icon: 'text-amber-600 dark:text-amber-300',
      defaultIcon: 'alert' as IconName,
    },
    danger: {
      box: 'border-rose-200 bg-rose-50/80 text-rose-900 dark:border-rose-400/20 dark:bg-rose-400/[0.07] dark:text-rose-100',
      icon: 'text-rose-600 dark:text-rose-300',
      defaultIcon: 'alert' as IconName,
    },
    success: {
      box: 'border-emerald-200 bg-emerald-50/80 text-emerald-900 dark:border-emerald-400/20 dark:bg-emerald-400/[0.07] dark:text-emerald-100',
      icon: 'text-emerald-600 dark:text-emerald-300',
      defaultIcon: 'shieldCheck' as IconName,
    },
  }[tone];
  return (
    <div className={cn('flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs leading-relaxed', config.box, className)}>
      <Icon name={icon ?? config.defaultIcon} size={15} className={cn('mt-0.5 shrink-0', config.icon)} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

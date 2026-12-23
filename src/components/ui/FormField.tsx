import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export function FormField({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
  optional = false,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
  className?: string;
  optional?: boolean;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={htmlFor} className="label">
        {label}
        {optional ? <span className="ml-1.5 normal-case tracking-normal text-slate-400">optional</span> : null}
      </label>
      {children}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint">{hint}</p>
      ) : null}
    </div>
  );
}

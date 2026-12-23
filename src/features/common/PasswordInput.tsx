import { useId, useState, type InputHTMLAttributes } from 'react';
import { FormField } from '../../components/ui/FormField';
import { cn } from '../../utils/cn';

interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  error?: string | null;
  hint?: string;
  fieldClassName?: string;
}

/** Password field with a show/hide toggle and accessible label. */
export function PasswordInput({
  label,
  error,
  hint,
  fieldClassName,
  id,
  className,
  ...rest
}: PasswordInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  return (
    <FormField label={label} htmlFor={inputId} error={error} hint={hint} className={fieldClassName}>
      <div className="relative">
        <input
          {...rest}
          id={inputId}
          type={visible ? 'text' : 'password'}
          className={cn('input pr-14', className)}
        />
        <button
          type="button"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
          onClick={() => setVisible((value) => !value)}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          tabIndex={-1}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
    </FormField>
  );
}

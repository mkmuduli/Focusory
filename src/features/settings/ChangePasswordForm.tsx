import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { useExtension } from '../../hooks/ExtensionProvider';
import { useToast } from '../../hooks/ToastProvider';
import { api } from '../../services/messaging.service';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../../services/password.service';
import { errorField, errorMessage } from '../../utils/errors';
import { PasswordInput } from '../common/PasswordInput';

type FieldErrors = Partial<Record<'currentPassword' | 'newPassword' | 'confirmPassword' | 'form', string>>;

export function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const { refresh } = useExtension();
  const toast = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const clear = (field: keyof FieldErrors) => {
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const next: FieldErrors = {};
    if (!currentPassword) next.currentPassword = 'Enter your current administrator password.';
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      next.newPassword = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
    } else if (newPassword.length > MAX_PASSWORD_LENGTH) {
      next.newPassword = `Use no more than ${MAX_PASSWORD_LENGTH} characters.`;
    } else if (newPassword === currentPassword && currentPassword) {
      next.newPassword = 'Choose a new password that differs from the current one.';
    }
    if (!confirmPassword) next.confirmPassword = 'Re-enter the new password to confirm it.';
    else if (newPassword !== confirmPassword) next.confirmPassword = 'The passwords do not match.';
    if (Object.keys(next).length > 0) {
      setErrors(next);
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      await api.changePassword(currentPassword, newPassword, confirmPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await refresh();
      toast.success('Administrator password changed. Protected settings are locked.');
      onDone();
    } catch (error) {
      const field = errorField(error);
      const message = errorMessage(error);
      if (field === 'newPassword' || field === 'confirmPassword' || field === 'currentPassword') {
        setErrors({ [field]: message });
      } else {
        setErrors({ form: message });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3" noValidate>
      {errors.form ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200" role="alert">
          {errors.form}
        </p>
      ) : null}
      <PasswordInput
        label="Current password"
        value={currentPassword}
        onChange={(event) => {
          setCurrentPassword(event.target.value);
          clear('currentPassword');
        }}
        error={errors.currentPassword}
        autoComplete="current-password"
        disabled={saving}
      />
      <PasswordInput
        label="New password"
        value={newPassword}
        onChange={(event) => {
          setNewPassword(event.target.value);
          clear('newPassword');
        }}
        error={errors.newPassword}
        hint={`At least ${MIN_PASSWORD_LENGTH} characters and different from the current password.`}
        autoComplete="new-password"
        disabled={saving}
        maxLength={MAX_PASSWORD_LENGTH}
      />
      <PasswordInput
        label="Confirm new password"
        value={confirmPassword}
        onChange={(event) => {
          setConfirmPassword(event.target.value);
          clear('confirmPassword');
        }}
        error={errors.confirmPassword}
        autoComplete="new-password"
        disabled={saving}
        maxLength={MAX_PASSWORD_LENGTH}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] leading-relaxed text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/[0.07] dark:text-amber-100">
        <span className="flex items-start gap-2">
          <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
          There is no recovery if you forget the new password. Changing it locks protected settings immediately.
        </span>
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" loading={saving} icon={<Icon name="key" size={14} />}>
          Change password
        </Button>
      </div>
    </form>
  );
}

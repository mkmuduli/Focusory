import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AdminGuardProvider } from '../src/hooks/AdminGuardProvider';
import { ExtensionProvider } from '../src/hooks/ExtensionProvider';
import { ToastProvider } from '../src/hooks/ToastProvider';
import { Onboarding } from '../src/popup/Onboarding';
import type { AppSnapshot } from '../src/types';
import {
  fail,
  installChromeMock,
  makeSnapshot,
  ok,
  requestsOfType,
  type ChromeMock,
} from './helpers/ui';

const PASSWORD = 'correct horse battery';

function renderOnboarding(snapshotRef: { current: AppSnapshot }, onFinished = vi.fn()) {
  let chrome!: ChromeMock;
  chrome = installChromeMock((message) => {
    switch (message.type) {
      case 'GET_STATE':
        return ok(snapshotRef.current);
      case 'SETUP_PASSWORD': {
        if (message.password !== message.confirmPassword) {
          return fail('VALIDATION_ERROR', 'The passwords do not match.', 'confirmPassword');
        }
        snapshotRef.current = {
          ...snapshotRef.current,
          hasPassword: true,
          auth: { unlocked: true, unlockedUntil: Date.now() + 60_000 },
        };
        // The real runtime broadcasts state changes so open views refresh.
        chrome.broadcast({ type: 'FG_STATE_DIRTY' });
        return ok(snapshotRef.current.auth);
      }
      case 'COMPLETE_ONBOARDING':
        snapshotRef.current = { ...snapshotRef.current, onboardingComplete: true };
        return ok(undefined);
      case 'SET_THEME':
        return ok({ theme: message.theme });
      default:
        throw new Error(`Unexpected request ${message.type}`);
    }
  });

  const view = render(
    <ExtensionProvider>
      <ToastProvider>
        <AdminGuardProvider>
          <Onboarding mode="tab" onFinished={onFinished} />
        </AdminGuardProvider>
      </ToastProvider>
    </ExtensionProvider>,
  );

  return { ...view, chrome, onFinished };
}

describe('Onboarding — administrator password step', () => {
  it('validates password length and confirmation before calling the runtime', async () => {
    const user = userEvent.setup();
    const snapshotRef = { current: makeSnapshot() };
    const { chrome } = renderOnboarding(snapshotRef);

    expect(
      await screen.findByRole('heading', { name: 'Protect your focus rules' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('There is no password recovery.')).toBeInTheDocument();

    const passwordInput = screen.getByLabelText('Administrator password');
    const confirmInput = screen.getByLabelText('Confirm password');

    await user.type(passwordInput, 'short');
    await user.type(confirmInput, 'short');
    await user.click(screen.getByRole('button', { name: /Set password & continue/ }));

    expect(await screen.findByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(requestsOfType(chrome, 'SETUP_PASSWORD')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Protect your focus rules' })).toBeInTheDocument();

    await user.clear(passwordInput);
    await user.type(passwordInput, PASSWORD);
    await user.clear(confirmInput);
    await user.type(confirmInput, 'correct horse');
    await user.click(screen.getByRole('button', { name: /Set password & continue/ }));

    expect(await screen.findByText('The passwords do not match.')).toBeInTheDocument();
    expect(requestsOfType(chrome, 'SETUP_PASSWORD')).toHaveLength(0);
  });

  it('shows runtime errors and stays on the password step', async () => {
    const user = userEvent.setup();
    const snapshotRef = { current: makeSnapshot() };
    const chrome = installChromeMock((message) => {
      if (message.type === 'GET_STATE') return ok(snapshotRef.current);
      if (message.type === 'SETUP_PASSWORD') {
        return fail('PASSWORD_ALREADY_SET', 'An administrator password is already set.');
      }
      throw new Error(`Unexpected request ${message.type}`);
    });

    render(
      <ExtensionProvider>
        <ToastProvider>
          <AdminGuardProvider>
            <Onboarding mode="tab" onFinished={vi.fn()} />
          </AdminGuardProvider>
        </ToastProvider>
      </ExtensionProvider>,
    );

    await screen.findByRole('heading', { name: 'Protect your focus rules' });
    await user.type(screen.getByLabelText('Administrator password'), PASSWORD);
    await user.type(screen.getByLabelText('Confirm password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: /Set password & continue/ }));

    expect(await screen.findByText('An administrator password is already set.')).toBeInTheDocument();
    expect(requestsOfType(chrome, 'SETUP_PASSWORD')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Protect your focus rules' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Set up your first restrictions' })).not.toBeInTheDocument();
  });

  it('saves the password and advances to initial configuration', async () => {
    const user = userEvent.setup();
    const snapshotRef = { current: makeSnapshot() };
    const { chrome, onFinished } = renderOnboarding(snapshotRef);

    await screen.findByRole('heading', { name: 'Protect your focus rules' });
    await user.type(screen.getByLabelText('Administrator password'), PASSWORD);
    await user.type(screen.getByLabelText('Confirm password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: /Set password & continue/ }));

    expect(
      await screen.findByRole('heading', { name: 'Set up your first restrictions' }),
    ).toBeInTheDocument();

    expect(requestsOfType(chrome, 'SETUP_PASSWORD')).toEqual([
      { type: 'SETUP_PASSWORD', password: PASSWORD, confirmPassword: PASSWORD },
    ]);
    expect(
      screen.getByText('Administrator password set. You are unlocked briefly to finish setup.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument();
    expect(screen.queryByLabelText('Administrator password')).not.toBeInTheDocument();
    expect(
      screen.getByText('You are unlocked briefly as the administrator so you can configure FocusGuard now.'),
    ).toBeInTheDocument();

    // Suggested websites start selected and can be toggled before adding.
    expect(screen.getByRole('button', { name: 'Add selected (12)' })).toBeInTheDocument();
    const youtube = screen.getByRole('button', { name: /YouTube/ });
    expect(youtube).toHaveAttribute('aria-pressed', 'true');
    await user.click(youtube);
    expect(youtube).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Add selected (11)' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Finish setup/ }));
    expect(requestsOfType(chrome, 'COMPLETE_ONBOARDING')).toHaveLength(1);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('resumes at the configuration step when a password already exists', async () => {
    const snapshotRef = {
      current: makeSnapshot({
        hasPassword: true,
        auth: { unlocked: false, unlockedUntil: null },
      }),
    };
    renderOnboarding(snapshotRef);

    expect(
      await screen.findByRole('heading', { name: 'Set up your first restrictions' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Administrator password')).not.toBeInTheDocument();
    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Administrator settings are locked. Adding a session will ask for the administrator password. Adding websites never needs it.',
      ),
    ).toBeInTheDocument();
  });
});

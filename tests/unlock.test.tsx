import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UnlockModal } from '../src/components/UnlockModal';
import { AdminGuardProvider, useAdminGuard } from '../src/hooks/AdminGuardProvider';
import { ExtensionProvider, useExtension } from '../src/hooks/ExtensionProvider';
import { ToastProvider } from '../src/hooks/ToastProvider';
import { api, FocusGuardApiError } from '../src/services/messaging.service';
import type { AppSnapshot } from '../src/types';
import type { RequestMessage } from '../src/types/messages';
import {
  fail,
  installChromeMock,
  makeSnapshot,
  ok,
  requestsOfType,
  type ChromeMock,
} from './helpers/ui';

const PASSWORD = 'correct horse battery';

describe('UnlockModal', () => {
  function renderModal(handler: (message: RequestMessage) => unknown) {
    const chrome = installChromeMock(handler);
    const onClose = vi.fn();
    const onUnlocked = vi.fn();
    render(<UnlockModal open onClose={onClose} onUnlocked={onUnlocked} />);
    return { chrome, onClose, onUnlocked };
  }

  it('requires a password before contacting the runtime', async () => {
    const user = userEvent.setup();
    const { chrome, onClose } = renderModal(() => {
      throw new Error('The runtime should not be contacted');
    });

    const dialog = screen.getByRole('dialog', { name: 'Administrator access' });
    expect(within(dialog).getByText(/There is no password recovery\./)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));
    expect(await within(dialog).findByText('Enter the administrator password.')).toBeInTheDocument();
    expect(requestsOfType(chrome, 'UNLOCK')).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('rejects a wrong password, clears the field, and keeps the prompt open', async () => {
    const user = userEvent.setup();
    const { chrome, onUnlocked } = renderModal((message) => {
      if (message.type === 'UNLOCK') {
        return fail('INVALID_PASSWORD', 'That password is incorrect. Please try again.');
      }
      throw new Error(`Unexpected request ${message.type}`);
    });

    const dialog = screen.getByRole('dialog', { name: 'Administrator access' });
    const input = within(dialog).getByLabelText('Administrator password') as HTMLInputElement;
    expect(input).toHaveAttribute('type', 'password');

    await user.click(within(dialog).getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    expect(within(dialog).getByRole('button', { name: 'Hide password' })).toBeInTheDocument();

    await user.type(input, 'not the password');
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));

    expect(
      await within(dialog).findByText('That password is incorrect. Please try again.'),
    ).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(onUnlocked).not.toHaveBeenCalled();
    expect(requestsOfType(chrome, 'UNLOCK')).toEqual([
      { type: 'UNLOCK', password: 'not the password' },
    ]);
    expect(screen.getByRole('dialog', { name: 'Administrator access' })).toBeInTheDocument();
  });

  it('unlocks with the correct password and hands control back to the caller', async () => {
    const user = userEvent.setup();
    const unlockedUntil = Date.now() + 60_000;
    const { chrome, onUnlocked } = renderModal((message) => {
      if (message.type === 'UNLOCK') {
        return ok({ unlocked: true, unlockedUntil });
      }
      throw new Error(`Unexpected request ${message.type}`);
    });

    const dialog = screen.getByRole('dialog', { name: 'Administrator access' });
    const input = within(dialog).getByLabelText('Administrator password');
    await user.type(input, PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
    expect(input).toHaveValue('');
    expect(requestsOfType(chrome, 'UNLOCK')).toEqual([{ type: 'UNLOCK', password: PASSWORD }]);
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports an unavailable background service and a failing post-unlock step', async () => {
    const user = userEvent.setup();
    const chrome = installChromeMock(() => {
      throw new Error('Could not establish connection. Receiving end does not exist.');
    });
    const onUnlocked = vi.fn().mockRejectedValue(new Error('refresh failed'));
    render(<UnlockModal open onClose={vi.fn()} onUnlocked={onUnlocked} />);
    const dialog = screen.getByRole('dialog', { name: 'Administrator access' });

    await user.type(within(dialog).getByLabelText('Administrator password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));
    expect(
      await within(dialog).findByText(
        'FocusGuard’s background service is unavailable. Close and reopen the extension.',
      ),
    ).toBeInTheDocument();
    expect(requestsOfType(chrome, 'UNLOCK')).toHaveLength(1);

    // Simulate a successful unlock followed by a failure in the caller's callback.
    chrome.runtime.sendMessage.mockImplementation(async (raw: { type: string }) => {
      if (raw.type === 'UNLOCK') return ok({ unlocked: true, unlockedUntil: Date.now() + 60_000 });
      throw new Error(`Unexpected request ${raw.type}`);
    });
    await user.type(within(dialog).getByLabelText('Administrator password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));
    expect(
      await within(dialog).findByText('Could not unlock settings. Please try again.'),
    ).toBeInTheDocument();
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });
});

function ProtectedStrictToggle() {
  const { runProtected } = useAdminGuard();
  const { snapshot } = useExtension();
  const [outcome, setOutcome] = useState('idle');

  const handleClick = async () => {
    const result = await runProtected(() => api.setStrictMode(true));
    if (result.status === 'success') setOutcome(`success:${result.data.strictMode}`);
    else if (result.status === 'cancelled') setOutcome('cancelled');
    else setOutcome(`error:${result.error.message}`);
  };

  return (
    <div>
      <button type="button" onClick={() => void handleClick()}>
        Enable strict mode
      </button>
      <span data-testid="auth">
        {snapshot ? (snapshot.auth.unlocked ? 'unlocked' : 'locked') : 'loading'}
      </span>
      <output aria-label="Outcome">{outcome}</output>
    </div>
  );
}

interface GuardWorld {
  chrome: ChromeMock;
  snapshotRef: { current: AppSnapshot };
  setStrictCalls: () => number;
}

function renderProtectedFlow(
  options: {
    initiallyUnlocked?: boolean;
    firstStrictCallRequiresAuth?: boolean;
  } = {},
) {
  const unlockedUntil = Date.now() + 60_000;
  const snapshotRef: {
    current: AppSnapshot;
  } = {
    current: makeSnapshot(
      options.initiallyUnlocked ? { auth: { unlocked: true, unlockedUntil } } : {},
    ),
  };
  let strictCalls = 0;
  let failFirstStrictCall = options.firstStrictCallRequiresAuth ?? false;

  let chrome!: ChromeMock;
  chrome = installChromeMock((message) => {
    switch (message.type) {
      case 'GET_STATE':
        return ok(snapshotRef.current);
      case 'UNLOCK': {
        if (message.password !== PASSWORD) {
          return fail('INVALID_PASSWORD', 'That password is incorrect. Please try again.');
        }
        snapshotRef.current = {
          ...snapshotRef.current,
          auth: { unlocked: true, unlockedUntil: Date.now() + 60_000 },
        };
        chrome.broadcast({ type: 'FG_STATE_DIRTY' });
        return ok(snapshotRef.current.auth);
      }
      case 'SET_STRICT_MODE': {
        strictCalls += 1;
        if (failFirstStrictCall) {
          failFirstStrictCall = false;
          snapshotRef.current = {
            ...snapshotRef.current,
            auth: { unlocked: false, unlockedUntil: null },
          };
          return fail('AUTH_REQUIRED', 'Unlock administrator settings to make this change.');
        }
        if (!snapshotRef.current.auth.unlocked) {
          return fail('AUTH_REQUIRED', 'Unlock administrator settings to make this change.');
        }
        snapshotRef.current = {
          ...snapshotRef.current,
          settings: { ...snapshotRef.current.settings, strictMode: message.strictMode },
        };
        chrome.broadcast({ type: 'FG_STATE_DIRTY' });
        return ok({ strictMode: message.strictMode });
      }
      default:
        throw new Error(`Unexpected request ${message.type}`);
    }
  });

  render(
    <ExtensionProvider>
      <ToastProvider>
        <AdminGuardProvider>
          <ProtectedStrictToggle />
        </AdminGuardProvider>
      </ToastProvider>
    </ExtensionProvider>,
  );

  const world: GuardWorld = { chrome, snapshotRef, setStrictCalls: () => strictCalls };
  return world;
}

async function expectAuthState(state: 'locked' | 'unlocked') {
  await waitFor(() => expect(screen.getByTestId('auth')).toHaveTextContent(state));
}

function unlockDialog() {
  return screen.getByRole('dialog', { name: 'Administrator access' });
}

describe('AdminGuardProvider protected actions', () => {
  it('prompts for the password, unlocks, and only then runs the protected mutation', async () => {
    const user = userEvent.setup();
    const world = renderProtectedFlow();
    await expectAuthState('locked');

    await user.click(screen.getByRole('button', { name: 'Enable strict mode' }));

    const dialog = await screen.findByRole('dialog', { name: 'Administrator access' });
    expect(world.setStrictCalls()).toBe(0);

    await user.type(within(dialog).getByLabelText('Administrator password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));

    await waitFor(() => expect(screen.getByLabelText('Outcome')).toHaveTextContent('success:true'));
    expect(world.setStrictCalls()).toBe(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await expectAuthState('unlocked');

    const types = world.chrome.sent.map((message) => message.type);
    expect(types.indexOf('UNLOCK')).toBeGreaterThanOrEqual(0);
    expect(types.indexOf('SET_STRICT_MODE')).toBeGreaterThan(types.indexOf('UNLOCK'));
    const strictCall = requestsOfType(world.chrome, 'SET_STRICT_MODE')[0];
    expect(strictCall).toEqual({ type: 'SET_STRICT_MODE', strictMode: true });
    expect(world.chrome.sent.filter((message) => 'password' in message)).toEqual([
      { type: 'UNLOCK', password: PASSWORD },
    ]);
  });

  it('runs the mutation without prompting while the unlock session is active', async () => {
    const user = userEvent.setup();
    const world = renderProtectedFlow({ initiallyUnlocked: true });
    await expectAuthState('unlocked');

    await user.click(screen.getByRole('button', { name: 'Enable strict mode' }));

    await waitFor(() => expect(screen.getByLabelText('Outcome')).toHaveTextContent('success:true'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requestsOfType(world.chrome, 'UNLOCK')).toHaveLength(0);
    expect(world.setStrictCalls()).toBe(1);
  });

  it('does not run the mutation when the unlock prompt is cancelled', async () => {
    const user = userEvent.setup();
    const world = renderProtectedFlow();
    await expectAuthState('locked');

    await user.click(screen.getByRole('button', { name: 'Enable strict mode' }));
    const dialog = await screen.findByRole('dialog', { name: 'Administrator access' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.getByLabelText('Outcome')).toHaveTextContent('cancelled'));
    expect(world.setStrictCalls()).toBe(0);
    expect(requestsOfType(world.chrome, 'SET_STRICT_MODE')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays locked after a wrong password and proceeds after the right one', async () => {
    const user = userEvent.setup();
    const world = renderProtectedFlow();
    await expectAuthState('locked');

    await user.click(screen.getByRole('button', { name: 'Enable strict mode' }));
    let dialog = await screen.findByRole('dialog', { name: 'Administrator access' });

    await user.type(within(dialog).getByLabelText('Administrator password'), 'guess');
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));
    expect(
      await within(dialog).findByText('That password is incorrect. Please try again.'),
    ).toBeInTheDocument();
    expect(world.setStrictCalls()).toBe(0);
    expect(screen.getByLabelText('Outcome')).toHaveTextContent('idle');

    dialog = unlockDialog();
    await user.type(within(dialog).getByLabelText('Administrator password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));

    await waitFor(() => expect(screen.getByLabelText('Outcome')).toHaveTextContent('success:true'));
    expect(world.setStrictCalls()).toBe(1);
    expect(requestsOfType(world.chrome, 'UNLOCK')).toHaveLength(2);
  });

  it('re-prompts once when the unlock session expires mid-action', async () => {
    const user = userEvent.setup();
    const world = renderProtectedFlow({ firstStrictCallRequiresAuth: true });
    await expectAuthState('locked');

    await user.click(screen.getByRole('button', { name: 'Enable strict mode' }));
    let dialog = await screen.findByRole('dialog', { name: 'Administrator access' });
    await user.type(within(dialog).getByLabelText('Administrator password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));

    // First mutation attempt is rejected with AUTH_REQUIRED, so the prompt returns.
    await waitFor(() => expect(world.setStrictCalls()).toBe(1));
    dialog = await screen.findByRole('dialog', { name: 'Administrator access' });
    expect(screen.getByLabelText('Outcome')).toHaveTextContent('idle');

    await user.type(within(dialog).getByLabelText('Administrator password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: /Unlock settings/ }));

    await waitFor(() => expect(screen.getByLabelText('Outcome')).toHaveTextContent('success:true'));
    expect(world.setStrictCalls()).toBe(2);
    expect(requestsOfType(world.chrome, 'UNLOCK')).toHaveLength(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('reports non-auth failures from the protected action without re-prompting', async () => {
    const user = userEvent.setup();
    const world = renderProtectedFlow({ initiallyUnlocked: true });
    await expectAuthState('unlocked');
    world.chrome.runtime.sendMessage.mockImplementation(async (raw: { type: string }) => {
      if (raw.type === 'GET_STATE') return ok(world.snapshotRef.current);
      if (raw.type === 'SET_STRICT_MODE') {
        return fail('STORAGE_ERROR', 'FocusGuard could not save your settings.');
      }
      throw new Error(`Unexpected request ${raw.type}`);
    });

    await user.click(screen.getByRole('button', { name: 'Enable strict mode' }));

    await waitFor(() =>
      expect(screen.getByLabelText('Outcome')).toHaveTextContent(
        'error:FocusGuard could not save your settings.',
      ),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('FocusGuardApiError client behaviour', () => {
  it('surfaces runtime error codes, messages, and fields to callers', async () => {
    installChromeMock(() => fail('VALIDATION_ERROR', 'Domain is not allowed.', 'domain'));
    await expect(api.addWebsite({ domain: 'bad', category: 'other' })).rejects.toMatchObject({
      name: 'FocusGuardApiError',
      code: 'VALIDATION_ERROR',
      message: 'Domain is not allowed.',
      field: 'domain',
    });

    installChromeMock(() => ({ unexpected: true }));
    await expect(api.getState()).rejects.toBeInstanceOf(FocusGuardApiError);
    await expect(api.getState()).rejects.toMatchObject({ code: 'RUNTIME_ERROR' });
  });
});

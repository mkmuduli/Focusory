import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PlanTasksPage } from '../src/popup/pages/PlanTasksPage';
import { ExtensionProvider, useExtension } from '../src/hooks/ExtensionProvider';
import { ToastProvider } from '../src/hooks/ToastProvider';
import type { RequestMessage } from '../src/types/messages';
import { installChromeMock, makeSchedule, makeSnapshot, ok, requestsOfType } from './helpers/ui';

function ReadyPlanPage() {
  const { snapshot } = useExtension();
  return snapshot ? <PlanTasksPage /> : <p>Loading plan</p>;
}

describe('Plan Tasks', () => {
  it('creates a future task with an independent date-specific session occurrence', async () => {
    const session = makeSchedule({ id: 'learning-1', name: 'Learning', daysOfWeek: [4], startTime: '07:00', endTime: '10:00' });
    const chrome = installChromeMock((message: RequestMessage) => {
      if (message.type === 'GET_STATE') return ok(makeSnapshot({ onboardingComplete: true, schedules: [session], now: new Date('2026-03-11T12:00:00').getTime() }));
      if (message.type === 'CREATE_TASK') return ok({});
      return ok(undefined);
    });
    const user = userEvent.setup();
    render(<ExtensionProvider><ToastProvider><ReadyPlanPage /></ToastProvider></ExtensionProvider>);

    const dateInput = await screen.findByLabelText('Plan date');
    fireEvent.change(dateInput, { target: { value: '2026-03-12' } });
    await user.type(screen.getByPlaceholderText('What would you like to accomplish?'), 'Review Java collections');
    await user.selectOptions(screen.getByLabelText(/Session/), '2026-03-12::learning-1');
    await user.click(screen.getByRole('button', { name: 'Add to plan' }));

    await waitFor(() => expect(requestsOfType(chrome, 'CREATE_TASK')).toHaveLength(1));
    expect(requestsOfType(chrome, 'CREATE_TASK')[0]?.input).toMatchObject({
      title: 'Review Java collections', plannedDate: '2026-03-12',
      sessionId: '2026-03-12::learning-1', sessionLabel: 'Learning: 07:00 – 10:00',
    });
  });
});

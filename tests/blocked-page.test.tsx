import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BlockedPage } from '../src/blocked/BlockedPage';
import type { BlockedContext } from '../src/types';
import type { RequestMessage } from '../src/types/messages';
import {
  fail,
  installChromeMock,
  makeSchedule,
  makeTask,
  ok,
  requestsOfType,
  type ChromeMock,
} from './helpers/ui';

const ATTEMPTED_URL = 'https://www.youtube.com/watch?v=abc&t=10';
const ATTEMPTED_PATH = `/blocked.html?url=${ATTEMPTED_URL}`;

const BLOCKED_CONTEXT: BlockedContext = {
  blocked: true,
  domain: 'youtube.com',
  websiteName: 'YouTube',
  category: 'entertainment',
  mode: 'learning',
  reason: 'learning-schedule',
  isHoliday: false,
  scheduleName: 'Morning study',
  activeBreak: null,
  attemptId: 'attempt-1',
  theme: 'dark',
  hasPassword: true,
};

function installBlockedPageMock(
  context: BlockedContext = BLOCKED_CONTEXT,
  onRequest?: (message: RequestMessage) => unknown,
): ChromeMock {
  return installChromeMock((message) => {
    const custom = onRequest?.(message);
    if (custom !== undefined) return custom;
    switch (message.type) {
      case 'OPEN_BLOCKED_PAGE':
        return ok(context);
      case 'GET_STATE':
        return ok({ schedules: [makeSchedule()] });
      case 'CREATE_TASK': {
        const { input } = message;
        return ok(
          makeTask({
            id: 'task-created',
            title: input.title,
            description: input.description,
            website: input.website,
            originalUrl: input.originalUrl,
            category: input.category,
            priority: input.priority,
            reminderAt: input.reminderAt,
          }),
        );
      }
      default:
        throw new Error(`Unexpected request ${message.type}`);
    }
  });
}

describe('BlockedPage', () => {
  it('shows the required message, the attempted site, and no link back to it', async () => {
    window.history.replaceState({}, '', ATTEMPTED_PATH);
    const chrome = installBlockedPageMock();

    render(<BlockedPage />);

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: "Not right now. It's time to learn.",
    });
    expect(heading).toBeInTheDocument();
    expect(screen.getByText('www.youtube.com')).toBeInTheDocument();
    expect(screen.getByText('(YouTube)')).toBeInTheDocument();
    expect(screen.getByText('Site blocked')).toBeInTheDocument();
    expect(
      screen.getByText(/“Morning study” is in progress\. Sites you chose to restrict stay blocked/),
    ).toBeInTheDocument();

    // The blocked page must never offer a bypass link back to the site.
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    for (const anchor of document.querySelectorAll('a')) {
      expect(anchor.getAttribute('href') ?? '').not.toContain('youtube.com');
    }

    const [openCall] = requestsOfType(chrome, 'OPEN_BLOCKED_PAGE');
    expect(openCall).toMatchObject({ type: 'OPEN_BLOCKED_PAGE', url: ATTEMPTED_URL });
    expect(chrome.sent[0].type).toBe('OPEN_BLOCKED_PAGE');
  });

  it('keeps details optional and saves a quick capture without unlocking the site', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', ATTEMPTED_PATH);
    const chrome = installBlockedPageMock();

    render(<BlockedPage />);
    await screen.findByRole('heading', { level: 1, name: "Not right now. It's time to learn." });

    // The quick-entry field is the only required input.
    const titleInput = screen.getByLabelText('What did you want to do?');
    expect(titleInput).toHaveValue('');
    expect(screen.queryByLabelText(/^Details/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add details/ })).toHaveAttribute('aria-expanded', 'false');

    await user.type(titleInput, 'Check the new system design video');

    await user.click(screen.getByRole('button', { name: /Add details/ }));
    const details = screen.getByLabelText(/^Details/);
    expect(details).toBeVisible();
    expect(screen.getByRole('button', { name: /Hide details/ })).toHaveAttribute('aria-expanded', 'true');

    // Category defaults from the blocked site's category.
    expect(screen.getByLabelText('Category')).toHaveValue('entertainment');
    await user.selectOptions(screen.getByLabelText('Category'), 'learning');
    await user.type(details, 'Chapter 4 mentioned it — worth watching after the session.');
    await user.click(within(screen.getByRole('tablist', { name: 'Priority' })).getByRole('tab', { name: 'High' }));
    await user.click(screen.getByRole('button', { name: 'In 1 hour' }));

    const reminderInput = screen.getByLabelText(/^Remind me later/) as HTMLInputElement;
    expect(reminderInput.value).not.toBe('');
    const expectedReminderAt = new Date(reminderInput.value).toISOString();

    await user.click(screen.getByRole('button', { name: /Save to inbox/ }));

    expect(
      await screen.findByRole('heading', { name: 'Saved to your distraction inbox' }),
    ).toBeInTheDocument();

    const [createCall] = requestsOfType(chrome, 'CREATE_TASK');
    expect(createCall).toEqual({
      type: 'CREATE_TASK',
      input: {
        title: 'Check the new system design video',
        description: 'Chapter 4 mentioned it — worth watching after the session.',
        website: 'youtube.com',
        originalUrl: ATTEMPTED_URL,
        category: 'learning',
        priority: 'high',
        reminderAt: expectedReminderAt,
      },
    });

    // Saving captures the thought; the site stays blocked and no bypass appears.
    expect(
      screen.getByRole('heading', { level: 1, name: "Not right now. It's time to learn." }),
    ).toBeInTheDocument();
    expect(screen.getByText(/“Check the new system design video” is waiting for you/)).toBeInTheDocument();
    expect(screen.getByText(/YouTube stays blocked — nothing on this page opens it for you/)).toBeInTheDocument();
    expect(screen.getByText(/Reminder set for .* never opens the site for you/)).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);

    // Saving again is impossible once the capture is stored.
    expect(screen.queryByRole('button', { name: /Save to inbox/ })).not.toBeInTheDocument();
    expect(requestsOfType(chrome, 'CREATE_TASK')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /Open task inbox/ }));
    expect(chrome.tabsCreate).toHaveBeenCalledWith({
      url: 'chrome-extension://focusguard-test/index.html?view=tab#tasks',
    });
  });

  it('saves a bare quick entry with defaults when details are never opened', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', `/blocked.html?url=${encodeURIComponent(ATTEMPTED_URL)}`);
    const chrome = installBlockedPageMock();

    render(<BlockedPage />);
    await screen.findByRole('heading', { level: 1, name: "Not right now. It's time to learn." });

    await user.type(screen.getByLabelText('What did you want to do?'), 'Watch the keynote{Enter}');

    await screen.findByRole('heading', { name: 'Saved to your distraction inbox' });
    expect(requestsOfType(chrome, 'CREATE_TASK')[0]).toEqual({
      type: 'CREATE_TASK',
      input: {
        title: 'Watch the keynote',
        description: '',
        website: 'youtube.com',
        originalUrl: ATTEMPTED_URL,
        category: 'entertainment',
        priority: 'medium',
        reminderAt: null,
      },
    });
    expect(screen.queryByText(/Reminder set for/)).not.toBeInTheDocument();
  });

  it('requires a title and surfaces server errors without losing the form', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', ATTEMPTED_PATH);
    let failNext = false;
    const chrome = installBlockedPageMock(BLOCKED_CONTEXT, (message) => {
      if (message.type === 'CREATE_TASK' && failNext) {
        return fail('INTERNAL_ERROR', 'The task could not be saved. Please try again.');
      }
      return undefined;
    });

    render(<BlockedPage />);
    await screen.findByRole('heading', { level: 1, name: "Not right now. It's time to learn." });

    await user.click(screen.getByRole('button', { name: /Save to inbox/ }));
    expect(await screen.findByText('Write a few words about what you wanted to do.')).toBeInTheDocument();
    expect(requestsOfType(chrome, 'CREATE_TASK')).toHaveLength(0);

    const titleInput = screen.getByLabelText('What did you want to do?');
    await user.type(titleInput, 'Check a channel');
    expect(screen.queryByText('Write a few words about what you wanted to do.')).not.toBeInTheDocument();

    failNext = true;
    await user.click(screen.getByRole('button', { name: /Save to inbox/ }));
    expect(await screen.findByText('The task could not be saved. Please try again.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Saved to your distraction inbox' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('What did you want to do?')).toHaveValue('Check a channel');

    failNext = false;
    await user.click(screen.getByRole('button', { name: /Save to inbox/ }));
    expect(
      await screen.findByRole('heading', { name: 'Saved to your distraction inbox' }),
    ).toBeInTheDocument();
    expect(requestsOfType(chrome, 'CREATE_TASK')).toHaveLength(2);
  });

  it('offers a continue link only when the policy no longer blocks the site', async () => {
    window.history.replaceState({}, '', ATTEMPTED_PATH);
    installBlockedPageMock({
      ...BLOCKED_CONTEXT,
      blocked: false,
      mode: 'free',
      reason: 'free-relaxed',
      scheduleName: null,
      attemptId: null,
    });

    render(<BlockedPage />);

    expect(
      await screen.findByRole('heading', { name: 'This site isn’t restricted right now' }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Not right now. It's time to learn.")).not.toBeInTheDocument();
    const continueLink = screen.getByRole('link', { name: /Continue to www\.youtube\.com/ });
    expect(continueLink).toHaveAttribute('href', ATTEMPTED_URL);
    expect(screen.queryByLabelText('What did you want to do?')).not.toBeInTheDocument();
  });

  it('shows an error without a bypass link and recovers on retry', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', ATTEMPTED_PATH);
    let attempts = 0;
    const chrome = installChromeMock((message) => {
      if (message.type === 'OPEN_BLOCKED_PAGE') {
        attempts += 1;
        if (attempts === 1) return fail('INTERNAL_ERROR', 'The background service is waking up.');
        return ok(BLOCKED_CONTEXT);
      }
      if (message.type === 'GET_STATE') return ok({ schedules: [] });
      throw new Error(`Unexpected request ${message.type}`);
    });

    render(<BlockedPage />);

    expect(
      await screen.findByRole('heading', { name: 'We couldn’t load this page' }),
    ).toBeInTheDocument();
    expect(screen.getByText('The background service is waking up.')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByText("Not right now. It's time to learn.")).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Try again/ }));

    expect(
      await screen.findByRole('heading', { level: 1, name: "Not right now. It's time to learn." }),
    ).toBeInTheDocument();
    expect(requestsOfType(chrome, 'OPEN_BLOCKED_PAGE')).toHaveLength(2);
    expect(screen.queryByText('We couldn’t load this page')).not.toBeInTheDocument();
  });

  it('passes a null URL when opened without an attempted site', async () => {
    window.history.replaceState({}, '', '/blocked.html');
    const chrome = installBlockedPageMock({
      ...BLOCKED_CONTEXT,
      blocked: false,
      domain: null,
      websiteName: '',
      category: null,
      mode: 'free',
      reason: 'free-relaxed',
      scheduleName: null,
      attemptId: null,
    });

    render(<BlockedPage />);

    await screen.findByRole('heading', { name: 'This site isn’t restricted right now' });
    expect(requestsOfType(chrome, 'OPEN_BLOCKED_PAGE')[0]).toEqual({
      type: 'OPEN_BLOCKED_PAGE',
      url: null,
    });
    expect(screen.queryByRole('link', { name: /Continue to/ })).not.toBeInTheDocument();
  });

  it('applies the saved theme and explains the active block reason', async () => {
    window.history.replaceState({}, '', ATTEMPTED_PATH);
    installBlockedPageMock({
      ...BLOCKED_CONTEXT,
      theme: 'light',
      mode: 'free',
      reason: 'free-strict',
      scheduleName: null,
    });

    const view = render(<BlockedPage />);
    await screen.findByRole('heading', { level: 1, name: "Not right now. It's time to learn." });
    expect(document.documentElement).not.toHaveClass('dark');
    expect(
      screen.getByText(
        'Strict free-time mode is on, so your restricted sites stay blocked even outside scheduled sessions.',
      ),
    ).toBeInTheDocument();
    view.unmount();

    installBlockedPageMock({
      ...BLOCKED_CONTEXT,
      theme: 'dark',
      mode: 'job-search',
      reason: 'job-search-schedule',
      scheduleName: 'Job hunt',
    });
    render(<BlockedPage />);
    await screen.findByRole('heading', { level: 1, name: "Not right now. It's time to learn." });
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(
      screen.getByText(/“Job hunt” is a job-search window, so only job-search sites are open/),
    ).toBeInTheDocument();
  });
});

describe('BlockedPage attempted URL handling', () => {
  it('ignores a non-http(s) URL smuggled into the query string', async () => {
    window.history.replaceState({}, '', '/blocked.html?url=javascript:alert(1)');
    const chrome = installBlockedPageMock();

    render(<BlockedPage />);
    await screen.findByRole('heading', { level: 1, name: "Not right now. It's time to learn." });

    expect(requestsOfType(chrome, 'OPEN_BLOCKED_PAGE')[0]).toEqual({
      type: 'OPEN_BLOCKED_PAGE',
      url: null,
    });
    expect(screen.getByText(/You tried to open/)).toBeInTheDocument();
    expect(screen.getByText('YouTube')).toBeInTheDocument();
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });
});

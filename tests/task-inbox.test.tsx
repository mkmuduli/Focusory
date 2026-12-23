import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TaskInbox } from '../src/features/tasks/TaskInbox';
import { ExtensionProvider, useExtension } from '../src/hooks/ExtensionProvider';
import { ToastProvider } from '../src/hooks/ToastProvider';
import type { DistractionTask, TaskInput } from '../src/types';
import type { RequestMessage } from '../src/types/messages';
import {
  fail,
  installChromeMock,
  makeSnapshot,
  makeTask,
  ok,
  requestsOfType,
  type ChromeMock,
} from './helpers/ui';

function taskWorld(initialTasks: DistractionTask[]) {
  const clock = Date.now();
  const state = { tasks: initialTasks.map((task) => ({ ...task })) };
  let failNextComplete = false;

  let chrome!: ChromeMock;
  chrome = installChromeMock((message: RequestMessage) => {
    switch (message.type) {
      case 'GET_STATE':
        return ok(makeSnapshot({ onboardingComplete: true, tasks: state.tasks.map((task) => ({ ...task })) }));
      case 'COMPLETE_TASK': {
        if (failNextComplete) {
          failNextComplete = false;
          return fail('INTERNAL_ERROR', 'Could not complete the task.');
        }
        const task = state.tasks.find((item) => item.id === message.id);
        if (!task) return fail('NOT_FOUND', 'Task not found.');
        task.status = 'completed';
        task.completedAt = new Date().toISOString();
        return ok({ ...task });
      }
      case 'REOPEN_TASK': {
        const task = state.tasks.find((item) => item.id === message.id);
        if (!task) return fail('NOT_FOUND', 'Task not found.');
        task.status = 'pending';
        task.completedAt = null;
        return ok({ ...task });
      }
      case 'DELETE_TASK': {
        state.tasks = state.tasks.filter((item) => item.id !== message.id);
        return ok(undefined);
      }
      case 'UPDATE_TASK': {
        const task = state.tasks.find((item) => item.id === message.id);
        if (!task) return fail('NOT_FOUND', 'Task not found.');
        Object.assign(task, message.input, { updatedAt: new Date().toISOString() });
        return ok({ ...task });
      }
      case 'POSTPONE_TASK': {
        const task = state.tasks.find((item) => item.id === message.id);
        if (!task) return fail('NOT_FOUND', 'Task not found.');
        task.reminderAt = message.reminderAt;
        task.remindedAt = null;
        return ok({ ...task });
      }
      default:
        throw new Error(`Unexpected request ${message.type}`);
    }
  });

  return {
    chrome,
    tasks: () => state.tasks,
    failNextComplete: () => {
      failNextComplete = true;
    },
    createdAt: clock,
  };
}

function worldTasks(): DistractionTask[] {
  const now = Date.now();
  const hoursAgo = (hours: number) => new Date(now - hours * 60 * 60 * 1000).toISOString();
  return [
    makeTask({
      id: 'task-video',
      title: 'Watch the system design talk',
      description: 'Chapter 3 example',
      website: 'youtube.com',
      originalUrl: 'https://www.youtube.com/watch?v=abc123',
      category: 'entertainment',
      priority: 'medium',
      createdAt: hoursAgo(1),
      updatedAt: hoursAgo(1),
    }),
    makeTask({
      id: 'task-linkedin',
      title: 'Reply to recruiter on LinkedIn',
      description: '',
      website: 'linkedin.com',
      originalUrl: 'https://www.linkedin.com/messaging/',
      category: 'job-search',
      priority: 'high',
      createdAt: hoursAgo(2),
      updatedAt: hoursAgo(2),
    }),
    makeTask({
      id: 'task-done',
      title: 'Read about React 19',
      description: '',
      website: null,
      originalUrl: null,
      category: 'learning',
      priority: 'low',
      status: 'completed',
      completedAt: hoursAgo(3),
      createdAt: hoursAgo(5),
      updatedAt: hoursAgo(3),
    }),
  ];
}

/** Mirrors the app shell, which only mounts screens once a snapshot exists. */
function InboxGate() {
  const { snapshot, error } = useExtension();
  if (error) return <p role="alert">{error}</p>;
  if (!snapshot) return <p>Loading FocusGuard…</p>;
  return <TaskInbox />;
}

function renderInbox() {
  render(
    <ExtensionProvider>
      <ToastProvider>
        <InboxGate />
      </ToastProvider>
    </ExtensionProvider>,
  );
}

function rowFor(title: string): HTMLElement {
  const titleNode = screen.getByText(title);
  const row = titleNode.closest('li');
  if (!row) throw new Error(`No list item found for “${title}”`);
  return row;
}

describe('TaskInbox', () => {
  it('shows pending and completed totals, lists pending tasks, and explains reminders', async () => {
    const world = taskWorld(worldTasks());
    renderInbox();

    expect(await screen.findByText('Watch the system design talk')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Pending (2)' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Completed (1)' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByText('Reply to recruiter on LinkedIn')).toBeInTheDocument();

    // Completed tasks are hidden by default.
    expect(screen.queryByText('Read about React 19')).not.toBeInTheDocument();

    expect(
      screen.getByText(
        /Capturing a task never unlocks the site you were trying to visit\. Reminders notify you here and never open distracting websites automatically\./,
      ),
    ).toBeInTheDocument();

    // Viewing the inbox never triggers mutations.
    expect(requestsOfType(world.chrome, 'COMPLETE_TASK')).toHaveLength(0);
    expect(requestsOfType(world.chrome, 'DELETE_TASK')).toHaveLength(0);
  });

  it('filters by status and search, and resets an empty result', async () => {
    const user = userEvent.setup();
    taskWorld(worldTasks());
    renderInbox();
    await screen.findByText('Watch the system design talk');

    await user.click(screen.getByRole('tab', { name: 'Completed (1)' }));
    expect(screen.getByText('Read about React 19')).toBeInTheDocument();
    expect(screen.queryByText('Watch the system design talk')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'All' }));
    expect(screen.getByText('Read about React 19')).toBeInTheDocument();
    expect(screen.getByText('Watch the system design talk')).toBeInTheDocument();

    const search = screen.getByRole('searchbox', { name: 'Search tasks' });
    await user.type(search, 'linkedin');
    expect(screen.getByText('Reply to recruiter on LinkedIn')).toBeInTheDocument();
    expect(screen.queryByText('Watch the system design talk')).not.toBeInTheDocument();
    expect(screen.queryByText('Read about React 19')).not.toBeInTheDocument();

    // Searching notes as well as titles.
    await user.clear(search);
    await user.type(search, 'Chapter 3');
    expect(screen.getByText('Watch the system design talk')).toBeInTheDocument();
    expect(screen.queryByText('Reply to recruiter on LinkedIn')).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'nothing matches this');
    expect(screen.getByText('No tasks match')).toBeInTheDocument();
    expect(screen.queryByText('Watch the system design talk')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Reset search & filters/ }));
    expect(screen.getByText('Watch the system design talk')).toBeInTheDocument();
    expect(screen.getByText('Reply to recruiter on LinkedIn')).toBeInTheDocument();
    expect(screen.getByText('Read about React 19')).toBeInTheDocument();
    expect(search).toHaveValue('');
  });

  it('completes and reopens a task without asking for an administrator password', async () => {
    const user = userEvent.setup();
    const world = taskWorld(worldTasks());
    renderInbox();
    await screen.findByText('Watch the system design talk');

    await user.click(
      within(rowFor('Watch the system design talk')).getByRole('button', {
        name: 'Complete “Watch the system design talk”',
      }),
    );

    expect(await screen.findByText('Task completed. Nice work.')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Pending (1)' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('tab', { name: 'Completed (2)' })).toBeInTheDocument();
    expect(world.chrome.sent.some((message) => message.type === 'UNLOCK')).toBe(false);
    expect(requestsOfType(world.chrome, 'COMPLETE_TASK')).toEqual([
      { type: 'COMPLETE_TASK', id: 'task-video' },
    ]);
    await waitFor(() =>
      expect(screen.queryByText('Watch the system design talk')).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole('tab', { name: 'Completed (2)' }));
    const completedRow = rowFor('Watch the system design talk');
    const reopen = within(completedRow).getByRole('button', {
      name: 'Reopen “Watch the system design talk”',
    });
    expect(reopen).toHaveAttribute('aria-pressed', 'true');

    await user.click(reopen);
    expect(await screen.findByText('Task reopened.')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Completed (1)' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('tab', { name: 'Pending (2)' })).toBeInTheDocument();
    expect(requestsOfType(world.chrome, 'REOPEN_TASK')).toEqual([
      { type: 'REOPEN_TASK', id: 'task-video' },
    ]);
  });

  it('keeps the task pending and reports an error when completing fails', async () => {
    const user = userEvent.setup();
    const world = taskWorld(worldTasks());
    world.failNextComplete();
    renderInbox();
    await screen.findByText('Watch the system design talk');

    await user.click(
      within(rowFor('Watch the system design talk')).getByRole('button', {
        name: 'Complete “Watch the system design talk”',
      }),
    );

    expect(await screen.findByText('Could not complete the task.')).toBeInTheDocument();
    expect(screen.getByText('Watch the system design talk')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Pending (2)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Completed (1)' })).toBeInTheDocument();
    expect(screen.queryByText('Task completed. Nice work.')).not.toBeInTheDocument();
  });

  it('deletes a task only after confirmation', async () => {
    const user = userEvent.setup();
    const world = taskWorld(worldTasks());
    renderInbox();
    await screen.findByText('Watch the system design talk');

    await user.click(within(rowFor('Watch the system design talk')).getByRole('button', { name: /Delete/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete task?' });
    expect(within(dialog).getByText('Watch the system design talk')).toBeInTheDocument();
    expect(requestsOfType(world.chrome, 'DELETE_TASK')).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requestsOfType(world.chrome, 'DELETE_TASK')).toHaveLength(0);
    expect(screen.getByText('Watch the system design talk')).toBeInTheDocument();

    await user.click(within(rowFor('Watch the system design talk')).getByRole('button', { name: /Delete/ }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Delete task?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete task' }));

    expect(await screen.findByText('Task deleted.')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText('Watch the system design talk')).not.toBeInTheDocument(),
    );
    expect(requestsOfType(world.chrome, 'DELETE_TASK')).toEqual([
      { type: 'DELETE_TASK', id: 'task-video' },
    ]);
    expect(screen.getByRole('tab', { name: 'Pending (1)' })).toBeInTheDocument();
    expect(world.chrome.sent.some((message) => message.type === 'UNLOCK')).toBe(false);
  });

  it('edits a task and saves the trimmed fields without unlocking', async () => {
    const user = userEvent.setup();
    const world = taskWorld(worldTasks());
    renderInbox();
    await screen.findByText('Watch the system design talk');

    await user.click(within(rowFor('Watch the system design talk')).getByRole('button', { name: /Edit/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit task' });
    const titleInput = within(dialog).getByLabelText('What did you want to do?');
    expect(titleInput).toHaveValue('Watch the system design talk');

    await user.clear(titleInput);
    await user.type(titleInput, '  Watch the system design talk — part 2  ');
    await user.selectOptions(within(dialog).getByLabelText('Category'), 'learning');
    await user.click(
      within(within(dialog).getByRole('tablist', { name: 'Priority' })).getByRole('tab', { name: 'High' }),
    );
    await user.click(within(dialog).getByRole('button', { name: /Save changes/ }));

    expect(await screen.findByText('Task updated.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const expectedInput: TaskInput = {
      title: 'Watch the system design talk — part 2',
      description: 'Chapter 3 example',
      website: 'youtube.com',
      originalUrl: 'https://www.youtube.com/watch?v=abc123',
      category: 'learning',
      priority: 'high',
      reminderAt: null,
    };
    expect(requestsOfType(world.chrome, 'UPDATE_TASK')).toEqual([
      { type: 'UPDATE_TASK', id: 'task-video', input: expectedInput },
    ]);
    expect(screen.getByText('Watch the system design talk — part 2')).toBeInTheDocument();
    expect(world.chrome.sent.some((message) => message.type === 'UNLOCK')).toBe(false);
  });

  it('postpones a reminder using a quick choice and sends one notification time', async () => {
    const user = userEvent.setup();
    const world = taskWorld(worldTasks());
    renderInbox();
    await screen.findByText('Watch the system design talk');

    await user.click(
      within(rowFor('Watch the system design talk')).getByRole('button', { name: /Postpone/ }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Postpone reminder' });
    expect(within(dialog).getByText('No reminder is set yet.')).toBeInTheDocument();
    expect(within(dialog).getByText(/never open|one local notification/i)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'In 1 hour' }));
    const reminderInput = within(dialog).getByLabelText('New reminder') as HTMLInputElement;
    expect(reminderInput.value).not.toBe('');
    const expectedReminderAt = new Date(reminderInput.value).toISOString();

    await user.click(within(dialog).getByRole('button', { name: /^Postpone$/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requestsOfType(world.chrome, 'POSTPONE_TASK')).toEqual([
      { type: 'POSTPONE_TASK', id: 'task-video', reminderAt: expectedReminderAt },
    ]);
    expect(screen.getByText(/^Reminder moved to /)).toBeInTheDocument();
    expect(screen.getByText(/^Reminder · /)).toBeInTheDocument();
    // The original destination is never opened automatically.
    expect(world.chrome.tabsCreate).not.toHaveBeenCalled();
  });

  it('shows the empty state when nothing has been captured', async () => {
    taskWorld([]);
    renderInbox();

    expect(await screen.findByText('Your inbox is empty')).toBeInTheDocument();
    expect(
      screen.getByText(/When a restricted site stops you, write down what you wanted to do there\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Pending (0)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Completed (0)' })).toBeInTheDocument();
  });
});

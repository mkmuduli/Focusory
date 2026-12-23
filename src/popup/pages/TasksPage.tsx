import { TaskInbox } from '../../features/tasks/TaskInbox';
import { PageHeader } from './PageHeader';

export function TasksPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Task inbox"
        subtitle="Distractions captured at the blocking page, ready to handle on your terms."
      />
      <TaskInbox />
    </div>
  );
}

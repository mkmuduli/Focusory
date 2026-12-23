import type { PolicyResult } from '../types';
import { Badge, type BadgeTone } from './ui/Badge';
import { Icon, type IconName } from './ui/Icon';

export interface ModeVisual {
  label: string;
  shortLabel: string;
  tone: BadgeTone;
  icon: IconName;
  headline: string;
  support: string;
}

export function getModeVisual(policy: PolicyResult): ModeVisual {
  if (policy.isHoliday) {
    return {
      label: 'Holiday',
      shortLabel: 'Holiday',
      tone: 'blue',
      icon: 'sun',
      headline: 'Holiday mode',
      support: policy.holiday?.reason
        ? `Schedules are suspended today — ${policy.holiday.reason}. They resume automatically tomorrow.`
        : 'Schedules are suspended today. They resume automatically tomorrow.',
    };
  }
  switch (policy.mode) {
    case 'focus':
    case 'learning':
      return {
        label: policy.reason === 'pomodoro-focus' ? 'Focus Session' : policy.modeLabel ?? 'Focus Mode',
        shortLabel: policy.reason === 'pomodoro-focus' ? 'Focus' : policy.modeLabel ?? 'Focus',
        tone: 'green',
        icon: policy.reason === 'pomodoro-focus' ? 'timer' : 'book',
        headline: policy.activeSchedule?.name ?? policy.modeLabel ?? 'Focus Mode',
        support: 'Configured websites are blocked during this focus session.',
      };
    case 'job-search':
      return {
        label: policy.modeLabel ?? 'Job Search',
        shortLabel: policy.modeLabel ?? 'Job Search',
        tone: 'blue',
        icon: 'briefcase',
        headline: policy.activeSchedule?.name ?? 'Job search mode',
        support: 'Job-search sites are open. Other restricted categories stay blocked.',
      };
    case 'custom':
      return {
        label: policy.modeLabel ?? 'Session',
        shortLabel: policy.modeLabel ?? 'Session',
        tone: 'violet',
        icon: 'settings',
        headline: policy.activeSchedule?.name ?? policy.modeLabel ?? 'Session',
        support: 'This mode allows the selected categories and sites and blocks the rest.',
      };
    case 'break':
      return {
        label: 'Break mode',
        shortLabel: 'Break',
        tone: 'amber',
        icon: 'coffee',
        headline: 'Take a breath',
        support: 'Restrictions are paused until your break timer ends. They restore automatically.',
      };
    case 'free':
    default:
      return policy.reason === 'free-strict'
        ? {
            label: 'Free time · strict',
            shortLabel: 'Free · strict',
            tone: 'green',
            icon: 'shield',
            headline: 'Free time',
            support: 'Your free-time policy keeps configured restrictions active outside scheduled windows.',
          }
        : {
            label: 'Free time',
            shortLabel: 'Free',
            tone: 'slate',
            icon: 'clock',
            headline: 'Free time',
            support: 'No restrictions apply right now. Your next scheduled session will activate automatically.',
          };
  }
}

export function ModeBadge({ policy, className }: { policy: PolicyResult; className?: string }) {
  const visual = getModeVisual(policy);
  return (
    <Badge tone={visual.tone} className={className}>
      <Icon name={visual.icon} size={11} strokeWidth={2.1} />
      {visual.label}
    </Badge>
  );
}

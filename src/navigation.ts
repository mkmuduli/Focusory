import { useCallback, useEffect, useState } from 'react';
import type { IconName } from './components/ui/Icon';

export type SectionId =
  | 'dashboard'
  | 'websites'
  | 'schedules'
  | 'plan-tasks'
  | 'tasks'
  | 'breaks'
  | 'holidays'
  | 'analytics'
  | 'settings';

export interface NavSection {
  id: SectionId;
  label: string;
  shortLabel: string;
  icon: IconName;
  description: string;
}

export const NAV_SECTIONS: readonly NavSection[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Home',
    icon: 'dashboard',
    description: 'Your focus status at a glance',
  },
  {
    id: 'websites',
    label: 'Websites',
    shortLabel: 'Sites',
    icon: 'globe',
    description: 'Sites restricted during protected hours',
  },
  {
    id: 'schedules',
    label: 'Schedules',
    shortLabel: 'Schedule',
    icon: 'calendar',
    description: 'Recurring learning and job-search windows',
  },
  {
    id: 'tasks',
    label: 'Distraction Inbox',
    shortLabel: 'Inbox',
    icon: 'tasks',
    description: 'Distractions converted into an actionable inbox',
  },
  {
    id: 'plan-tasks',
    label: 'Plan Tasks',
    shortLabel: 'Plan Tasks',
    icon: 'tasks',
    description: 'Plan date-specific tasks for your focus sessions',
  },
  {
    id: 'breaks',
    label: 'Breaks',
    shortLabel: 'Breaks',
    icon: 'coffee',
    description: 'Short, limited pauses from restrictions',
  },
  {
    id: 'holidays',
    label: 'Holidays',
    shortLabel: 'Holidays',
    icon: 'sun',
    description: 'Planned days when schedules are suspended',
  },
  {
    id: 'analytics',
    label: 'Analytics',
    shortLabel: 'Analytics',
    icon: 'chart',
    description: 'Patterns, focus time, and productivity trends',
  },
  {
    id: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    icon: 'settings',
    description: 'Security, policies, and appearance',
  },
];

const SECTION_IDS = new Set<string>(NAV_SECTIONS.map((section) => section.id));

export function sectionFromHash(hash: string): SectionId {
  const cleaned = hash.replace(/^#\/?/, '').split(/[?/]/)[0] ?? '';
  return SECTION_IDS.has(cleaned) ? (cleaned as SectionId) : 'dashboard';
}

export function useHashRoute(): [SectionId, (next: SectionId) => void] {
  const [section, setSection] = useState<SectionId>(() =>
    typeof window === 'undefined' ? 'dashboard' : sectionFromHash(window.location.hash),
  );

  useEffect(() => {
    const onHashChange = () => setSection(sectionFromHash(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((next: SectionId) => {
    setSection(next);
    const nextHash = `#${next}`;
    if (window.location.hash !== nextHash) {
      window.location.hash = next;
    }
  }, []);

  return [section, navigate];
}

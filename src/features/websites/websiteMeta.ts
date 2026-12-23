import type { BadgeTone } from '../../components/ui/Badge';
import type { IconName } from '../../components/ui/Icon';
import type { WebsiteCategory } from '../../types';

export const WEBSITE_CATEGORY_TONES: Record<WebsiteCategory, BadgeTone> = {
  entertainment: 'amber',
  'social-media': 'violet',
  'job-search': 'blue',
  other: 'slate',
};

export const WEBSITE_CATEGORY_ICONS: Record<WebsiteCategory, IconName> = {
  entertainment: 'film',
  'social-media': 'user',
  'job-search': 'briefcase',
  other: 'globe',
};

export const WEBSITE_CATEGORY_AVATAR: Record<WebsiteCategory, string> = {
  entertainment:
    'bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300',
  'social-media':
    'bg-violet-100 text-violet-700 dark:bg-violet-400/10 dark:text-violet-300',
  'job-search': 'bg-sky-100 text-sky-700 dark:bg-sky-400/10 dark:text-sky-300',
  other: 'bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300',
};

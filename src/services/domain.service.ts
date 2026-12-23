import type {
  TaskCategory,
  TaskPriority,
  WebsiteCategory,
} from '../types';
import { FocusGuardError } from '../utils/id';

export const WEBSITE_CATEGORIES: readonly WebsiteCategory[] = [
  'entertainment',
  'social-media',
  'job-search',
  'other',
];

export const WEBSITE_CATEGORY_LABELS: Record<WebsiteCategory, string> = {
  entertainment: 'Entertainment',
  'social-media': 'Social Media',
  'job-search': 'Job Searching',
  other: 'Other',
};

export const TASK_CATEGORIES: readonly TaskCategory[] = [
  'job-search',
  'email',
  'learning',
  'personal',
  'entertainment',
  'other',
];

export const TASK_CATEGORY_LABELS: Record<TaskCategory, string> = {
  'job-search': 'Job Search',
  email: 'Email',
  learning: 'Learning',
  personal: 'Personal',
  entertainment: 'Entertainment',
  other: 'Other',
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export interface WebsiteSuggestion {
  domain: string;
  category: WebsiteCategory;
  label: string;
}

export const DEFAULT_WEBSITE_SUGGESTIONS: readonly WebsiteSuggestion[] = [
  { domain: 'youtube.com', category: 'entertainment', label: 'YouTube' },
  { domain: 'netflix.com', category: 'entertainment', label: 'Netflix' },
  { domain: 'primevideo.com', category: 'entertainment', label: 'Prime Video' },
  { domain: 'hotstar.com', category: 'entertainment', label: 'Hotstar' },
  { domain: 'instagram.com', category: 'social-media', label: 'Instagram' },
  { domain: 'facebook.com', category: 'social-media', label: 'Facebook' },
  { domain: 'reddit.com', category: 'social-media', label: 'Reddit' },
  { domain: 'x.com', category: 'social-media', label: 'X' },
  { domain: 'linkedin.com', category: 'job-search', label: 'LinkedIn' },
  { domain: 'naukri.com', category: 'job-search', label: 'Naukri' },
  { domain: 'indeed.com', category: 'job-search', label: 'Indeed' },
  { domain: 'glassdoor.com', category: 'job-search', label: 'Glassdoor' },
];

const KNOWN_SITE_LABELS: Record<string, string> = {
  'youtube.com': 'YouTube',
  'netflix.com': 'Netflix',
  'primevideo.com': 'Prime Video',
  'hotstar.com': 'Hotstar',
  'instagram.com': 'Instagram',
  'facebook.com': 'Facebook',
  'reddit.com': 'Reddit',
  'x.com': 'X',
  'twitter.com': 'X',
  'linkedin.com': 'LinkedIn',
  'naukri.com': 'Naukri',
  'indeed.com': 'Indeed',
  'glassdoor.com': 'Glassdoor',
  'gmail.com': 'Gmail',
  'mail.google.com': 'Gmail',
  'google.com': 'Google',
  'github.com': 'GitHub',
  'stackoverflow.com': 'Stack Overflow',
  'medium.com': 'Medium',
  'coursera.org': 'Coursera',
  'udemy.com': 'Udemy',
  'amazon.com': 'Amazon',
  'twitch.tv': 'Twitch',
  'tiktok.com': 'TikTok',
  'whatsapp.com': 'WhatsApp',
};

const COMMON_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'net.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.in',
  'net.in',
  'org.in',
  'gen.in',
  'firm.in',
  'ind.in',
  'ac.in',
  'edu.in',
  'res.in',
  'gov.in',
  'com.br',
  'net.br',
  'org.br',
  'gov.br',
  'co.jp',
  'ne.jp',
  'or.jp',
  'go.jp',
  'ac.jp',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'com.sg',
  'com.hk',
  'com.mx',
  'com.tr',
  'com.pk',
  'co.za',
  'co.nz',
  'com.my',
  'com.ph',
  'com.vn',
  'co.id',
  'co.kr',
  'com.tw',
  'com.ar',
  'com.co',
  'com.pe',
  'com.ng',
  'com.eg',
  'com.sa',
  'com.ua',
  'com.pl',
  'co.il',
  'co.th',
]);

const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function isIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const value = Number(part);
    return value >= 0 && value <= 255;
  });
}

/**
 * Normalizes user input (a domain or URL) into a base domain.
 * Strips scheme, path, port, a trailing dot, and common host prefixes
 * (www, m, mobile) when at least two labels remain.
 */
export function normalizeDomainInput(input: string): string {
  const raw = input.trim();
  if (!raw) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a website domain.', 'domain');
  }
  if (raw.length > 2048) {
    throw new FocusGuardError('VALIDATION_ERROR', 'That website address is too long.', 'domain');
  }
  if (raw.includes('*')) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      'Enter one specific domain. Wildcards are not supported.',
      'domain',
    );
  }

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid domain such as example.com.', 'domain');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new FocusGuardError('VALIDATION_ERROR', 'Only http and https websites can be blocked.', 'domain');
  }
  if (parsed.username || parsed.password) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a domain without a username or password.', 'domain');
  }

  let hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!hostname) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid domain such as example.com.', 'domain');
  }
  if (hostname.startsWith('[') || hostname.includes(':')) {
    throw new FocusGuardError('VALIDATION_ERROR', 'IPv6 addresses are not supported. Enter a domain name.', 'domain');
  }

  if (isIpv4(hostname)) return hostname;

  let labels = hostname.split('.');
  while (labels.length > 2 && ['www', 'm', 'mobile'].includes(labels[0] ?? '')) {
    labels = labels.slice(1);
  }
  hostname = labels.join('.');

  if (labels.length < 2) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a full domain such as example.com.', 'domain');
  }
  if (hostname.length > 253) {
    throw new FocusGuardError('VALIDATION_ERROR', 'That domain is too long.', 'domain');
  }
  if (!labels.every((label) => DOMAIN_LABEL_PATTERN.test(label))) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid domain such as example.com.', 'domain');
  }
  const tld = labels[labels.length - 1] ?? '';
  if (/^\d+$/.test(tld) || (tld.length < 2 && !tld.startsWith('xn--'))) {
    throw new FocusGuardError('VALIDATION_ERROR', 'Enter a valid domain with a real top-level domain.', 'domain');
  }
  if (COMMON_PUBLIC_SUFFIXES.has(hostname)) {
    throw new FocusGuardError(
      'VALIDATION_ERROR',
      'That is a public suffix. Enter a specific website instead.',
      'domain',
    );
  }
  return hostname;
}

/** Extracts a normalized hostname from an http(s) URL, or null. */
export function hostnameFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase().replace(/\.+$/, '') || null;
  } catch {
    return null;
  }
}

export function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** True when hostname is exactly domain or one of its subdomains. */
export function domainMatchesHost(domain: string, hostname: string): boolean {
  const normalizedHost = hostname.toLowerCase().replace(/\.+$/, '');
  return normalizedHost === domain || normalizedHost.endsWith(`.${domain}`);
}

/** Returns the longest (most specific) configured domain matching the hostname. */
export function findMostSpecificDomain<T extends { domain: string }>(
  hostname: string,
  candidates: readonly T[],
): T | null {
  let best: T | null = null;
  for (const candidate of candidates) {
    if (!domainMatchesHost(candidate.domain, hostname)) continue;
    if (!best || candidate.domain.length > best.domain.length) best = candidate;
  }
  return best;
}

/** Chrome match pattern used for optional host permissions. */
export function hostPermissionPatternForDomain(domain: string): string {
  if (isIpv4(domain)) return `*://${domain}/*`;
  return `*://*.${domain}/*`;
}

export function siteLabelForDomain(domain: string): string {
  const normalized = domain.toLowerCase();
  if (KNOWN_SITE_LABELS[normalized]) return KNOWN_SITE_LABELS[normalized];
  if (normalized.startsWith('www.')) {
    const withoutWww = normalized.slice(4);
    if (KNOWN_SITE_LABELS[withoutWww]) return KNOWN_SITE_LABELS[withoutWww];
  }
  return normalized;
}

export function defaultWebsiteCategory(domain: string): WebsiteCategory {
  const match = DEFAULT_WEBSITE_SUGGESTIONS.find(
    (suggestion) => suggestion.domain === domain || domainMatchesHost(suggestion.domain, domain),
  );
  return match?.category ?? 'other';
}

export function defaultTaskCategoryForWebsiteCategory(category: WebsiteCategory): TaskCategory {
  switch (category) {
    case 'job-search':
      return 'job-search';
    case 'entertainment':
      return 'entertainment';
    default:
      return 'other';
  }
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * RE2-compatible regex for a DNR rule. Matches http/https URLs whose host is
 * the domain itself or a subdomain of it, with an optional port and path.
 * It never matches lookalike domains such as "notexample.com" or
 * "example.com.evil.test". DNR's regexFilter is case-insensitive by default.
 */
export function buildDomainRegex(domain: string): string {
  const escaped = escapeRegex(domain);
  return `^https?://([a-z0-9-]+\\.)*${escaped}(?::\\d+)?(?:[/?#].*)?$`;
}

export function isHostnameBlockedByDomain(domain: string, hostname: string): boolean {
  try {
    return new RegExp(buildDomainRegex(domain), 'i').test(`https://${hostname}/`);
  } catch {
    return false;
  }
}

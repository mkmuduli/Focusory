import type { PolicyBlockedDomain } from '../types';
import {
  buildDomainRegex,
  hostPermissionPatternForDomain,
} from '../services/domain.service';
import type { DnrRule, RuntimeGateway } from './gateway';

/** Builds the extension blocking-page URL that carries the attempted URL. */
export function buildBlockedPageUrl(blockedPageBaseUrl: string, originalUrl: string): string {
  const separator = blockedPageBaseUrl.includes('?') ? '&' : '?';
  return `${blockedPageBaseUrl}${separator}url=${originalUrl}`;
}

/**
 * Extracts the attempted URL from the blocking page's own href. The URL is
 * deliberately not parsed with URLSearchParams because the original address
 * may contain its own "&" and "?" characters.
 */
export function parseAttemptedUrlFromBlockedPageHref(href: string): string | null {
  const marker = '?url=';
  const index = href.indexOf(marker);
  if (index === -1) return null;
  let raw = href.slice(index + marker.length);
  if (!raw) return null;
  // If a browser encoded the scheme portion, decode once; otherwise keep the URL intact.
  if (/^https?%3a/i.test(raw)) {
    try {
      raw = decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * Builds dynamic DNR redirect rules, one per domain. Only top-level navigations
 * are redirected; subresources are untouched so the browser never loads the
 * blocked document's assets. regexSubstitution appends the original URL as the
 * `url` parameter of the extension-owned blocking page.
 */
export function buildDnrRules(
  blockedDomains: readonly PolicyBlockedDomain[],
  blockedPageUrl: string,
): DnrRule[] {
  const uniqueDomains = [...new Set(blockedDomains.map((entry) => entry.domain))].sort((a, b) =>
    a.localeCompare(b),
  );
  return uniqueDomains.map((domain, index) => ({
    id: index + 1,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: {
        regexSubstitution: `${blockedPageUrl}?url=\\0`,
      },
    },
    condition: {
      regexFilter: buildDomainRegex(domain),
      resourceTypes: ['main_frame'],
    },
  }));
}

export function dnrRulesEqual(existing: readonly DnrRule[], desired: readonly DnrRule[]): boolean {
  if (existing.length !== desired.length) return false;
  const sortedExisting = [...existing].sort((a, b) => a.id - b.id);
  const sortedDesired = [...desired].sort((a, b) => a.id - b.id);
  for (let index = 0; index < sortedDesired.length; index += 1) {
    const a = sortedExisting[index];
    const b = sortedDesired[index];
    if (!a || !b) return false;
    if (
      a.id !== b.id ||
      a.priority !== b.priority ||
      a.action?.type !== b.action.type ||
      a.action?.redirect?.regexSubstitution !== b.action.redirect.regexSubstitution ||
      a.condition?.regexFilter !== b.condition.regexFilter ||
      a.condition?.resourceTypes?.length !== 1 ||
      a.condition?.resourceTypes?.[0] !== 'main_frame'
    ) {
      return false;
    }
  }
  return true;
}

export interface RuleSyncResult {
  enforcedDomains: string[];
  skippedDomains: string[];
}

/**
 * Reconciles the browser's dynamic rules with the effective policy. Domains
 * without granted host permissions cannot be redirected by DNR and are skipped
 * (and reported so the UI can ask the user to restore access).
 */
export async function syncDynamicRules(
  gateway: RuntimeGateway,
  blockedDomains: readonly PolicyBlockedDomain[],
): Promise<RuleSyncResult> {
  const unique = [...new Map(blockedDomains.map((entry) => [entry.domain, entry])).values()];
  const permissionChecks = await Promise.all(
    unique.map(async (entry) => ({
      entry,
      granted: await gateway.containsPermissions([hostPermissionPatternForDomain(entry.domain)]),
    })),
  );
  const enforcedDomains = permissionChecks.filter((item) => item.granted).map((item) => item.entry.domain);
  const skippedDomains = permissionChecks.filter((item) => !item.granted).map((item) => item.entry.domain);

  const desired = buildDnrRules(
    permissionChecks.filter((item) => item.granted).map((item) => item.entry),
    gateway.getExtensionUrl('blocked.html'),
  );
  const existing = await gateway.getDynamicRules();
  if (!dnrRulesEqual(existing, desired)) {
    await gateway.updateDynamicRules({
      removeRuleIds: existing.map((rule) => rule.id),
      addRules: desired,
    });
  }
  return { enforcedDomains, skippedDomains };
}

import type { PolicyBlockedDomain } from '../types';
import { findMostSpecificDomain, hostnameFromUrl } from '../services/domain.service';
import type { RuntimeGateway } from './gateway';
import { buildBlockedPageUrl } from './rule-manager';

/** Finds the configured blocked domain matching an http(s) URL. */
export function findBlockedRuleForUrl(
  url: string,
  blockedDomains: readonly PolicyBlockedDomain[],
): PolicyBlockedDomain | null {
  const hostname = hostnameFromUrl(url);
  if (!hostname) return null;
  return findMostSpecificDomain(hostname, blockedDomains);
}

/**
 * Redirects already-open tabs that point at newly blocked domains. DNR only
 * evaluates new requests, so this closes the gap when a learning session
 * starts or a break/holiday ends while distracting tabs are already open.
 * Tabs for unrelated sites are never inspected beyond the URL Chrome exposes
 * under the granted per-site host permissions.
 */
export async function enforceOpenTabs(
  gateway: RuntimeGateway,
  blockedDomains: readonly PolicyBlockedDomain[],
): Promise<number[]> {
  if (blockedDomains.length === 0) return [];
  let tabs;
  try {
    tabs = await gateway.listTabs();
  } catch {
    return [];
  }
  const blockedPageUrl = gateway.getExtensionUrl('blocked.html');
  const redirectedTabIds: number[] = [];

  for (const tab of tabs) {
    if (!tab.url) continue;
    const match = findBlockedRuleForUrl(tab.url, blockedDomains);
    if (!match) continue;
    try {
      await gateway.updateTab(tab.id, buildBlockedPageUrl(blockedPageUrl, tab.url));
      redirectedTabIds.push(tab.id);
    } catch {
      // The tab may have closed or navigated away between query and update.
    }
  }
  return redirectedTabIds;
}

/** Fast pre-filter used by webNavigation listeners to avoid work on unrelated sites. */
export function urlMatchesAnyConfiguredDomain(
  url: string,
  domains: readonly { domain: string }[],
): boolean {
  const hostname = hostnameFromUrl(url);
  if (!hostname) return false;
  return findMostSpecificDomain(hostname, domains) !== null;
}

import { hostPermissionPatternForDomain } from './domain.service';

export function originPatternsForDomains(domains: readonly string[]): string[] {
  return [...new Set(domains.map((domain) => hostPermissionPatternForDomain(domain)))];
}

/**
 * Requests optional host access for configured websites. This MUST be called
 * directly from a user gesture (a click or form submission handler) because
 * Chromium only shows optional-permission prompts during user activation.
 */
export async function requestHostAccessForDomains(domains: readonly string[]): Promise<boolean> {
  const origins = originPatternsForDomains(domains);
  if (origins.length === 0) return true;
  try {
    return await chrome.permissions.request({ origins });
  } catch {
    return false;
  }
}

export async function hasHostAccessForDomain(domain: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [hostPermissionPatternForDomain(domain)] });
  } catch {
    return false;
  }
}

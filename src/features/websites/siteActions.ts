import { normalizeDomainInput } from '../../services/domain.service';
import { api } from '../../services/messaging.service';
import { requestHostAccessForDomains } from '../../services/permissions.service';
import type { WebsiteInput, WebsiteRule } from '../../types';

export type AddWebsitesResult =
  | { status: 'added'; added: WebsiteRule[] }
  | { status: 'permission-denied' };

/**
 * Adds websites to FocusGuard. Validation/normalization and the optional
 * host-permission request happen synchronously inside the caller's user
 * gesture, because Chromium only shows permission prompts during user
 * activation. Nothing is written until browser access is granted.
 */
export async function requestAccessAndAddWebsites(
  items: readonly WebsiteInput[],
): Promise<AddWebsitesResult> {
  const normalized = items.map((item) => ({
    domain: normalizeDomainInput(item.domain),
    category: item.category,
  }));
  const unique = [...new Map(normalized.map((item) => [item.domain, item])).values()];
  if (unique.length === 0) return { status: 'added', added: [] };

  const granted = await requestHostAccessForDomains(unique.map((item) => item.domain));
  if (!granted) return { status: 'permission-denied' };

  const added = await api.addWebsites(unique);
  return { status: 'added', added };
}

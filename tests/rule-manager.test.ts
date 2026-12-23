import { describe, expect, it, vi } from 'vitest';
import {
  buildBlockedPageUrl,
  buildDnrRules,
  dnrRulesEqual,
  parseAttemptedUrlFromBlockedPageHref,
  syncDynamicRules,
} from '../src/background/rule-manager';
import { buildDomainRegex } from '../src/services/domain.service';
import type { PolicyBlockedDomain } from '../src/types';
import { FakeGateway } from './helpers/fake-gateway';

const BLOCKED_PAGE = 'chrome-extension://focusguard-test/blocked.html';
const clock = { now: Date.UTC(2026, 2, 10, 13, 0, 0) };

function blocked(domain: string, category: PolicyBlockedDomain['category'] = 'entertainment'): PolicyBlockedDomain {
  return { websiteId: `w-${domain}`, domain, category };
}

describe('blocked page URL helpers', () => {
  it('encodes the attempted URL as the raw value after ?url=', () => {
    const original = 'https://www.youtube.com/watch?v=abc&t=10#comments';
    const blockedUrl = buildBlockedPageUrl(BLOCKED_PAGE, original);
    expect(blockedUrl).toBe(`${BLOCKED_PAGE}?url=${original}`);
    expect(parseAttemptedUrlFromBlockedPageHref(blockedUrl)).toBe(original);
  });

  it('preserves & and ? characters in the attempted URL', () => {
    const original = 'https://example.com/search?q=a&b=c?d=e';
    const href = `${BLOCKED_PAGE}?url=${original}`;
    expect(parseAttemptedUrlFromBlockedPageHref(href)).toBe(original);
  });

  it('decodes a URL whose scheme was percent-encoded and rejects non-http(s) values', () => {
    expect(
      parseAttemptedUrlFromBlockedPageHref(
        `${BLOCKED_PAGE}?url=${encodeURIComponent('https://www.youtube.com/watch?v=abc&t=10')}`,
      ),
    ).toBe('https://www.youtube.com/watch?v=abc&t=10');
    expect(parseAttemptedUrlFromBlockedPageHref(BLOCKED_PAGE)).toBeNull();
    expect(parseAttemptedUrlFromBlockedPageHref(`${BLOCKED_PAGE}?url=`)).toBeNull();
    expect(parseAttemptedUrlFromBlockedPageHref(`${BLOCKED_PAGE}?url=javascript:alert(1)`)).toBeNull();
    expect(parseAttemptedUrlFromBlockedPageHref(`${BLOCKED_PAGE}?url=chrome://settings`)).toBeNull();
    expect(parseAttemptedUrlFromBlockedPageHref(`${BLOCKED_PAGE}?url=not a url`)).toBeNull();
    expect(parseAttemptedUrlFromBlockedPageHref(`${BLOCKED_PAGE}?url=https%3a%2f%2f%ZZ`)).toBeNull();
  });
});

describe('buildDnrRules', () => {
  it('creates one main_frame redirect rule per unique domain with a regex matching subdomains', () => {
    const rules = buildDnrRules([blocked('youtube.com'), blocked('instagram.com'), blocked('youtube.com')], BLOCKED_PAGE);
    expect(rules).toHaveLength(2);
    expect(rules.map((rule) => rule.id)).toEqual([1, 2]);
    expect(rules.map((rule) => rule.condition.regexFilter)).toEqual([
      buildDomainRegex('instagram.com'),
      buildDomainRegex('youtube.com'),
    ]);
    for (const rule of rules) {
      expect(rule.priority).toBe(1);
      expect(rule.action).toEqual({
        type: 'redirect',
        redirect: { regexSubstitution: `${BLOCKED_PAGE}?url=\\0` },
      });
      expect(rule.condition.resourceTypes).toEqual(['main_frame']);
    }
    expect(new RegExp(rules[1]!.condition.regexFilter, 'i').test('https://www.youtube.com/watch?v=1')).toBe(true);
  });

  it('produces an empty rule list when nothing is blocked', () => {
    expect(buildDnrRules([], BLOCKED_PAGE)).toEqual([]);
  });

  it('dnrRulesEqual compares rules independent of order', () => {
    const a = buildDnrRules([blocked('youtube.com'), blocked('instagram.com')], BLOCKED_PAGE);
    const b = [...a].reverse();
    expect(dnrRulesEqual(a, b)).toBe(true);
    expect(dnrRulesEqual(a, a.slice(0, 1))).toBe(false);
    const changed = buildDnrRules([blocked('youtube.com')], `${BLOCKED_PAGE}?v=2`);
    expect(dnrRulesEqual(a.slice(0, 1), changed)).toBe(false);
  });
});

describe('syncDynamicRules', () => {
  it('only installs rules for domains with granted host permissions and reports skipped ones', async () => {
    const gateway = new FakeGateway(clock);
    gateway.grantDomain('youtube.com');
    const result = await syncDynamicRules(gateway, [blocked('youtube.com'), blocked('instagram.com')]);
    expect(result).toEqual({ enforcedDomains: ['youtube.com'], skippedDomains: ['instagram.com'] });
    expect(gateway.rules).toHaveLength(1);
    expect(gateway.rules[0]?.condition.regexFilter).toBe(buildDomainRegex('youtube.com'));
    expect(gateway.rules[0]?.action.redirect.regexSubstitution).toBe(
      'chrome-extension://focusguard-test/blocked.html?url=\\0',
    );
  });

  it('does not rewrite rules when the desired rules are unchanged', async () => {
    const gateway = new FakeGateway(clock);
    gateway.grantDomain('youtube.com');
    gateway.grantDomain('instagram.com');
    await syncDynamicRules(gateway, [blocked('youtube.com'), blocked('instagram.com')]);
    expect(gateway.ruleUpdateCalls).toBe(1);

    const updateSpy = vi.spyOn(gateway, 'updateDynamicRules');
    await syncDynamicRules(gateway, [blocked('youtube.com'), blocked('instagram.com')]);
    expect(updateSpy).not.toHaveBeenCalled();

    // Removing a domain rewrites only the necessary rules.
    await syncDynamicRules(gateway, [blocked('instagram.com')]);
    expect(gateway.ruleUpdateCalls).toBe(2);
    expect(gateway.rules).toHaveLength(1);
    expect(gateway.rules[0]?.condition.regexFilter).toBe(buildDomainRegex('instagram.com'));
  });

  it('removes all rules when nothing is blocked or permissions are missing', async () => {
    const gateway = new FakeGateway(clock);
    gateway.grantDomain('youtube.com');
    await syncDynamicRules(gateway, [blocked('youtube.com')]);
    expect(gateway.rules).toHaveLength(1);

    const disabled = await syncDynamicRules(gateway, []);
    expect(disabled).toEqual({ enforcedDomains: [], skippedDomains: [] });
    expect(gateway.rules).toEqual([]);

    const noPermission = await syncDynamicRules(gateway, [blocked('instagram.com')]);
    expect(noPermission.skippedDomains).toEqual(['instagram.com']);
    expect(gateway.rules).toEqual([]);
  });
});

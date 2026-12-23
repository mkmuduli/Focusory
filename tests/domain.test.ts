import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WEBSITE_SUGGESTIONS,
  buildDomainRegex,
  defaultTaskCategoryForWebsiteCategory,
  defaultWebsiteCategory,
  domainMatchesHost,
  findMostSpecificDomain,
  hostPermissionPatternForDomain,
  hostnameFromUrl,
  isHostnameBlockedByDomain,
  isIpv4,
  normalizeDomainInput,
  siteLabelForDomain,
} from '../src/services/domain.service';
import { FocusGuardError } from '../src/utils/id';

describe('default website suggestions', () => {
  it('includes the required entertainment, social, and job-search sites', () => {
    const byCategory = (category: string) =>
      DEFAULT_WEBSITE_SUGGESTIONS.filter((site) => site.category === category).map((site) => site.domain);

    expect(byCategory('entertainment')).toEqual(
      expect.arrayContaining(['youtube.com', 'netflix.com', 'primevideo.com', 'hotstar.com']),
    );
    expect(byCategory('social-media')).toEqual(
      expect.arrayContaining(['instagram.com', 'facebook.com', 'reddit.com', 'x.com']),
    );
    expect(byCategory('job-search')).toEqual(
      expect.arrayContaining(['linkedin.com', 'naukri.com', 'indeed.com', 'glassdoor.com']),
    );
  });
});

describe('normalizeDomainInput', () => {
  it.each([
    ['https://www.YouTube.com/watch?v=1', 'youtube.com'],
    ['http://m.instagram.com/reels/', 'instagram.com'],
    ['mobile.twitter.com', 'twitter.com'],
    ['sub.example.co.uk/path?x=1', 'sub.example.co.uk'],
    ['  WWW.Example.COM.:443  ', 'example.com'],
    ['example.com', 'example.com'],
    ['notexample.com', 'notexample.com'],
    ['http://192.168.1.10:8080/admin', '192.168.1.10'],
    ['https://www.www.example.org', 'example.org'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeDomainInput(input)).toBe(expected);
  });

  it.each([
    ['*.youtube.com', /wildcard/i],
    ['https://user:pass@example.com', /username or password/i],
    ['ftp://example.com', /http and https/i],
    ['http://[::1]/', /IPv6/i],
    ['localhost', /full domain/i],
    ['co.uk', /public suffix/i],
    ['com', /full domain|public suffix/i],
    ['', /Enter a website domain/i],
    ['https://example.com:99999', /valid domain/i],
    ['bad_label.example.com', /valid domain/i],
    ['example.123', /valid domain|real top-level domain/i],
  ])('rejects invalid input %j', (input, messagePattern) => {
    try {
      normalizeDomainInput(input);
      throw new Error(`Expected ${input} to be rejected`);
    } catch (error) {
      expect(error).toBeInstanceOf(FocusGuardError);
      const fg = error as FocusGuardError;
      expect(fg.code).toBe('VALIDATION_ERROR');
      expect(fg.message).toMatch(messagePattern);
    }
  });
});

describe('host and domain matching', () => {
  it('extracts normalized hostnames only from http(s) URLs', () => {
    expect(hostnameFromUrl('https://WWW.YouTube.com:443/watch')).toBe('www.youtube.com');
    expect(hostnameFromUrl('http://example.com.')).toBe('example.com');
    expect(hostnameFromUrl('chrome://extensions')).toBeNull();
    expect(hostnameFromUrl('not a url')).toBeNull();
  });

  it('matches exact domains and subdomains but never lookalikes', () => {
    expect(domainMatchesHost('youtube.com', 'youtube.com')).toBe(true);
    expect(domainMatchesHost('youtube.com', 'www.youtube.com')).toBe(true);
    expect(domainMatchesHost('youtube.com', 'm.youtube.com')).toBe(true);
    expect(domainMatchesHost('youtube.com', 'notyoutube.com')).toBe(false);
    expect(domainMatchesHost('youtube.com', 'youtube.com.evil.test')).toBe(false);
    expect(domainMatchesHost('youtube.com', 'youtube.co')).toBe(false);
  });

  it('prefers the most specific configured domain', () => {
    const candidates = [
      { domain: 'example.com', id: 'a' },
      { domain: 'mail.example.com', id: 'b' },
      { domain: 'other.org', id: 'c' },
    ];
    expect(findMostSpecificDomain('mail.example.com', candidates)?.id).toBe('b');
    expect(findMostSpecificDomain('news.example.com', candidates)?.id).toBe('a');
    expect(findMostSpecificDomain('unrelated.net', candidates)).toBeNull();
  });

  it('builds host permission patterns and labels', () => {
    expect(hostPermissionPatternForDomain('youtube.com')).toBe('*://*.youtube.com/*');
    expect(hostPermissionPatternForDomain('192.168.1.10')).toBe('*://192.168.1.10/*');
    expect(isIpv4('192.168.1.10')).toBe(true);
    expect(isIpv4('999.1.1.1')).toBe(false);
    expect(siteLabelForDomain('youtube.com')).toBe('YouTube');
    expect(siteLabelForDomain('unknown.example')).toBe('unknown.example');
  });

  it('maps default categories for suggestions and captured tasks', () => {
    expect(defaultWebsiteCategory('www.youtube.com')).toBe('entertainment');
    expect(defaultWebsiteCategory('linkedin.com')).toBe('job-search');
    expect(defaultWebsiteCategory('example.org')).toBe('other');
    expect(defaultTaskCategoryForWebsiteCategory('job-search')).toBe('job-search');
    expect(defaultTaskCategoryForWebsiteCategory('entertainment')).toBe('entertainment');
    expect(defaultTaskCategoryForWebsiteCategory('social-media')).toBe('other');
  });
});

describe('buildDomainRegex', () => {
  const regexFor = (domain: string) => new RegExp(buildDomainRegex(domain), 'i');

  it('matches the domain, subdomains, ports, and paths over http(s)', () => {
    const regex = regexFor('youtube.com');
    expect(regex.test('https://youtube.com/')).toBe(true);
    expect(regex.test('http://www.youtube.com/watch?v=1&t=2')).toBe(true);
    expect(regex.test('https://m.youtube.com:8443/shorts/abc')).toBe(true);
    expect(regex.test('HTTPS://WWW.YOUTUBE.COM/')).toBe(true);
  });

  it('does not match lookalike hosts or query-string tricks', () => {
    const regex = regexFor('youtube.com');
    expect(regex.test('https://notyoutube.com/')).toBe(false);
    expect(regex.test('https://youtube.com.evil.test/')).toBe(false);
    expect(regex.test('https://evil.test/?next=https://youtube.com')).toBe(false);
    expect(regex.test('https://youtube.co/')).toBe(false);
    expect(regex.test('ftp://youtube.com/')).toBe(false);
  });

  it('matches IPv4 rules exactly', () => {
    const regex = regexFor('192.168.1.10');
    expect(regex.test('http://192.168.1.10/admin')).toBe(true);
    expect(regex.test('http://192.168.1.10:8080/')).toBe(true);
    expect(regex.test('http://192.168.1.100/admin')).toBe(false);
    expect(regex.test('http://192.168.1.10.evil.test/')).toBe(false);
  });

  it('agrees with isHostnameBlockedByDomain', () => {
    expect(isHostnameBlockedByDomain('youtube.com', 'www.youtube.com')).toBe(true);
    expect(isHostnameBlockedByDomain('youtube.com', 'notyoutube.com')).toBe(false);
  });
});

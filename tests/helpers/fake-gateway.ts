import type {
  AlarmCreateInfo,
  AlarmInfo,
  BrowserNotificationOptions,
  BrowserTab,
  DnrRule,
  RuntimeGateway,
} from '../../src/background/gateway';

/**
 * In-memory RuntimeGateway used by runtime tests. It models the subset of
 * browser behaviour FocusGuard relies on (storage, dynamic rules, alarms,
 * optional host permissions, notifications, tabs) without a real browser.
 */
export class FakeGateway implements RuntimeGateway {
  readonly local = new Map<string, unknown>();
  readonly session = new Map<string, unknown>();
  rules: DnrRule[] = [];
  readonly alarms = new Map<string, AlarmInfo>();
  readonly permissions = new Set<string>();
  readonly notifications = new Map<string, BrowserNotificationOptions>();
  readonly clearedNotifications: string[] = [];
  tabs: BrowserTab[] = [];
  readonly openedTabs: string[] = [];
  badge = { text: '', color: '', title: '' };
  broadcasts = 0;
  ruleUpdateCalls = 0;
  sessionAvailable = true;

  constructor(private readonly clock: { now: number }) {}

  grantDomain(domain: string): void {
    const pattern = /^\d+\.\d+\.\d+\.\d+$/.test(domain)
      ? `*://${domain}/*`
      : `*://*.${domain}/*`;
    this.permissions.add(pattern);
  }

  revokeDomain(domain: string): void {
    const pattern = /^\d+\.\d+\.\d+\.\d+$/.test(domain)
      ? `*://${domain}/*`
      : `*://*.${domain}/*`;
    this.permissions.delete(pattern);
  }

  snapshotLocal<T>(key: string): T {
    return structuredClone(this.local.get(key)) as T;
  }

  async getLocal(key: string): Promise<unknown> {
    const value = this.local.get(key);
    return value === undefined ? undefined : structuredClone(value);
  }

  async setLocal(key: string, value: unknown): Promise<void> {
    this.local.set(key, structuredClone(value));
  }

  async getSession(key: string): Promise<unknown> {
    if (!this.sessionAvailable) throw new Error('storage.session unavailable');
    const value = this.session.get(key);
    return value === undefined ? undefined : structuredClone(value);
  }

  async setSession(key: string, value: unknown): Promise<void> {
    if (!this.sessionAvailable) throw new Error('storage.session unavailable');
    this.session.set(key, structuredClone(value));
  }

  async removeSession(key: string): Promise<void> {
    if (!this.sessionAvailable) throw new Error('storage.session unavailable');
    this.session.delete(key);
  }

  async getDynamicRules(): Promise<DnrRule[]> {
    return structuredClone(this.rules);
  }

  async updateDynamicRules(options: { removeRuleIds: number[]; addRules: DnrRule[] }): Promise<void> {
    this.ruleUpdateCalls += 1;
    const remove = new Set(options.removeRuleIds);
    this.rules = [...this.rules.filter((rule) => !remove.has(rule.id)), ...structuredClone(options.addRules)];
  }

  async createAlarm(name: string, info: AlarmCreateInfo): Promise<void> {
    const scheduledTime =
      info.when ?? this.clock.now + (info.delayInMinutes ?? info.periodInMinutes ?? 0) * 60_000;
    this.alarms.set(name, { name, scheduledTime });
  }

  async clearAlarm(name: string): Promise<void> {
    this.alarms.delete(name);
  }

  async getAlarm(name: string): Promise<AlarmInfo | undefined> {
    const alarm = this.alarms.get(name);
    return alarm ? { ...alarm } : undefined;
  }

  async containsPermissions(origins: string[]): Promise<boolean> {
    return origins.every((origin) => this.permissions.has(origin));
  }

  async removePermissions(origins: string[]): Promise<boolean> {
    for (const origin of origins) this.permissions.delete(origin);
    return true;
  }

  async createNotification(id: string, options: BrowserNotificationOptions): Promise<void> {
    this.notifications.set(id, { ...options });
  }

  async clearNotification(id: string): Promise<void> {
    this.notifications.delete(id);
    this.clearedNotifications.push(id);
  }

  async listTabs(): Promise<BrowserTab[]> {
    return this.tabs.map((tab) => ({ ...tab }));
  }

  async updateTab(tabId: number, url: string): Promise<void> {
    const tab = this.tabs.find((entry) => entry.id === tabId);
    if (tab) tab.url = url;
  }

  async openTab(url: string): Promise<void> {
    this.openedTabs.push(url);
  }

  getExtensionUrl(path: string): string {
    return `chrome-extension://focusguard-test/${path}`;
  }

  async setBadge(text: string, color: string, title: string): Promise<void> {
    this.badge = { text, color, title };
  }

  async broadcast(): Promise<void> {
    this.broadcasts += 1;
  }
}

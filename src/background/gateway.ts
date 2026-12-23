export interface DnrRule {
  id: number;
  priority: number;
  action: {
    type: 'redirect';
    redirect: { regexSubstitution: string };
  };
  condition: {
    regexFilter: string;
    resourceTypes: ['main_frame'];
  };
}

export interface AlarmCreateInfo {
  when?: number;
  delayInMinutes?: number;
  periodInMinutes?: number;
}

export interface AlarmInfo {
  name: string;
  scheduledTime: number;
}

export interface BrowserNotificationOptions {
  title: string;
  message: string;
  iconUrl?: string;
  contextMessage?: string;
  priority?: number;
  requireInteraction?: boolean;
}

export interface BrowserTab {
  id: number;
  url?: string;
}

export interface RuntimeGateway {
  getLocal(key: string): Promise<unknown>;
  setLocal(key: string, value: unknown): Promise<void>;
  getSession(key: string): Promise<unknown>;
  setSession(key: string, value: unknown): Promise<void>;
  removeSession(key: string): Promise<void>;

  getDynamicRules(): Promise<DnrRule[]>;
  updateDynamicRules(options: { removeRuleIds: number[]; addRules: DnrRule[] }): Promise<void>;

  createAlarm(name: string, info: AlarmCreateInfo): Promise<void>;
  clearAlarm(name: string): Promise<void>;
  getAlarm(name: string): Promise<AlarmInfo | undefined>;

  containsPermissions(origins: string[]): Promise<boolean>;
  removePermissions(origins: string[]): Promise<boolean>;

  createNotification(id: string, options: BrowserNotificationOptions): Promise<void>;
  clearNotification(id: string): Promise<void>;

  listTabs(): Promise<BrowserTab[]>;
  updateTab(tabId: number, url: string): Promise<void>;
  openTab(url: string): Promise<void>;

  getExtensionUrl(path: string): string;
  setBadge(text: string, color: string, title: string): Promise<void>;
  broadcast(): Promise<void>;
}

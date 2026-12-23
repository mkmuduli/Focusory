import { STATE_DIRTY_MESSAGE } from '../types/messages';
import type {
  AlarmCreateInfo,
  AlarmInfo,
  BrowserNotificationOptions,
  BrowserTab,
  DnrRule,
  RuntimeGateway,
} from './gateway';

const NOTIFICATION_ICON = 'icons/icon128.png';

function toChromeRule(rule: DnrRule): chrome.declarativeNetRequest.Rule {
  return {
    id: rule.id,
    priority: rule.priority,
    action: {
      type: 'redirect' as chrome.declarativeNetRequest.RuleActionType,
      redirect: rule.action.redirect,
    },
    condition: {
      regexFilter: rule.condition.regexFilter,
      resourceTypes: rule.condition.resourceTypes as chrome.declarativeNetRequest.ResourceType[],
    },
  };
}

/** Thin adapter around the Chrome extension APIs used by the background runtime. */
export function createChromeGateway(): RuntimeGateway {
  return {
    async getLocal(key) {
      const result = await chrome.storage.local.get(key);
      return result[key];
    },
    async setLocal(key, value) {
      await chrome.storage.local.set({ [key]: value });
    },
    async getSession(key) {
      if (!chrome.storage.session) return undefined;
      const result = await chrome.storage.session.get(key);
      return result[key];
    },
    async setSession(key, value) {
      if (!chrome.storage.session) return;
      await chrome.storage.session.set({ [key]: value });
    },
    async removeSession(key) {
      if (!chrome.storage.session) return;
      await chrome.storage.session.remove(key);
    },

    async getDynamicRules() {
      return (await chrome.declarativeNetRequest.getDynamicRules()) as unknown as DnrRule[];
    },
    async updateDynamicRules(options) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: options.removeRuleIds,
        addRules: options.addRules.map(toChromeRule),
      });
    },

    async createAlarm(name, info: AlarmCreateInfo) {
      await chrome.alarms.create(name, info);
    },
    async clearAlarm(name) {
      await chrome.alarms.clear(name);
    },
    async getAlarm(name) {
      const alarm = await chrome.alarms.get(name);
      if (!alarm) return undefined;
      return { name: alarm.name, scheduledTime: alarm.scheduledTime } satisfies AlarmInfo;
    },

    async containsPermissions(origins) {
      try {
        return await chrome.permissions.contains({ origins });
      } catch {
        return false;
      }
    },
    async removePermissions(origins) {
      try {
        return await chrome.permissions.remove({ origins });
      } catch {
        return false;
      }
    },

    async createNotification(id, options: BrowserNotificationOptions) {
      await chrome.notifications.create(id, {
        type: 'basic',
        title: options.title,
        message: options.message,
        iconUrl: options.iconUrl ?? chrome.runtime.getURL(NOTIFICATION_ICON),
        contextMessage: options.contextMessage,
        priority: options.priority,
        requireInteraction: options.requireInteraction,
      });
    },
    async clearNotification(id) {
      try {
        await chrome.notifications.clear(id);
      } catch {
        // Notification may already be gone.
      }
    },

    async listTabs(): Promise<BrowserTab[]> {
      const tabs = await chrome.tabs.query({});
      return tabs
        .filter((tab): tab is chrome.tabs.Tab & { id: number } => typeof tab.id === 'number')
        .map((tab) => ({ id: tab.id, url: tab.url }));
    },
    async updateTab(tabId, url) {
      await chrome.tabs.update(tabId, { url });
    },
    async openTab(url) {
      await chrome.tabs.create({ url });
    },

    getExtensionUrl(path) {
      return chrome.runtime.getURL(path);
    },
    async setBadge(text, color, title) {
      try {
        await chrome.action.setBadgeText({ text });
        await chrome.action.setBadgeBackgroundColor({ color });
        await chrome.action.setTitle({ title });
      } catch {
        // Badge updates are cosmetic and must never break enforcement.
      }
    },
    async broadcast() {
      try {
        await chrome.runtime.sendMessage({ type: STATE_DIRTY_MESSAGE });
      } catch {
        // No UI is listening; this is expected when the popup is closed.
      }
    },
  };
}

import { isRequestType } from '../types/messages';
import type { RequestMessage } from '../types/messages';
import { createChromeGateway } from './chrome-gateway';
import { FocusGuardRuntime } from './runtime';

/**
 * FocusGuard background service worker.
 *
 * All listeners are registered synchronously at the top level so Chromium can
 * wake the suspended worker for any event. The runtime rebuilds its effective
 * state from chrome.storage on every wake and reconciles DNR rules, alarms and
 * open tabs.
 */
const runtime = new FocusGuardRuntime(createChromeGateway());

chrome.runtime.onInstalled.addListener((details) => {
  void runtime.onInstalled(details.reason);
});

chrome.runtime.onStartup.addListener(() => {
  void runtime.onStartup();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  void runtime.onAlarm(alarm.name);
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (
    typeof message !== 'object' ||
    message === null ||
    !isRequestType((message as { type?: unknown }).type)
  ) {
    return false;
  }
  runtime
    .handleMessage(message as RequestMessage)
    .then((response) => sendResponse(response))
    .catch(() => {
      sendResponse({
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: 'Something went wrong in FocusGuard. Please try again.' },
      });
    });
  return true;
});

chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId === 0 && typeof details.tabId === 'number' && details.tabId >= 0) {
    void runtime.handleNavigation(details.url, details.tabId);
  }
});

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId === 0 && typeof details.tabId === 'number' && details.tabId >= 0) {
    void runtime.handleNavigation(details.url, details.tabId);
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  void runtime.handleNotificationClick(notificationId);
});

if (chrome.permissions.onAdded) {
  chrome.permissions.onAdded.addListener(() => {
    void runtime.onPermissionsChanged();
  });
}
if (chrome.permissions.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => {
    void runtime.onPermissionsChanged();
  });
}

void runtime.initialize();

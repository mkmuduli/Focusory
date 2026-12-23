/** Opens one of Focusory's own pages (dashboard, inbox) in a full browser tab. */
export function openExtensionTab(section: 'dashboard' | 'tasks' | 'plan-tasks' | 'settings'): void {
  const url = chrome.runtime.getURL(`index.html?view=tab#${section}`);
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void Promise.resolve(chrome.tabs.create({ url })).catch(() => {
        window.open(url, '_blank', 'noopener,noreferrer');
      });
      return;
    }
  } catch {
    // Fall through to window.open for previews outside an extension context.
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminGuardProvider } from './hooks/AdminGuardProvider';
import { ExtensionProvider } from './hooks/ExtensionProvider';
import { ToastProvider } from './hooks/ToastProvider';
import { App, type ViewMode } from './popup/App';

/**
 * The same bundle serves the toolbar popup (400×600) and full-page tabs opened
 * by FocusGuard (onboarding, notification clicks). `chrome.tabs.getCurrent()`
 * resolves to undefined only in non-tab contexts such as the action popup.
 */
async function detectViewMode(): Promise<ViewMode> {
  const view = new URLSearchParams(window.location.search).get('view');
  if (view === 'tab') return 'tab';
  if (view === 'popup') return 'popup';
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs?.getCurrent) {
      const tab = await chrome.tabs.getCurrent();
      return tab ? 'tab' : 'popup';
    }
  } catch {
    // Fall through to the viewport heuristic for non-extension previews.
  }
  return window.innerWidth > 560 ? 'tab' : 'popup';
}

async function bootstrap(): Promise<void> {
  const container = document.getElementById('root');
  if (!container) throw new Error('FocusGuard root element is missing.');
  const mode = await detectViewMode();
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <ToastProvider>
          <ExtensionProvider>
            <AdminGuardProvider>
              <App mode={mode} />
            </AdminGuardProvider>
          </ExtensionProvider>
        </ToastProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
}

void bootstrap();

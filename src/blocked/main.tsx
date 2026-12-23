import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/index.css';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { BlockedPage } from './BlockedPage';

const container = document.getElementById('root');
if (!container) throw new Error('FocusGuard blocked page root element is missing.');

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <BlockedPage />
    </ErrorBoundary>
  </StrictMode>,
);

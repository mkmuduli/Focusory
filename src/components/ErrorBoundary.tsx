import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BrandMark } from './ui/Icon';
import { Button } from './ui/Button';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Never log passwords or stored data; only the render error itself.
    console.error('FocusGuard UI error.', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
        <BrandMark size={44} />
        <h1 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">Something went wrong</h1>
        <p className="mt-2 max-w-sm text-sm text-slate-500 dark:text-slate-400">
          FocusGuard hit an unexpected interface error. Your blocking rules and data are still stored
          locally. Reload the extension view to continue.
        </p>
        <Button className="mt-5" variant="primary" onClick={() => window.location.reload()}>
          Reload FocusGuard
        </Button>
      </div>
    );
  }
}

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { captureFrontendException } from '../utils/sentry';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application ErrorBoundary caught:', error, info);
    captureFrontendException(error, {
      componentStack: info.componentStack ?? undefined,
      source: 'ErrorBoundary',
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#F1F0EA] text-[#101010] flex items-center justify-center p-6">
          <div className="max-w-[480px] w-full border border-[#101010] bg-[#E8E7E0] p-6 flex flex-col gap-4">
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
              BERNOS / SESSION RECOVERY
            </p>
            <h1 className="font-display font-black text-[26px] leading-[1.05] tracking-[-0.03em]">
              SOMETHING WENT WRONG
            </h1>
            <p className="font-body text-[13px] text-[#101010]/80">
              We hit an unexpected issue updating your session. Reload to continue browsing Bernos.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="self-start bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-5 py-3 font-body text-[12px] tracking-[0.03em] cursor-pointer"
            >
              RELOAD PAGE
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

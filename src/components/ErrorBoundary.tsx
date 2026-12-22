import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('DompicSTUDIO ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-[#111317] text-[#ECEEF2] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-lg bg-[#181B21] border border-[#2B303A] p-6 space-y-4">
            <h1 className="text-lg font-semibold">Something went wrong</h1>
            <p className="text-xs text-[#8E96A4] leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-9 px-4 rounded-md bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-xs font-semibold text-white hover:brightness-110 transition-all"
            >
              Reload DompicSTUDIO
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

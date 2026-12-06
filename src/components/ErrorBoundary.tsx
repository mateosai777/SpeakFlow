import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Last line of defence: without this, one render exception leaves a blank white
 * screen with no way back (a known failure mode on the APK where there is no
 * browser reload button).
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[SpeakFlow] render error:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F7F8FC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-center">
          <h1 className="text-base font-bold">Coś poszło nie tak / Something went wrong</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
            {this.state.error.message}
          </p>
          <div className="flex gap-2 justify-center">
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
            >
              Spróbuj ponownie
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
            >
              Przeładuj aplikację
            </button>
          </div>
          <p className="text-[10px] text-slate-400">
            Postęp nauki jest zapisany lokalnie i nie został utracony.
          </p>
        </div>
      </div>
    );
  }
}

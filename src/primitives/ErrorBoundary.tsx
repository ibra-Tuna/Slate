import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import { createReport } from '../lib/diagnostics';
import { Button } from './Button';
import s from './ErrorBoundary.module.css';

type FallbackFn = (error: Error, reset: () => void) => ReactNode;

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Short label for the region that failed (e.g. "chat", "terminal"). */
  label?: string;
  fallback?: ReactNode | FallbackFn;
  /** Whole-app boundary: offers Reload and Start a new session. */
  variant?: 'region' | 'app';
  onReload?: () => void | Promise<void>;
  onStartNewSession?: () => void | Promise<void>;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface State {
  error: Error | null;
  generation: number;
  reporting: boolean;
  reportPath: string | null;
  reportError: string | null;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** Catches display errors so one broken message or pane cannot blank the whole window (CODE-9, SEC-4). */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  override state: State = { error: null, generation: 0, reporting: false, reportPath: null, reportError: null };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: asError(error) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Slate display error${this.props.label ? ` (${this.props.label})` : ''}`, error, info);
    this.props.onError?.(error, info);
  }

  reset = () => {
    this.setState(prev => ({ error: null, generation: prev.generation + 1, reportPath: null, reportError: null }));
  };

  private createReport = async () => {
    this.setState({ reporting: true, reportError: null });
    try {
      const result = await createReport();
      this.setState({ reporting: false, reportPath: result.path });
    } catch (e) {
      this.setState({ reporting: false, reportError: e instanceof Error ? e.message : 'Could not create the report' });
    }
  };

  private copyDetails = async (error: Error) => {
    const details = `${error.name}: ${error.message}\n${error.stack ?? ''}`;
    try {
      await navigator.clipboard.writeText(details);
    } catch {
      // Clipboard can be unavailable; the error stays readable in the fallback text.
    }
  };

  override render() {
    const { error } = this.state;
    if (!error) return <Fragment key={this.state.generation}>{this.props.children}</Fragment>;
    if (typeof this.props.fallback === 'function') return this.props.fallback(error, this.reset);
    if (this.props.fallback !== undefined) return this.props.fallback;
    const app = this.props.variant === 'app';
    return (
      <div className={s.box} role="alert">
        <p className={s.title}>{app ? 'Slate ran into a display problem' : `${this.props.label ?? 'This part'} could not be shown`}</p>
        <p className={s.detail}>{error.message || 'Unknown error'}</p>
        <div className={s.actions}>
          {app ? (
            <>
              <Button variant="primary" onClick={() => void (this.props.onReload ? this.props.onReload() : window.location.reload())}>Reload</Button>
              {this.props.onStartNewSession && (
                <Button variant="ghost" onClick={() => void this.props.onStartNewSession!()}>Start a new session</Button>
              )}
            </>
          ) : (
            <Button variant="ghost" onClick={this.reset}>Try again</Button>
          )}
          <Button variant="ghost" onClick={() => void this.copyDetails(error)}>Copy details</Button>
          <Button variant="ghost" disabled={this.state.reporting} onClick={() => void this.createReport()}>
            {this.state.reporting ? 'Creating report…' : 'Create report'}
          </Button>
        </div>
        {this.state.reportPath && (
          <p className={s.detail} role="status">Problem report saved to <code>{this.state.reportPath}</code></p>
        )}
        {this.state.reportError && <p className={s.detail} role="alert">{this.state.reportError}</p>}
      </div>
    );
  }
}

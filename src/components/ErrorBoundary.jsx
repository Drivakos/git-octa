import { Component } from 'react';
import Notice from './Notice.jsx';

// Catches an error while what it wraps renders or loads its code, so one broken
// panel shows a message in its place instead of emptying the whole window.
// `label` names what failed ("this pull request"); `onClose` adds a Close
// button; `whole` stands in for the entire app, where only a reload helps.
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`Git Octa couldn't show ${this.props.label}:`, error, info.componentStack);
    window.octa.reportCapture({
      message: `Couldn't show ${this.props.label}: ${error?.name ?? 'Error'}: ${error?.message ?? error}`,
      stack: `${error?.stack ?? ''}${info.componentStack ?? ''}`,
    });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { label, onClose, whole } = this.props;
    return (
      <Notice
        icon="warning"
        error
        className={`error-panel ${whole ? 'whole' : ''}`}
        title={`Git Octa couldn't show ${label}`}
        detail={String(error?.message || error)}
      >
        {!whole && (
          <button className="btn-outline" onClick={() => this.setState({ error: null })}>
            Try Again
          </button>
        )}
        <button className="btn-outline" onClick={() => window.octa.reloadWindow()}>
          Reload Window
        </button>
        {onClose && (
          <button className="btn-outline" onClick={onClose}>
            Close
          </button>
        )}
      </Notice>
    );
  }
}

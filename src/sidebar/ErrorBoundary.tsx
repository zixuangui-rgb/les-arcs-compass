import { Component } from 'react';
import type { ReactNode } from 'react';

/**
 * Around the whole app. The way to help is no part of it: #static-sos-link stands outside #root in index.html, bottom
 * left, so this notice stays at the top and covers nothing.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="crash-notice" role="alert">
        <p className="font-bold">页面出错了。</p>
        <p className="text-note text-ink-2">求助链接在左下角，不受影响。</p>
        <button type="button" className="solid-btn" onClick={() => window.location.reload()}>
          重新加载页面
        </button>
      </main>
    );
  }
}

import { Component } from 'react';
import type { ReactNode } from 'react';

interface Props {
  children: ReactNode;
  onError?: (error: unknown) => void;
}

/** The 3D code did not arrive or broke while drawing. The still image is underneath; nobody has to be told. */
export class WebGLErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Everything else. The app and its SOS are gone, so index.html shows the static SOS link again: it stands outside
 * #root and only steps aside for [data-sos-live]. This must therefore never render an SOS of its own.
 */
export class TopErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="room bg-alabaster">
        <div className="sky-row" role="alert">
          <p className="font-bold">页面出错了。</p>
          <button type="button" className="hit font-bold" onClick={() => window.location.reload()}>
            重新打开
          </button>
        </div>
      </main>
    );
  }
}

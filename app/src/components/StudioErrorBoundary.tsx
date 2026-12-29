import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface StudioErrorBoundaryProps {
  readonly children: ReactNode;
}

interface StudioErrorBoundaryState {
  readonly hasError: boolean;
  readonly errorMessage: string;
}

/**
 * Top-level OOP React Error Boundary preventing a WebView UI exception from
 * blanking the window while the real-time Rust WASAPI DSP engine keeps running.
 */
export class StudioErrorBoundary extends Component<
  StudioErrorBoundaryProps,
  StudioErrorBoundaryState
> {
  public override state: StudioErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): StudioErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected UI error',
    };
  }

  public override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[eqWinMusic UI Recovery]', error, info.componentStack);
  }

  private readonly handleRecover = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private readonly handleFullReload = (): void => {
    window.location.reload();
  };

  public override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px',
          background: '#111112',
          color: '#F1EFEA',
          fontFamily: 'var(--font-sans, "Segoe UI", sans-serif)',
        }}
      >
        <div
          style={{
            maxWidth: '440px',
            width: '100%',
            background: '#171719',
            border: '1px solid rgba(217, 164, 65, 0.45)',
            borderRadius: '10px',
            padding: '22px',
            display: 'grid',
            gap: '12px',
          }}
        >
          <div style={{ fontSize: '15px', fontWeight: 700, color: '#D9A441' }}>
            eqWinMusic · UI Recovery Mode
          </div>
          <p style={{ margin: 0, fontSize: '12.5px', lineHeight: 1.5, color: '#9E9B94' }}>
            The desktop interface hit an unexpected error, but your live Rust WASAPI audio engine
            continues running safely in the background.
          </p>
          <code
            style={{
              display: 'block',
              padding: '8px 10px',
              borderRadius: '6px',
              background: '#111112',
              border: '1px solid #2E2E33',
              fontSize: '11px',
              color: '#C97B84',
              overflowWrap: 'anywhere',
            }}
          >
            {this.state.errorMessage}
          </code>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={this.handleRecover}
              style={{
                padding: '7px 12px',
                borderRadius: '6px',
                border: '1px solid #3D3D44',
                background: '#1F1F22',
                color: '#F1EFEA',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              Retry View
            </button>
            <button
              type="button"
              onClick={this.handleFullReload}
              style={{
                padding: '7px 14px',
                borderRadius: '6px',
                border: '1px solid rgba(217, 164, 65, 0.6)',
                background: '#D9A441',
                color: '#111112',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Reload Studio UI
            </button>
          </div>
        </div>
      </div>
    );
  }
}

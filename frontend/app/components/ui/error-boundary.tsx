import * as React from "react";
import { AlertTriangle, Bug, ClipboardCopy, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { debugLog } from "@/lib/debugLog";
import { useAppStore } from "@/stores/useAppStore";

interface ViewErrorBoundaryProps {
  name: string;
  resetKey?: string | number | null;
  children: React.ReactNode;
}

interface ViewErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
}

export class ViewErrorBoundary extends React.Component<
  ViewErrorBoundaryProps,
  ViewErrorBoundaryState
> {
  state: ViewErrorBoundaryState = {
    error: null,
    componentStack: null,
  };

  static getDerivedStateFromError(error: Error): Partial<ViewErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const stack = [error.stack, info.componentStack]
      .filter(Boolean)
      .join("\n--- Component Stack ---\n");
    this.setState({ componentStack: info.componentStack ?? null });
    debugLog.error(
      `boundary:${this.props.name}`,
      error.message || "Unexpected rendering error",
      stack,
    );
    toast.error(
      `${this.props.name} encountered an error`,
      error.message || "Click Retry View or open Debug Logs for details.",
    );
  }

  componentDidUpdate(prevProps: ViewErrorBoundaryProps): void {
    if (
      this.state.error !== null &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ error: null, componentStack: null });
    }
  }

  private handleRetry = () => {
    this.setState({ error: null, componentStack: null });
  };

  private handleCopy = () => {
    const { error, componentStack } = this.state;
    const text = [
      `View: ${this.props.name}`,
      `Message: ${error?.message ?? "Unknown error"}`,
      error?.stack ? `\nStack:\n${error.stack}` : "",
      componentStack ? `\nComponent Stack:${componentStack}` : "",
    ].join("\n");
    void navigator.clipboard
      .writeText(text)
      .then(() => toast.success("Error details copied to clipboard"))
      .catch(() => {});
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const { error, componentStack } = this.state;
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="w-full max-w-lg rounded-xl border border-[var(--status-error)]/40 bg-[var(--bg-surface)] p-5 shadow-xl">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg bg-[var(--status-error)]/15 p-2 text-[var(--status-error)]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {this.props.name} encountered an unexpected error
              </h3>
              <p className="mt-1 break-words text-xs text-[var(--text-secondary)]">
                {error.message || "An unexpected rendering error occurred."}
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                The rest of Emvect is still running normally. You can retry this
                view or switch to another tab without restarting.
              </p>
            </div>
          </div>

          {(error.stack || componentStack) && (
            <details className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[11px]">
              <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
                Technical details
              </summary>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-[var(--text-muted)]">
                {error.stack || componentStack}
              </pre>
            </details>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={this.handleCopy}
            >
              <ClipboardCopy className="h-3.5 w-3.5" />
              Copy Error
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => useAppStore.getState().openSettings("diagnostics")}
            >
              <Bug className="h-3.5 w-3.5" />
              Open Debug Logs
            </Button>
            <Button type="button" size="sm" onClick={this.handleRetry}>
              <RotateCw className="h-3.5 w-3.5" />
              Retry View
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

interface AppErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    debugLog.error(
      "boundary:root",
      error.message || "Fatal application UI error",
      [error.stack, info.componentStack].filter(Boolean).join("\n"),
    );
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }
    const { error } = this.state;
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)]">
        <div className="w-full max-w-lg rounded-xl border border-[var(--status-error)]/40 bg-[var(--bg-surface)] p-6 shadow-2xl">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-error)]" />
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold">
                Emvect UI recovered from an error
              </h2>
              <p className="mt-1 break-words text-xs text-[var(--text-secondary)]">
                {error.message || "An unexpected error occurred."}
              </p>
            </div>
          </div>
          {error.stack && (
            <pre className="mt-3 max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-[10px] text-[var(--text-muted)]">
              {error.stack}
            </pre>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(
                  `${error.message}\n\n${error.stack ?? ""}`,
                );
              }}
            >
              <ClipboardCopy className="h-3.5 w-3.5" />
              Copy Error
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                this.setState({ error: null });
                window.location.reload();
              }}
            >
              <RotateCw className="h-3.5 w-3.5" />
              Reload UI
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

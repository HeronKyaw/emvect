import * as React from "react";
import { create } from "zustand";
import { AlertCircle, CheckCircle2, ExternalLink, Info, X } from "lucide-react";
import { debugLog } from "@/lib/debugLog";
import { formatUserError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useNotificationStore } from "@/stores/useNotificationStore";

export type ToastKind = "success" | "error" | "info";

export interface ToastMessage {
  id: string;
  kind: ToastKind;
  title: string;
  description?: string;
}

const DEFAULT_TOAST_MS = 5000;
const ERROR_TOAST_MS = 7000;

interface ToastState {
  toasts: ToastMessage[];
  push: (toast: Omit<ToastMessage, "id">) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    useNotificationStore.getState().add({
      id,
      kind: toast.kind,
      title: toast.title,
      description: toast.description,
    });
    if (toast.kind === "error") {
      debugLog.error("toast", toast.title, toast.description);
    }
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...toast, id }] }));
  },
  dismiss: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const toast = {
  success: (title: string, description?: string) =>
    useToastStore.getState().push({ kind: "success", title, description }),
  error: (title: string, description?: string) =>
    useToastStore.getState().push({
      kind: "error",
      title,
      description: description ? formatUserError(description) : undefined,
    }),
  info: (title: string, description?: string) =>
    useToastStore.getState().push({ kind: "info", title, description }),
};

function ToastCard({
  item,
  onDismiss,
}: {
  item: ToastMessage;
  onDismiss: (id: string) => void;
}) {
  const [paused, setPaused] = React.useState(false);
  const openCenter = useNotificationStore((s) => s.openCenter);
  const duration = item.kind === "error" ? ERROR_TOAST_MS : DEFAULT_TOAST_MS;

  React.useEffect(() => {
    if (paused) return;
    const t = window.setTimeout(() => onDismiss(item.id), duration);
    return () => window.clearTimeout(t);
  }, [item.id, duration, paused, onDismiss]);

  const showViewFull =
    item.kind === "error" ||
    (item.description ? item.description.length > 90 : false) ||
    item.title.length > 70;

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={cn(
        "ui-toast-in pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-[var(--bg-elevated)] p-3 text-xs shadow-xl",
        item.kind === "error"
          ? "border-[var(--status-error)]/50"
          : item.kind === "success"
            ? "border-[var(--status-running)]/50"
            : "border-[var(--border-strong)]",
      )}
    >
      {item.kind === "success" ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-running)]" />
      ) : item.kind === "error" ? (
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-error)]" />
      ) : (
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-secondary)]" />
      )}
      <div className="min-w-0 flex-1">
        <div className="break-words font-semibold text-[var(--text-primary)]">
          {item.title}
        </div>
        {item.description && (
          <div className="mt-0.5 line-clamp-3 break-words text-[11px] text-[var(--text-secondary)]">
            {item.description}
          </div>
        )}
        {showViewFull && (
          <button
            type="button"
            onClick={() => {
              onDismiss(item.id);
              openCenter(item.id);
            }}
            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
          >
            <ExternalLink className="h-3 w-3" />
            View full message
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Dismiss notification"
        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function ToastViewport() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const latestId = toasts[toasts.length - 1]?.id ?? null;

  React.useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;

    if (toasts.length > 0) {
      // Re-promote to the top of the browser Top Layer so toasts sit above open <dialog> modals.
      try {
        el.hidePopover();
      } catch {
        // Ignore if not currently open
      }
      try {
        el.showPopover();
      } catch {
        // Ignore if Popover API is unavailable
      }
    } else {
      try {
        el.hidePopover();
      } catch {
        // Ignore if already hidden
      }
    }
  }, [toasts.length, latestId]);

  return (
    <div
      ref={popoverRef}
      popover="manual"
      aria-live="polite"
      className="pointer-events-none fixed inset-auto right-4 bottom-4 z-[100] m-0 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-visible border-0 bg-transparent p-0"
    >
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={dismiss} />
      ))}
    </div>
  );
}

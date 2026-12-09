import * as React from "react";
import {
  AlertCircle,
  Bell,
  Bug,
  CheckCheck,
  CheckCircle2,
  ClipboardCopy,
  Info,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/useAppStore";
import {
  useNotificationStore,
  type NotificationKind,
} from "@/stores/useNotificationStore";

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleString();
}

export function NotificationCenterDrawer() {
  const open = useNotificationStore((s) => s.drawerOpen);
  const items = useNotificationStore((s) => s.items);
  const focusedId = useNotificationStore((s) => s.focusedId);
  const setDrawerOpen = useNotificationStore((s) => s.setDrawerOpen);
  const markRead = useNotificationStore((s) => s.markRead);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const remove = useNotificationStore((s) => s.remove);
  const clearAll = useNotificationStore((s) => s.clearAll);
  const openSettings = useAppStore((s) => s.openSettings);

  const [filter, setFilter] = React.useState<"all" | NotificationKind>("all");
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [mounted, setMounted] = React.useState(open);

  React.useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const t = window.setTimeout(() => setMounted(false), 180);
    return () => window.clearTimeout(t);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setDrawerOpen]);

  if (!mounted) return null;

  const filtered =
    filter === "all" ? items : items.filter((i) => i.kind === filter);
  const unreadCount = items.filter((i) => !i.read).length;

  const handleCopy = (id: string, title: string, description?: string) => {
    const full = description ? `${title}\n${description}` : title;
    void navigator.clipboard
      .writeText(full)
      .then(() => {
        setCopiedId(id);
        window.setTimeout(() => {
          setCopiedId((cur) => (cur === id ? null : cur));
        }, 1500);
      })
      .catch(() => {});
  };

  return (
    <div
      className={cn(
        "fixed inset-0 z-[90] flex justify-end bg-black/40 backdrop-blur-[1px]",
        open ? "ui-backdrop-in" : "ui-backdrop-out pointer-events-none",
      )}
    >
      <div
        className="flex-1"
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-label="Notifications"
        className={cn(
          "flex h-full w-full max-w-[460px] flex-col border-l border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-2xl",
          open ? "ui-drawer-in-right" : "ui-drawer-out-right",
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[var(--accent-primary)]" />
            <h2 className="text-sm font-semibold">Notifications</h2>
            {unreadCount > 0 && (
              <Badge variant="accent" className="font-mono text-[10px]">
                {unreadCount} unread
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={unreadCount === 0}
              onClick={markAllRead}
              title="Mark all as read"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Read all
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={items.length === 0}
              onClick={clearAll}
              title="Clear all notifications"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </Button>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close notifications"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-4 py-2 text-xs">
          {(["all", "error", "success", "info"] as const).map((tab) => {
            const count =
              tab === "all"
                ? items.length
                : items.filter((i) => i.kind === tab).length;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors cursor-pointer",
                  filter === tab
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]",
                )}
              >
                {tab} ({count})
              </button>
            );
          })}
        </div>

        {/* Notification List */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-xs text-[var(--text-muted)]">
              <Bell className="h-6 w-6 opacity-40" />
              <p>No notifications yet.</p>
            </div>
          ) : (
            filtered.map((item) => {
              const isFocused = focusedId === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (!item.read) markRead(item.id);
                  }}
                  className={cn(
                    "rounded-lg border p-3 text-xs transition-colors",
                    isFocused
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/10"
                      : item.read
                        ? "border-[var(--border-subtle)] bg-[var(--bg-surface)]/60"
                        : "border-[var(--border-strong)] bg-[var(--bg-surface)]",
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    {item.kind === "success" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-running)]" />
                    ) : item.kind === "error" ? (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-error)]" />
                    ) : (
                      <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-secondary)]" />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="break-words font-semibold text-[var(--text-primary)]">
                          {item.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </div>

                      {item.description && (
                        <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[var(--text-secondary)] select-text">
                          {item.description}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopy(item.id, item.title, item.description);
                          }}
                          className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <ClipboardCopy className="h-3 w-3" />
                          {copiedId === item.id ? "Copied" : "Copy"}
                        </button>

                        {item.kind === "error" && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrawerOpen(false);
                              openSettings("diagnostics");
                            }}
                            className="inline-flex items-center gap-1 text-[10px] text-[var(--accent-primary)] hover:underline cursor-pointer"
                          >
                            <Bug className="h-3 w-3" />
                            Check Debug Logs
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            remove(item.id);
                          }}
                          className="ml-auto text-[10px] text-[var(--text-muted)] hover:text-[var(--status-error)] cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}

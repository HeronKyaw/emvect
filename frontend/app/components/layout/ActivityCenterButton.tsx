import * as React from "react";
import {
  Activity,
  AlertCircle,
  Bell,
  Bug,
  CheckCheck,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  Info,
  Loader2,
  Pause,
  Play,
  RotateCw,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  estimateEtaSeconds,
  formatBytes,
  formatEta,
  formatUptime,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/useAppStore";
import {
  useNotificationStore,
  type NotificationKind,
} from "@/stores/useNotificationStore";
import { useRuntimeStore } from "@/stores/useRuntimeStore";
import { useTransferStore } from "@/stores/useTransferStore";
import { useUpdaterStore } from "@/stores/useUpdaterStore";

type OpenPanel = "downloads" | "activity" | "notifications" | null;

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ActivityCenterButton({
  onOpenActiveTransfer,
}: {
  onOpenActiveTransfer?: () => void;
}) {
  const openStoreEngine = useAppStore((s) => s.openStoreEngine);
  const openSettings = useAppStore((s) => s.openSettings);
  const setActiveSection = useAppStore((s) => s.setActiveSection);

  const catalog = useRuntimeStore((s) => s.catalog);
  const activeInstalls = useRuntimeStore((s) => s.activeInstalls);
  const uninstallingEngines = useRuntimeStore((s) => s.uninstallingEngines);
  const cleaningUnused = useRuntimeStore((s) => s.cleaningUnused);
  const pauseInstall = useRuntimeStore((s) => s.pauseInstall);
  const resumeInstall = useRuntimeStore((s) => s.resumeInstall);
  const cancelInstall = useRuntimeStore((s) => s.cancelInstall);

  const activeTransferJob = useTransferStore((s) => s.activeJob);
  const activeMigration = useTransferStore((s) => s.activeMigration);
  const stopMigration = useTransferStore((s) => s.stopMigration);
  const backgroundTasks = useTransferStore((s) => s.backgroundTasks);
  const notificationItems = useNotificationStore((s) => s.items);
  const notificationsOpen = useNotificationStore((s) => s.drawerOpen);
  const focusedNotificationId = useNotificationStore((s) => s.focusedId);
  const setNotificationsOpen = useNotificationStore((s) => s.setDrawerOpen);
  const markNotificationRead = useNotificationStore((s) => s.markRead);
  const markAllNotificationsRead = useNotificationStore((s) => s.markAllRead);
  const removeNotification = useNotificationStore((s) => s.remove);
  const clearAllNotifications = useNotificationStore((s) => s.clearAll);

  const [notiFilter, setNotiFilter] = React.useState<"all" | NotificationKind>(
    "all",
  );
  const [copiedNotiId, setCopiedNotiId] = React.useState<string | null>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const downloadStartRef = React.useRef(
    new Map<string, { startedAt: number; startBytes: number }>(),
  );
  const updateStartRef = React.useRef<{
    startedAt: number;
    startBytes: number;
  } | null>(null);

  const unreadNotifications = React.useMemo(
    () => notificationItems.filter((n) => !n.read).length,
    [notificationItems],
  );
  const filteredNotifications = React.useMemo(
    () =>
      notiFilter === "all"
        ? notificationItems
        : notificationItems.filter((n) => n.kind === notiFilter),
    [notificationItems, notiFilter],
  );

  const appUpdate = useUpdaterStore((s) => s.availableUpdate);
  const appUpdatePhase = useUpdaterStore((s) => s.phase);
  const appUpdatePercent = useUpdaterStore((s) => s.downloadPercent);
  const appUpdateDownloadedBytes = useUpdaterStore((s) => s.downloadedBytes);
  const appUpdateTotalBytes = useUpdaterStore((s) => s.totalBytes);
  const installDownloadedUpdate = useUpdaterStore(
    (s) => s.installDownloadedUpdate,
  );

  const [openPanel, setOpenPanel] = React.useState<OpenPanel>(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  // Sync external "View full message" triggers from ToastViewport into the anchored popover
  React.useEffect(() => {
    if (notificationsOpen && openPanel !== "notifications") {
      setOpenPanel("notifications");
    } else if (!notificationsOpen && openPanel === "notifications") {
      setOpenPanel(null);
    }
  }, [notificationsOpen, openPanel]);

  const setActivePanel = React.useCallback(
    (next: OpenPanel | ((prev: OpenPanel) => OpenPanel)) => {
      setOpenPanel((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        setNotificationsOpen(resolved === "notifications");
        return resolved;
      });
    },
    [setNotificationsOpen],
  );

  const activeInstallList = React.useMemo(
    () => Object.values(activeInstalls),
    [activeInstalls],
  );
  const uninstallingList = React.useMemo(
    () => Object.values(uninstallingEngines),
    [uninstallingEngines],
  );

  const hasAppUpdateDownload = Boolean(
    appUpdate &&
      (appUpdatePhase === "downloading" ||
        appUpdatePhase === "ready" ||
        appUpdatePhase === "installing"),
  );

  const showGenericCleanup = cleaningUnused && uninstallingList.length === 0;
  const downloadsCount =
    activeInstallList.length + (hasAppUpdateDownload ? 1 : 0);
  const activitiesCount =
    uninstallingList.length +
    (showGenericCleanup ? 1 : 0) +
    backgroundTasks.length +
    (activeTransferJob ? 1 : 0) +
    (activeMigration ? 1 : 0);

  const hasDownloads = downloadsCount > 0;
  const hasActivities = activitiesCount > 0;

  // Tick every 1s while Downloads or Background Activity popover is open with active work
  React.useEffect(() => {
    if (
      (openPanel === "downloads" && hasDownloads) ||
      (openPanel === "activity" && hasActivities)
    ) {
      setNowMs(Date.now());
      const id = window.setInterval(() => setNowMs(Date.now()), 1000);
      return () => window.clearInterval(id);
    }
  }, [openPanel, hasDownloads, hasActivities]);

  // Track start time/bytes for engine downloads (resetting on resume from pause)
  React.useEffect(() => {
    const map = downloadStartRef.current;
    const activeKeys = new Set<string>();
    for (const dl of activeInstallList) {
      const key = `${dl.engine_type}-${dl.version}`;
      activeKeys.add(key);
      if (dl.stage === "downloading") {
        if (!map.has(key)) {
          map.set(key, {
            startedAt: Date.now(),
            startBytes: dl.downloaded_bytes,
          });
        }
      } else {
        map.delete(key);
      }
    }
    for (const key of Array.from(map.keys())) {
      if (!activeKeys.has(key)) map.delete(key);
    }
  }, [activeInstallList]);

  React.useEffect(() => {
    if (appUpdatePhase === "downloading") {
      if (!updateStartRef.current) {
        updateStartRef.current = {
          startedAt: Date.now(),
          startBytes: appUpdateDownloadedBytes,
        };
      }
    } else {
      updateStartRef.current = null;
    }
  }, [appUpdatePhase, appUpdateDownloadedBytes]);

  React.useEffect(() => {
    if (!openPanel) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setActivePanel(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActivePanel(null);
      }
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openPanel, setActivePanel]);

  return (
    <div
      ref={containerRef}
      className="relative flex h-full items-center gap-1 pr-1.5"
    >
      {/* Downloads Icon Button */}
      <button
        type="button"
        onClick={() =>
          setActivePanel((prev) => (prev === "downloads" ? null : "downloads"))
        }
        aria-expanded={openPanel === "downloads"}
        aria-label="Downloads"
        data-active={hasDownloads ? "true" : "false"}
        title={hasDownloads ? `Downloads (${downloadsCount})` : "Downloads (Idle)"}
        className={cn(
          "relative inline-flex h-6 w-7 items-center justify-center rounded-md border transition-colors cursor-pointer",
          !hasDownloads
            ? openPanel === "downloads"
              ? "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
              : "border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            : openPanel === "downloads"
              ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]"
              : "border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/20",
        )}
      >
        <Download className="h-3.5 w-3.5" />
        {hasDownloads && (
          <span className="absolute -top-1 -right-1 inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 font-mono text-[9px] font-bold leading-none tabular-nums text-slate-950">
            {downloadsCount}
          </span>
        )}
      </button>

      {/* Background Activity Icon Button */}
      <button
        type="button"
        onClick={() =>
          setActivePanel((prev) => (prev === "activity" ? null : "activity"))
        }
        aria-expanded={openPanel === "activity"}
        aria-label="Background Activity"
        data-active={hasActivities ? "true" : "false"}
        title={
          hasActivities
            ? `Background Activity (${activitiesCount})`
            : "Background Activity (Idle)"
        }
        className={cn(
          "relative inline-flex h-6 w-7 items-center justify-center rounded-md border transition-colors cursor-pointer",
          !hasActivities
            ? openPanel === "activity"
              ? "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
              : "border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            : openPanel === "activity"
              ? "border-[var(--accent-ai)] bg-[var(--accent-ai)]/20 text-[var(--accent-ai)]"
              : "border-[var(--accent-ai)]/40 bg-[var(--accent-ai)]/10 text-[var(--accent-ai)] hover:bg-[var(--accent-ai)]/20",
        )}
      >
        <Activity className="h-3.5 w-3.5" />
        {hasActivities && (
          <span className="absolute -top-1 -right-1 inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[var(--accent-ai)] px-1 font-mono text-[9px] font-bold leading-none tabular-nums text-white">
            {activitiesCount}
          </span>
        )}
      </button>

      {/* Notifications Bell Button */}
      <button
        type="button"
        onClick={() =>
          setActivePanel((prev) =>
            prev === "notifications" ? null : "notifications",
          )
        }
        aria-expanded={openPanel === "notifications"}
        aria-label="Notifications"
        title={
          unreadNotifications > 0
            ? `Notifications (${unreadNotifications} unread)`
            : "Notifications"
        }
        className={cn(
          "relative inline-flex h-6 w-7 items-center justify-center rounded-md border transition-colors cursor-pointer",
          openPanel === "notifications"
            ? "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
            : "border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]",
        )}
      >
        <Bell className="h-3.5 w-3.5" />
        {unreadNotifications > 0 && (
          <span className="absolute -top-1 -right-1 inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 font-mono text-[9px] font-bold leading-none tabular-nums text-slate-950">
            {unreadNotifications > 99 ? "99+" : unreadNotifications}
          </span>
        )}
      </button>

      {/* Downloads Popover */}
      {openPanel === "downloads" && (
        <div
          role="dialog"
          aria-label="Downloads"
          className="ui-popover-in absolute right-1.5 top-full z-50 mt-1.5 w-[360px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 shadow-2xl select-text"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Downloads{hasDownloads ? ` (${downloadsCount})` : ""}
            </span>
            <button
              type="button"
              onClick={() => setOpenPanel(null)}
              aria-label="Close downloads"
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {!hasDownloads ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-6 text-center">
              <Download className="mb-2 h-5 w-5 text-[var(--text-muted)]" />
              <div className="text-xs font-medium text-[var(--text-primary)]">
                No active downloads
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Engine binary downloads and Emvect app updates will appear here.
              </p>
            </div>
          ) : (
            <div className="max-h-72 space-y-2.5 overflow-y-auto">
              {/* App Update Download */}
              {hasAppUpdateDownload && appUpdate && (
                <div className="space-y-1.5 rounded-lg border border-[var(--status-running)]/30 bg-[var(--bg-surface)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPanel(null);
                        openSettings("about");
                      }}
                      className="min-w-0 truncate text-left text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
                    >
                      Emvect v{appUpdate.version} (App Update)
                    </button>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--status-running)]">
                      {appUpdatePhase === "ready"
                        ? "Ready"
                        : appUpdatePhase === "installing"
                          ? "Installing..."
                          : `${Math.round(appUpdatePercent ?? 0)}%`}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                    <div
                      className={cn(
                        "h-full transition-all duration-150",
                        appUpdatePhase === "ready"
                          ? "bg-[var(--status-running)]"
                          : "bg-[var(--accent-primary)]",
                      )}
                      style={{
                        width: `${Math.min(100, Math.max(4, appUpdatePhase === "ready" ? 100 : (appUpdatePercent ?? 10)))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {appUpdatePhase === "ready"
                        ? "Downloaded & verified"
                        : appUpdateTotalBytes > 0
                          ? (() => {
                              const eta = updateStartRef.current
                                ? formatEta(
                                    estimateEtaSeconds(
                                      appUpdateDownloadedBytes,
                                      appUpdateTotalBytes,
                                      updateStartRef.current.startedAt,
                                      updateStartRef.current.startBytes,
                                      nowMs,
                                    ),
                                  )
                                : null;
                              return `${formatBytes(appUpdateDownloadedBytes)} / ${formatBytes(appUpdateTotalBytes)}${eta ? ` · ${eta}` : ""}`;
                            })()
                          : "Downloading signed installer..."}
                    </span>
                    {appUpdatePhase === "ready" && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-6 px-2 text-[10px]"
                        onClick={() => {
                          setOpenPanel(null);
                          void installDownloadedUpdate();
                        }}
                      >
                        <RotateCw className="h-2.5 w-2.5" />
                        Install & Restart
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* Engine Downloads */}
              {activeInstallList.map((dl) => {
                const displayName =
                  catalog.find((c) => c.engine_type === dl.engine_type)
                    ?.display_name ?? dl.engine_type;
                const isPaused = dl.stage === "paused";
                const canPauseResume =
                  dl.stage === "downloading" || dl.stage === "paused";
                const canCancel =
                  dl.stage === "downloading" || dl.stage === "paused";
                return (
                  <div
                    key={`${dl.engine_type}-${dl.version}`}
                    className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenPanel(null);
                          openStoreEngine(dl.engine_type);
                        }}
                        className="min-w-0 truncate text-left text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
                      >
                        {displayName} v{dl.version}
                      </button>
                      <span className="shrink-0 font-mono text-[10px] text-[var(--accent-primary)]">
                        {isPaused ? "Paused" : `${Math.round(dl.percent)}%`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                      <div
                        className={cn(
                          "h-full transition-all duration-150",
                          isPaused
                            ? "bg-[var(--status-starting)]"
                            : "bg-[var(--accent-primary)]",
                        )}
                        style={{
                          width: `${Math.min(100, Math.max(2, dl.percent))}%`,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                        {dl.total_bytes > 0
                          ? (() => {
                              const key = `${dl.engine_type}-${dl.version}`;
                              const start = downloadStartRef.current.get(key);
                              const eta =
                                dl.stage === "downloading" && start
                                  ? formatEta(
                                      estimateEtaSeconds(
                                        dl.downloaded_bytes,
                                        dl.total_bytes,
                                        start.startedAt,
                                        start.startBytes,
                                        nowMs,
                                      ),
                                    )
                                  : null;
                              return `${formatBytes(dl.downloaded_bytes)} / ${formatBytes(dl.total_bytes)}${eta ? ` · ${eta}` : ""}`;
                            })()
                          : dl.message}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {canPauseResume && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-[10px]"
                            onClick={() =>
                              void (isPaused
                                ? resumeInstall(dl.engine_type, dl.version)
                                : pauseInstall(dl.engine_type, dl.version))
                            }
                          >
                            {isPaused ? (
                              <>
                                <Play className="h-2.5 w-2.5" />
                                Resume
                              </>
                            ) : (
                              <>
                                <Pause className="h-2.5 w-2.5" />
                                Pause
                              </>
                            )}
                          </Button>
                        )}
                        {canCancel && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-[10px] text-[var(--status-error)]"
                            onClick={() =>
                              void cancelInstall(dl.engine_type, dl.version)
                            }
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                            Stop
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Background Activity Popover */}
      {openPanel === "activity" && (
        <div
          role="dialog"
          aria-label="Background Activity"
          className="ui-popover-in absolute right-1.5 top-full z-50 mt-1.5 w-[360px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 shadow-2xl select-text"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Background Activity{hasActivities ? ` (${activitiesCount})` : ""}
            </span>
            <button
              type="button"
              onClick={() => setOpenPanel(null)}
              aria-label="Close background activity"
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {!hasActivities ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-6 text-center">
              <Activity className="mb-2 h-5 w-5 text-[var(--text-muted)]" />
              <div className="text-xs font-medium text-[var(--text-primary)]">
                No active background activity
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Document ingestion, imports, exports, uninstalls, backups, and migrations will appear here.
              </p>
            </div>
          ) : (
            <div className="max-h-72 space-y-2.5 overflow-y-auto">
              {/* Active Collection Migration */}
              {activeMigration && (
                <div className="space-y-1.5 rounded-lg border border-[var(--accent-primary)]/35 bg-[var(--bg-surface)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent-primary)]" />
                      <span className="truncate">
                        Migrating {activeMigration.sourceCollection} →{" "}
                        {activeMigration.destCollection}
                      </span>
                    </span>
                    {activeMigration.progress &&
                      activeMigration.progress.total > 0 && (
                        <span className="shrink-0 font-mono text-[10px] text-[var(--accent-primary)]">
                          {activeMigration.progress.processed.toLocaleString()}/
                          {activeMigration.progress.total.toLocaleString()} (
                          {Math.min(
                            100,
                            Math.round(
                              (activeMigration.progress.processed /
                                activeMigration.progress.total) *
                                100,
                            ),
                          )}
                          %)
                          {(() => {
                            const eta = formatEta(
                              estimateEtaSeconds(
                                activeMigration.progress.processed,
                                activeMigration.progress.total,
                                activeMigration.startedAt,
                                0,
                                nowMs,
                              ),
                            );
                            return eta ? ` · ${eta}` : "";
                          })()}
                        </span>
                      )}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                    <div
                      className={cn(
                        "h-full rounded-full bg-[var(--accent-primary)] transition-all duration-150",
                        (!activeMigration.progress ||
                          activeMigration.progress.total <= 0) &&
                          "w-1/3 animate-pulse",
                      )}
                      style={
                        activeMigration.progress &&
                        activeMigration.progress.total > 0
                          ? {
                              width: `${Math.min(
                                100,
                                Math.max(
                                  4,
                                  (activeMigration.progress.processed /
                                    activeMigration.progress.total) *
                                    100,
                                ),
                              )}%`,
                            }
                          : undefined
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[10px] text-[var(--text-muted)]">
                      {activeMigration.progress?.message ||
                        `Destination: ${activeMigration.destLabel}`}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={activeMigration.cancelling}
                        className="h-6 px-2 text-[10px] text-[var(--status-error)]"
                        onClick={() => void stopMigration()}
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                        {activeMigration.cancelling ? "Stopping..." : "Stop"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 shrink-0 px-2 text-[10px]"
                        onClick={() => {
                          setOpenPanel(null);
                          setActiveSection("migrations");
                        }}
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        Open
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Active Transfer / Document Ingestion */}
              {activeTransferJob && (
                <div className="space-y-1.5 rounded-lg border border-[var(--accent-ai)]/35 bg-[var(--bg-surface)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent-ai)]" />
                      <span className="truncate">
                        {activeTransferJob.kind === "documents"
                          ? "Ingesting"
                          : activeTransferJob.kind === "import"
                            ? "Importing"
                            : "Exporting"}{" "}
                        {activeTransferJob.collection}
                      </span>
                    </span>
                    {activeTransferJob.progress &&
                      activeTransferJob.progress.total > 0 && (
                        <span className="shrink-0 font-mono text-[10px] text-[var(--accent-ai)]">
                          {activeTransferJob.progress.processed}/
                          {activeTransferJob.progress.total} (
                          {Math.round(
                            (activeTransferJob.progress.processed /
                              activeTransferJob.progress.total) *
                              100,
                          )}
                          %)
                          {(() => {
                            const eta = formatEta(
                              estimateEtaSeconds(
                                activeTransferJob.progress.processed,
                                activeTransferJob.progress.total,
                                activeTransferJob.startedAt,
                                0,
                                nowMs,
                              ),
                            );
                            return eta ? ` · ${eta}` : "";
                          })()}
                        </span>
                      )}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                    <div
                      className={cn(
                        "h-full rounded-full bg-[var(--accent-ai)] transition-all duration-150",
                        (!activeTransferJob.progress ||
                          activeTransferJob.progress.total <= 0) &&
                          "w-1/3 animate-pulse",
                      )}
                      style={
                        activeTransferJob.progress &&
                        activeTransferJob.progress.total > 0
                          ? {
                              width: `${Math.min(
                                100,
                                Math.max(
                                  4,
                                  (activeTransferJob.progress.processed /
                                    activeTransferJob.progress.total) *
                                    100,
                                ),
                              )}%`,
                            }
                          : undefined
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[10px] text-[var(--text-muted)]">
                      {activeTransferJob.progress?.message || "Processing..."}
                    </span>
                    {onOpenActiveTransfer && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 shrink-0 px-2 text-[10px]"
                        onClick={() => {
                          setOpenPanel(null);
                          onOpenActiveTransfer();
                        }}
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        Open Dialog
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* Active Engine Cleanup (while scanning unused binaries) */}
              {showGenericCleanup && (
                <div className="space-y-1.5 rounded-lg border border-[var(--status-error)]/35 bg-[var(--bg-surface)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Trash2 className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
                      <span className="truncate">
                        Cleaning up unused engines
                      </span>
                    </span>
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-error)]" />
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                    <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--status-error)]" />
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Removing unused engine binaries from disk...
                  </div>
                </div>
              )}

              {/* Active Engine Uninstalls */}
              {uninstallingList.map((u) => (
                <div
                  key={u.installedId}
                  className="space-y-1.5 rounded-lg border border-[var(--status-error)]/35 bg-[var(--bg-surface)] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Trash2 className="h-3 w-3 shrink-0 text-[var(--status-error)]" />
                      <span className="truncate">
                        Uninstalling {u.displayName} v{u.version}
                      </span>
                    </span>
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-error)]" />
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                    <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--status-error)]" />
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Removing engine binaries from disk...
                  </div>
                </div>
              ))}

              {/* Other Background Tasks (Backup, Restore, Migration) */}
              {backgroundTasks.map((task) => {
                const elapsedSec = Math.max(
                  0,
                  Math.floor((nowMs - task.startedAt) / 1000),
                );
                return (
                  <div
                    key={task.id}
                    className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent-secondary)]" />
                        <span className="truncate">{task.title}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                        {formatUptime(elapsedSec)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                      <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--accent-secondary)]" />
                    </div>
                    {task.detail && (
                      <div className="truncate text-[10px] text-[var(--text-muted)]">
                        {task.detail}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Notifications Popover (same anchored design as Downloads & Background Activity) */}
      {openPanel === "notifications" && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="ui-popover-in absolute right-1.5 top-full z-50 mt-1.5 w-[380px] max-w-[calc(100vw-1rem)] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 shadow-2xl select-text"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Notifications
              {notificationItems.length > 0
                ? ` (${notificationItems.length})`
                : ""}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={unreadNotifications === 0}
                onClick={markAllNotificationsRead}
                title="Mark all as read"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)]"
              >
                <CheckCheck className="h-3 w-3" />
                Read all
              </button>
              <button
                type="button"
                disabled={notificationItems.length === 0}
                onClick={clearAllNotifications}
                title="Clear all notifications"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--status-error)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)]"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                aria-label="Close notifications"
                className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Filter notifications"
            className="mb-2.5 flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]"
          >
            {(["all", "error", "success", "info"] as const).map((tab) => {
              const count =
                tab === "all"
                  ? notificationItems.length
                  : notificationItems.filter((n) => n.kind === tab).length;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={notiFilter === tab}
                  onClick={() => setNotiFilter(tab)}
                  className={cn(
                    "flex-1 rounded-md px-1.5 py-1 font-medium capitalize transition-colors cursor-pointer",
                    notiFilter === tab
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {tab} ({count})
                </button>
              );
            })}
          </div>

          {filteredNotifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-6 text-center">
              <Bell className="mb-2 h-5 w-5 text-[var(--text-muted)]" />
              <div className="text-xs font-medium text-[var(--text-primary)]">
                No notifications
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Alerts, ingestion summaries, and full error messages will appear
                here.
              </p>
            </div>
          ) : (
            <div className="max-h-80 space-y-2 overflow-y-auto pr-0.5">
              {filteredNotifications.map((item) => {
                const isFocused = focusedNotificationId === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (!item.read) markNotificationRead(item.id);
                    }}
                    className={cn(
                      "space-y-1 rounded-lg border bg-[var(--bg-surface)] p-2.5 text-xs transition-colors",
                      isFocused
                        ? "border-[var(--accent-primary)]"
                        : item.kind === "error" && !item.read
                          ? "border-[var(--status-error)]/40"
                          : "border-[var(--border-subtle)]",
                    )}
                  >
                    <div className="flex items-start gap-2">
                      {item.kind === "success" ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
                      ) : item.kind === "error" ? (
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
                      ) : (
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-secondary)]" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="break-words text-[11px] font-semibold text-[var(--text-primary)]">
                            {item.title}
                          </span>
                          <span className="shrink-0 font-mono text-[9px] text-[var(--text-muted)]">
                            {formatRelativeTime(item.createdAt)}
                          </span>
                        </div>
                        {item.description && (
                          <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[var(--text-secondary)]">
                            {item.description}
                          </p>
                        )}
                        <div className="mt-1.5 flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const full = item.description
                                ? `${item.title}\n${item.description}`
                                : item.title;
                              void navigator.clipboard
                                .writeText(full)
                                .then(() => {
                                  setCopiedNotiId(item.id);
                                  window.setTimeout(() => {
                                    setCopiedNotiId((cur) =>
                                      cur === item.id ? null : cur,
                                    );
                                  }, 1500);
                                })
                                .catch(() => {});
                            }}
                            className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <ClipboardCopy className="h-2.5 w-2.5" />
                            {copiedNotiId === item.id ? "Copied" : "Copy"}
                          </button>
                          {item.kind === "error" && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActivePanel(null);
                                openSettings("diagnostics");
                              }}
                              className="inline-flex items-center gap-1 text-[10px] text-[var(--accent-primary)] hover:underline cursor-pointer"
                            >
                              <Bug className="h-2.5 w-2.5" />
                              Debug Logs
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeNotification(item.id);
                            }}
                            className="ml-auto text-[10px] text-[var(--text-muted)] hover:text-[var(--status-error)] cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

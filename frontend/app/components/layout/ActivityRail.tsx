import * as React from "react";
import { Boxes, Database, PackagePlus, Repeat2, Settings } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  useAppStore,
} from "@/stores/useAppStore";
import { useRuntimeStore } from "@/stores/useRuntimeStore";
import { useTabsStore } from "@/stores/useTabsStore";
import { useTransferStore } from "@/stores/useTransferStore";
import { useUpdaterStore } from "@/stores/useUpdaterStore";
import type { ActivitySection } from "@/types/system";

interface MenuItem {
  id: ActivitySection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const MENU_ITEMS: readonly MenuItem[] = [
  { id: "explorer", label: "Explorer", icon: Database },
  { id: "runtimes", label: "Local Runtimes", icon: Boxes },
  { id: "store", label: "Engine Store", icon: PackagePlus },
  { id: "migrations", label: "Migrations", icon: Repeat2 },
];

export function ActivityRail() {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const setSelectedStoreEngine = useAppStore((s) => s.setSelectedStoreEngine);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const toggleSettings = useAppStore((s) => s.toggleSettings);
  const appStatus = useAppStore((s) => s.appStatus);
  const instancesCount = useRuntimeStore((s) => s.instances.length);
  const runningCount = useRuntimeStore((s) => s.runningCount);
  const setSelectedConnectionKey = useRuntimeStore(
    (s) => s.setSelectedConnectionKey,
  );
  const remoteCount = useTabsStore((s) => s.remoteConnections.length);
  const setActiveTabId = useTabsStore((s) => s.setActiveTabId);
  const activeMigration = useTransferStore((s) => s.activeMigration);
  const updateAvailable = useUpdaterStore(
    (s) =>
      Boolean(s.availableUpdate) &&
      (s.phase === "available" || s.phase === "ready"),
  );

  const [resizing, setResizing] = React.useState(false);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    setResizing(true);
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const handleMove = (ev: PointerEvent) => {
      setSidebarWidth(startWidth + (ev.clientX - startX));
    };

    const handleUp = () => {
      setResizing(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  const collapsed = !sidebarOpen;
  const totalConnections = instancesCount + remoteCount;
  const isMac = appStatus?.platform.os === "macos";
  const settingsShortcut = isMac ? "⌘," : "Ctrl+,";

  const handleItemClick = (id: ActivitySection) => {
    if (id === "explorer" && activeSection === "explorer") {
      setSelectedConnectionKey(null);
      setActiveTabId(null);
      return;
    }
    if (id === "store" && activeSection === "store") {
      setSelectedStoreEngine(null);
      return;
    }
    setActiveSection(id);
  };

  return (
    <aside
      aria-label="Primary Navigation"
      data-collapsed={collapsed ? "true" : "false"}
      style={{ width: `${collapsed ? 52 : sidebarWidth}px` }}
      className={cn(
        "relative flex h-full shrink-0 flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] py-3 select-none",
        collapsed ? "px-1.5" : "px-2.5",
        !resizing && "transition-[width] duration-150",
      )}
    >
      <div className="space-y-1">
        {!collapsed && (
          <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Workspace
          </div>
        )}
        <nav className="flex flex-col gap-1">
          {MENU_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleItemClick(item.id)}
                aria-current={active ? "page" : undefined}
                aria-label={item.label}
                title={collapsed ? item.label : undefined}
                className={cn(
                  "relative flex w-full items-center rounded-lg py-2 text-left text-xs font-medium transition-colors cursor-pointer",
                  collapsed
                    ? "justify-center px-0"
                    : "justify-between gap-2 px-2.5",
                  active
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]",
                )}
              >
                {active && (
                  <span className="absolute left-0 h-4 w-[3px] rounded-r bg-[var(--accent-primary)]" />
                )}
                <span
                  className={cn(
                    "flex min-w-0 items-center",
                    !collapsed && "gap-2.5",
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      active
                        ? "text-[var(--accent-primary)]"
                        : "text-[var(--text-muted)]",
                    )}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>

                {collapsed ? (
                  <>
                    {item.id === "runtimes" && runningCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[var(--status-running)]"
                      />
                    )}
                    {item.id === "migrations" && activeMigration && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-primary)]"
                      />
                    )}
                  </>
                ) : (
                  <>
                    {item.id === "explorer" && totalConnections > 0 && (
                      <span className="inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)]">
                        {totalConnections}
                      </span>
                    )}

                    {item.id === "runtimes" && runningCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-running)]/30 bg-[var(--status-running)]/15 px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--status-running)]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-running)]" />
                        {runningCount}
                      </span>
                    )}

                    {item.id === "migrations" && activeMigration && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/15 px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--accent-primary)]">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-primary)]" />
                        {activeMigration.progress &&
                        activeMigration.progress.total > 0
                          ? `${Math.min(
                              100,
                              Math.round(
                                (activeMigration.progress.processed /
                                  activeMigration.progress.total) *
                                  100,
                              ),
                            )}%`
                          : "..."}
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-[var(--border-subtle)] pt-2.5">
        <button
          type="button"
          onClick={toggleSettings}
          aria-pressed={settingsOpen}
          aria-label="Settings"
          title={collapsed ? `Settings (${settingsShortcut})` : undefined}
          className={cn(
            "relative flex w-full items-center rounded-lg py-2 text-left text-xs font-medium transition-colors cursor-pointer",
            collapsed
              ? "justify-center px-0"
              : "justify-between gap-2 px-2.5",
            settingsOpen
              ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]",
          )}
        >
          <span
            className={cn(
              "flex min-w-0 items-center",
              !collapsed && "gap-2.5",
            )}
          >
            <Settings
              className={cn(
                "h-4 w-4 shrink-0",
                settingsOpen
                  ? "text-[var(--accent-primary)]"
                  : "text-[var(--text-muted)]",
              )}
            />
            {!collapsed && <span className="truncate">Settings</span>}
          </span>
          {collapsed ? (
            updateAvailable && (
              <span
                title="Update available"
                aria-label="Update available"
                className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[var(--status-running)]"
              />
            )
          ) : (
            <span className="flex items-center gap-1.5">
              {updateAvailable && (
                <span
                  title="Update available"
                  aria-label="Update available"
                  className="h-2 w-2 rounded-full bg-[var(--status-running)]"
                />
              )}
              <span className="font-mono text-[10px] leading-none text-[var(--text-muted)]">
                {settingsShortcut}
              </span>
            </span>
          )}
        </button>
      </div>

      {/* Drag-to-Resize Handle (expanded only) */}
      {!collapsed && (
        <div
          role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={MAX_SIDEBAR_WIDTH}
        aria-valuenow={sidebarWidth}
        tabIndex={0}
        title="Drag to resize sidebar (double-click to reset)"
        onPointerDown={handleResizePointerDown}
        onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            setSidebarWidth(sidebarWidth - 8);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            setSidebarWidth(sidebarWidth + 8);
          } else if (e.key === "Home") {
            e.preventDefault();
            setSidebarWidth(MIN_SIDEBAR_WIDTH);
          } else if (e.key === "End") {
            e.preventDefault();
            setSidebarWidth(MAX_SIDEBAR_WIDTH);
          }
        }}
        className={cn(
          "absolute top-0 right-0 bottom-0 z-20 w-1.5 translate-x-1/2 cursor-col-resize transition-colors focus:outline-none",
          resizing
            ? "bg-[var(--accent-primary)]/60"
            : "bg-transparent hover:bg-[var(--accent-primary)]/40 focus-visible:bg-[var(--accent-primary)]/60",
        )}
      />
      )}
    </aside>
  );
}

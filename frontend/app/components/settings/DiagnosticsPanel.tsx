import * as React from "react";
import {
  Bug,
  CheckCircle2,
  ClipboardCopy,
  Database,
  FolderOpen,
  HardDrive,
  Laptop,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  clearDebugLogs,
  getDebugLogs,
  getDiagnostics,
  isTauriRuntime,
  openDataPath,
  setDebugLogging,
} from "@/ipc/system";
import { debugLog } from "@/lib/debugLog";
import { formatBytes, formatRamMb, formatUptime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/useAppStore";
import type { DebugLogEntry, DiagnosticsReport } from "@/types/system";

function clampPercent(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(100, Math.max(0, val));
}

function MeterBar({
  percent,
  colorClass,
}: {
  percent: number;
  colorClass: string;
}) {
  const pct = clampPercent(percent);
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
      <div
        className={cn("h-full rounded-full transition-all", colorClass)}
        style={{ width: `${Math.max(pct > 0 ? 2 : 0, pct)}%` }}
      />
    </div>
  );
}

function buildMarkdownReport(d: DiagnosticsReport): string {
  const dbTotalBytes =
    d.database.db_bytes + d.database.wal_bytes + d.database.shm_bytes;
  const lines = [
    "# Emvect Diagnostic Report",
    "",
    "## Application",
    `- Version: v${d.app.version}`,
    `- Uptime: ${formatUptime(d.app.uptime_secs)}`,
    "",
    "## Host Environment",
    `- OS: ${d.host.os_version} (${d.host.arch})`,
    `- CPU: ${d.host.cpu_brand} (${d.host.cpu_cores} cores, ${d.host.cpu_percent.toFixed(1)}% load)`,
    `- Memory: ${formatRamMb(d.host.memory_used_bytes)} / ${formatRamMb(d.host.memory_total_bytes)}`,
    `- Data Disk: ${formatBytes(d.host.disk_available_bytes)} free / ${formatBytes(d.host.disk_total_bytes)}`,
    "",
    "## Health & Storage",
    `- Local Registry: ${d.database.quick_check} (${formatBytes(dbTotalBytes)})`,
    `- Credential Store: ${d.keyring.backend_name} (${d.keyring.stored_secret_refs} stored secret(s))`,
    `- Engine Catalog: ${d.manifest.engine_count} engines (updated ${d.manifest.updated_at})`,
    "",
    "## Data Locations",
    `- Data Root: ${d.paths.data_dir}`,
    `- Engine Binaries: ${d.paths.bin_dir}`,
    `- Instances: ${d.paths.instances_dir}`,
    `- Registry DB: ${d.paths.db_path}`,
  ];
  return lines.join("\n");
}

function StatTile({
  label,
  value,
  mono = true,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
      <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
      <div
        className={cn(
          "mt-1 text-xs font-medium text-[var(--text-primary)] break-words",
          mono && "font-mono",
        )}
      >
        {value}
      </div>
    </div>
  );
}

export function DiagnosticsPanel() {
  const appStatus = useAppStore((s) => s.appStatus);
  const setAppStatus = useAppStore((s) => s.setAppStatus);

  const [report, setReport] = React.useState<DiagnosticsReport | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [debugBusy, setDebugBusy] = React.useState(false);
  const [logs, setLogs] = React.useState<DebugLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = React.useState(false);
  const [logLevelFilter, setLogLevelFilter] = React.useState<string>("all");
  const [logSearch, setLogSearch] = React.useState("");

  const debugEnabled = Boolean(appStatus?.debug_logging_enabled);

  const loadLogs = React.useCallback(async () => {
    setLogsLoading(true);
    try {
      const entries = isTauriRuntime()
        ? await getDebugLogs(300)
        : debugLog.getLocalEntries();
      setLogs(entries);
    } catch {
      setLogs(debugLog.getLocalEntries());
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const handleToggleDebugLogging = async () => {
    if (debugBusy) return;
    setDebugBusy(true);
    try {
      const confirmed = await setDebugLogging(!debugEnabled);
      if (appStatus) {
        setAppStatus({ ...appStatus, debug_logging_enabled: confirmed });
      }
      toast.success(
        confirmed ? "Debug logging enabled" : "Debug logging disabled",
        confirmed
          ? "Verbose IPC, scan, and visualizer events are now written to emvect-debug.log."
          : "Errors and crashes will still be recorded automatically.",
      );
      await loadLogs();
    } catch (err: unknown) {
      toast.error(
        "Failed to update debug logging",
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setDebugBusy(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await clearDebugLogs();
      debugLog.clearLocalEntries();
      setLogs([]);
      toast.success("Debug logs cleared");
    } catch (err: unknown) {
      toast.error(
        "Failed to clear debug logs",
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const handleCopyLogs = async () => {
    const formatted = filteredLogs
      .map((entry) => {
        const ts = new Date(entry.timestamp_ms).toISOString();
        const details = entry.details ? `\n  ${entry.details}` : "";
        return `[${ts}] [${entry.level.toUpperCase()}] [${entry.source}] ${entry.message}${details}`;
      })
      .join("\n");
    try {
      await navigator.clipboard.writeText(formatted || "(No debug log entries)");
      toast.success("Debug logs copied to clipboard");
    } catch {
      toast.error("Failed to copy debug logs");
    }
  };

  const filteredLogs = React.useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((entry) => {
      if (logLevelFilter !== "all" && entry.level !== logLevelFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q) ||
        (entry.details?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [logs, logLevelFilter, logSearch]);

  const loadDiagnostics = React.useCallback(async (manual = false) => {
    setLoading(true);
    setError(null);
    const minSpin = manual
      ? new Promise((resolve) => window.setTimeout(resolve, 400))
      : Promise.resolve();
    try {
      const [next] = await Promise.all([getDiagnostics(), minSpin]);
      setReport(next);
      if (manual) {
        toast.success("Diagnostics refreshed");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadDiagnostics();
    void loadLogs();
  }, [loadDiagnostics, loadLogs]);

  const handleCopyReport = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(buildMarkdownReport(report));
      toast.success(
        "Diagnostic report copied",
        "Sanitized Markdown summary copied (no secrets included).",
      );
    } catch {
      toast.error("Failed to copy diagnostic report");
    }
  };

  const handleCopyPath = async (label: string, path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      toast.success(`Copied ${label} path`);
    } catch {
      toast.error("Copy failed");
    }
  };

  const handleOpenFolder = async (path?: string) => {
    try {
      await openDataPath(path);
    } catch (err: unknown) {
      toast.error(
        "Unable to open folder",
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const hostRamPct =
    report && report.host.memory_total_bytes > 0
      ? (report.host.memory_used_bytes / report.host.memory_total_bytes) * 100
      : 0;
  const hostDiskUsed = report
    ? Math.max(
        0,
        report.host.disk_total_bytes - report.host.disk_available_bytes,
      )
    : 0;
  const hostDiskPct =
    report && report.host.disk_total_bytes > 0
      ? (hostDiskUsed / report.host.disk_total_bytes) * 100
      : 0;

  const isHealthy = Boolean(report && report.database.quick_check === "ok");
  const dbTotalBytes = report
    ? report.database.db_bytes +
      report.database.wal_bytes +
      report.database.shm_bytes
    : 0;

  return (
    <div className="space-y-4">
      {/* Top Action & Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {report ? (
            <Badge variant={isHealthy ? "running" : "error"}>
              {isHealthy ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <ShieldAlert className="h-3 w-3" />
              )}
              {isHealthy ? "All Systems Healthy" : "Database Integrity Issue"}
            </Badge>
          ) : (
            <Badge variant="default">Checking...</Badge>
          )}
          {report && (
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              v{report.app.version} · Up {formatUptime(report.app.uptime_secs)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadDiagnostics(true)}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!report}
            onClick={() => void handleCopyReport()}
          >
            <ClipboardCopy className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />
            Copy Report
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleOpenFolder()}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Open Data Dir
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-4 py-3 text-xs text-[var(--status-error)]">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <>
          {/* System Resources */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Laptop className="h-4 w-4 text-[var(--accent-secondary)]" />
                System Resources
              </div>
              <Badge variant="default" className="font-mono text-[11px]">
                {report.host.os_name} · {report.host.arch}
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="text-[var(--text-secondary)]">CPU Load</span>
                  <span className="font-mono font-semibold text-[var(--text-primary)]">
                    {report.host.cpu_percent.toFixed(1)}%
                  </span>
                </div>
                <MeterBar
                  percent={report.host.cpu_percent}
                  colorClass="bg-[var(--accent-secondary)]"
                />
                <div className="mt-2 text-[11px] text-[var(--text-muted)]">
                  {report.host.cpu_cores} logical cores
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="text-[var(--text-secondary)]">
                    System Memory
                  </span>
                  <span className="font-mono font-semibold text-[var(--text-primary)]">
                    {Math.round(hostRamPct)}%
                  </span>
                </div>
                <MeterBar
                  percent={hostRamPct}
                  colorClass="bg-[var(--accent-ai)]"
                />
                <div className="mt-2 font-mono text-[11px] text-[var(--text-muted)]">
                  {formatRamMb(report.host.memory_used_bytes)} /{" "}
                  {formatRamMb(report.host.memory_total_bytes)}
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Data Disk
                  </span>
                  <span className="font-mono font-semibold text-[var(--text-primary)]">
                    {Math.round(hostDiskPct)}% used
                  </span>
                </div>
                <MeterBar
                  percent={hostDiskPct}
                  colorClass="bg-[var(--accent-primary)]"
                />
                <div className="mt-2 font-mono text-[11px] text-[var(--text-muted)]">
                  {formatBytes(report.host.disk_available_bytes)} free /{" "}
                  {formatBytes(report.host.disk_total_bytes)}
                </div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <StatTile
                label="Operating System"
                mono={false}
                value={report.host.os_version}
              />
              <StatTile
                label="Processor"
                mono={false}
                value={report.host.cpu_brand}
              />
            </div>
          </section>

          {/* Health & Security */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-[var(--accent-primary)]" />
              Health & Security
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <Database className="h-3.5 w-3.5 text-[var(--accent-ai)]" />
                    Local Registry (app.db)
                  </span>
                  <Badge
                    variant={
                      report.database.quick_check === "ok" ? "running" : "error"
                    }
                  >
                    {report.database.quick_check === "ok"
                      ? "Healthy"
                      : report.database.quick_check}
                  </Badge>
                </div>
                <div className="mt-2 font-mono text-xs font-medium text-[var(--text-primary)]">
                  {formatBytes(dbTotalBytes)}
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  Credential Store
                </div>
                <div className="mt-1.5 text-xs font-medium text-[var(--text-primary)]">
                  {report.keyring.backend_name}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                  {report.keyring.stored_secret_refs} stored secret(s)
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  Engine Catalog
                </div>
                <div className="mt-1.5 font-mono text-xs font-medium text-[var(--text-primary)]">
                  {report.manifest.engine_count} engines
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                  Updated {report.manifest.updated_at}
                </div>
              </div>
            </div>
          </section>

          {/* Debug Logging & Application Logs */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                  <Bug className="h-4 w-4 text-[var(--accent-ai)]" />
                  Debug Mode &amp; Application Logs
                  <Badge variant={debugEnabled ? "running" : "default"}>
                    {debugEnabled ? "Debug On" : "Errors Only"}
                  </Badge>
                </div>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Errors and UI crashes are always captured. Enable Debug Mode to
                  record verbose scan, IPC, and 2D/3D visualizer traces to{" "}
                  <code className="font-mono text-[11px]">emvect-debug.log</code>.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={debugEnabled}
                aria-label="Toggle Debug Logging Mode"
                disabled={debugBusy}
                onClick={() => void handleToggleDebugLogging()}
                className={cn(
                  "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] disabled:opacity-50 cursor-pointer",
                  debugEnabled
                    ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-canvas)]",
                )}
              >
                <span
                  className={cn(
                    "inline-block h-4 w-4 transform rounded-full transition-transform",
                    debugEnabled
                      ? "translate-x-6 bg-slate-950"
                      : "translate-x-1 bg-[var(--text-muted)]",
                  )}
                />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px]">
                {(["all", "error", "warn", "info", "debug"] as const).map(
                  (lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setLogLevelFilter(lvl)}
                      className={cn(
                        "rounded px-2 py-0.5 capitalize cursor-pointer",
                        logLevelFilter === lvl
                          ? "bg-[var(--bg-elevated)] font-semibold text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]",
                      )}
                    >
                      {lvl}
                    </button>
                  ),
                )}
              </div>

              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter logs..."
                className="h-7 min-w-[140px] flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)] focus:outline-none"
              />

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={logsLoading}
                onClick={() => void loadLogs()}
              >
                <RefreshCw
                  className={`h-3 w-3 ${logsLoading ? "animate-spin" : ""}`}
                />
                Refresh
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopyLogs()}
              >
                <ClipboardCopy className="h-3 w-3" />
                Copy
              </Button>
              {report.paths.logs_dir && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleOpenFolder(report.paths.logs_dir)}
                >
                  <FolderOpen className="h-3 w-3" />
                  Log Dir
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={logs.length === 0}
                onClick={() => void handleClearLogs()}
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </Button>
            </div>

            <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11px]">
              {filteredLogs.length === 0 ? (
                <div className="py-6 text-center text-[var(--text-muted)]">
                  No log entries matching the current filter.
                </div>
              ) : (
                filteredLogs.map((entry, idx) => (
                  <div
                    key={`${entry.timestamp_ms}-${idx}`}
                    className="rounded border border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]/50 px-2.5 py-1.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
                          entry.level === "error"
                            ? "bg-[var(--status-error)]/20 text-[var(--status-error)]"
                            : entry.level === "warn"
                              ? "bg-[var(--status-warning)]/20 text-[var(--status-warning)]"
                              : entry.level === "debug"
                                ? "bg-[var(--accent-ai)]/20 text-[var(--accent-ai)]"
                                : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
                        )}
                      >
                        {entry.level}
                      </span>
                      <span className="text-[10px] text-[var(--accent-secondary)]">
                        {entry.source}
                      </span>
                      <span className="ml-auto text-[10px] text-[var(--text-muted)]">
                        {new Date(entry.timestamp_ms).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)] select-text">
                      {entry.message}
                    </div>
                    {entry.details && (
                      <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-words text-[10px] text-[var(--text-muted)] select-text">
                        {entry.details}
                      </pre>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Data Locations */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <HardDrive className="h-4 w-4 text-[var(--text-secondary)]" />
              Data Locations
            </div>
            <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              {(
                [
                  { label: "Data Root", path: report.paths.data_dir, dir: true },
                  {
                    label: "Engine Binaries",
                    path: report.paths.bin_dir,
                    dir: true,
                  },
                  {
                    label: "Instances",
                    path: report.paths.instances_dir,
                    dir: true,
                  },
                  {
                    label: "Registry DB",
                    path: report.paths.db_path,
                    dir: false,
                  },
                ] as const
              ).map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <span className="w-28 shrink-0 font-medium text-[var(--text-secondary)]">
                    {item.label}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {item.path}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title={`Copy ${item.label}`}
                      aria-label={`Copy ${item.label} path`}
                      onClick={() =>
                        void handleCopyPath(item.label, item.path)
                      }
                    >
                      <ClipboardCopy className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    </Button>
                    {item.dir && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        title={`Open ${item.label}`}
                        aria-label={`Open ${item.label} folder`}
                        onClick={() => void handleOpenFolder(item.path)}
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

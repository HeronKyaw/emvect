import * as React from "react";
import { AlertTriangle, HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { InstanceStatusBadge } from "@/components/ui/status-badge";
import { formatBytes } from "@/lib/format";
import { useRuntimeStore } from "@/stores/useRuntimeStore";
import { useTransferStore } from "@/stores/useTransferStore";
import type { InstanceStatus } from "@/types/runtime";

export function CompactInstanceDialog() {
  const instanceId = useRuntimeStore((s) => s.compactModalInstanceId);
  const closeCompactModal = useRuntimeStore((s) => s.closeCompactInstanceModal);
  const instances = useRuntimeStore((s) => s.instances);
  const metrics = useRuntimeStore((s) => s.metrics);
  const backgroundTasks = useTransferStore((s) => s.backgroundTasks);

  const instance = React.useMemo(
    () => (instanceId ? instances.find((i) => i.id === instanceId) ?? null : null),
    [instanceId, instances],
  );

  const instMetrics = instance ? metrics[instance.id] : undefined;
  const status: InstanceStatus = instMetrics?.status ?? "stopped";
  const isRunning = status === "running" || status === "starting";
  const diskBytes = instMetrics?.disk_bytes ?? 0;
  const alreadyCompacting = Boolean(
    instance &&
      backgroundTasks.some(
        (t) => t.kind === "compact" && t.resourceKey === `compact:${instance.id}`,
      ),
  );

  const handleConfirm = () => {
    if (!instance || alreadyCompacting) return;
    const targetId = instance.id;
    const targetName = instance.name;
    const runningNow = isRunning;
    closeCompactModal();
    void useTransferStore
      .getState()
      .compactInstanceInBackground(targetId, targetName, runningNow);
  };

  return (
    <Dialog
      open={Boolean(instance)}
      onOpenChange={(next) => {
        if (!next) closeCompactModal();
      }}
      icon={<HardDrive className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />}
      title="Compact Storage"
      description="Reclaim unused disk space left behind after deleting collections or records."
      maxWidthClass="w-[460px]"
    >
      {instance && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {instance.name}
              </span>
              <InstanceStatusBadge status={status} embeddedLabel="Embedded" />
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[var(--text-secondary)]">
              <span className="uppercase text-[var(--accent-secondary)]">
                {instance.engine_type} v{instance.engine_version}
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span>Current Disk: {formatBytes(diskBytes)}</span>
            </div>
          </div>

          {isRunning && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--status-starting)]/40 bg-[var(--status-starting)]/10 p-3 text-xs text-[var(--status-starting)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <div className="font-semibold">
                  Database will be restarted
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  <strong>{instance.name}</strong> is currently running. Emvect
                  will stop it, compact the database files safely in the
                  background, and start it again automatically. Active queries
                  will be briefly interrupted.
                </p>
              </div>
            </div>
          )}

          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            {instance.engine_type === "chroma"
              ? "Runs SQLite WAL checkpoint + VACUUM on chroma.sqlite3 and removes any orphaned HNSW segment folders from deleted collections. Runs in the background so you can keep working."
              : "Runs SQLite WAL checkpoint + VACUUM to shrink database files on disk. Runs in the background so you can keep working."}
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={closeCompactModal}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={alreadyCompacting}
              onClick={handleConfirm}
            >
              {alreadyCompacting
                ? "Compacting..."
                : isRunning
                  ? "Restart & Compact"
                  : "Compact Storage"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

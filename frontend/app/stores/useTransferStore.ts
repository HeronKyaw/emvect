import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { toast } from "@/components/ui/toast";
import { deleteCollection as ipcDeleteCollection } from "@/ipc/explorer";
import {
  compactInstance as ipcCompactInstance,
  supportsInstanceCompaction,
} from "@/ipc/instances";
import { formatBytes } from "@/lib/format";
import { useRuntimeStore } from "@/stores/useRuntimeStore";
import { isTauriRuntime } from "@/ipc/system";
import {
  cancelMigration as ipcCancelMigration,
  migrateCollection,
  type MigrateCollectionRequest,
  type MigrationResult,
  type TransferProgressEvent,
} from "@/ipc/transfer";
import { formatUserError } from "@/lib/errors";
import { useTabsStore } from "@/stores/useTabsStore";
import type { ConnectionTarget } from "@/types/explorer";

export type TransferJobKind = "documents" | "import" | "export";

export type BackgroundTaskKind =
  | "backup"
  | "restore"
  | "migration"
  | "delete"
  | "compact";

export interface BackgroundTask {
  id: string;
  kind: BackgroundTaskKind;
  title: string;
  detail?: string;
  startedAt: number;
  /** Optional key for identifying the target resource (e.g. "local:id:collection") */
  resourceKey?: string;
}

export interface ActiveTransferJob {
  id: string;
  kind: TransferJobKind;
  connectionKey: string | null;
  target: ConnectionTarget | null;
  collection: string;
  readOnly: boolean;
  progress: TransferProgressEvent | null;
  startedAt: number;
}

export interface ActiveMigrationJob {
  id: string;
  sourceLabel: string;
  sourceEngine: string;
  sourceCollection: string;
  destKey: string;
  destTarget: ConnectionTarget;
  destLabel: string;
  destEngine: string;
  destCollection: string;
  progress: TransferProgressEvent | null;
  cancelling: boolean;
  startedAt: number;
}

export interface MigrationRunRecord {
  id: string;
  sourceLabel: string;
  sourceEngine: string;
  sourceCollection: string;
  destKey: string;
  destTarget: ConnectionTarget;
  destLabel: string;
  destEngine: string;
  destCollection: string;
  result: MigrationResult;
  finishedAt: string;
}

interface TransferState {
  activeJob: ActiveTransferJob | null;
  activeMigration: ActiveMigrationJob | null;
  migrationHistory: MigrationRunRecord[];
  backgroundTasks: BackgroundTask[];
  startJob: (
    job: Omit<ActiveTransferJob, "id" | "progress" | "startedAt">,
  ) => string;
  updateProgress: (event: TransferProgressEvent) => void;
  clearJob: (jobId?: string) => void;
  runMigration: (
    meta: Omit<ActiveMigrationJob, "id" | "progress" | "cancelling" | "startedAt">,
    request: MigrateCollectionRequest,
  ) => Promise<MigrationResult>;
  stopMigration: () => Promise<void>;
  deleteCollectionInBackground: (
    connectionKey: string,
    target: ConnectionTarget,
    collection: string,
    connectionName: string,
  ) => Promise<boolean>;
  compactInstanceInBackground: (
    instanceId: string,
    instanceName: string,
    wasRunning: boolean,
  ) => Promise<boolean>;
  startBackgroundTask: (
    task: Omit<BackgroundTask, "id" | "startedAt">,
  ) => string;
  finishBackgroundTask: (taskId: string) => void;
}

export const useTransferStore = create<TransferState>((set, get) => ({
  activeJob: null,
  activeMigration: null,
  migrationHistory: [],
  backgroundTasks: [],

  startJob: (job) => {
    const id = `transfer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set({
      activeJob: {
        ...job,
        id,
        progress: null,
        startedAt: Date.now(),
      },
    });
    return id;
  },

  updateProgress: (event) =>
    set((state) => {
      if (event.kind === "migrate") {
        if (!state.activeMigration) return state;
        return {
          activeMigration: {
            ...state.activeMigration,
            progress: event,
          },
        };
      }
      if (!state.activeJob) return state;
      return {
        activeJob: {
          ...state.activeJob,
          progress: event,
        },
      };
    }),

  clearJob: (jobId) =>
    set((state) => {
      if (!state.activeJob) return state;
      if (jobId && state.activeJob.id !== jobId) return state;
      return { activeJob: null };
    }),

  runMigration: async (meta, request) => {
    const id = `mig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set({
      activeMigration: {
        ...meta,
        id,
        progress: null,
        cancelling: false,
        startedAt: Date.now(),
      },
    });

    try {
      const res = await migrateCollection(request);
      const record: MigrationRunRecord = {
        id,
        sourceLabel: meta.sourceLabel,
        sourceEngine: meta.sourceEngine,
        sourceCollection: meta.sourceCollection,
        destKey: meta.destKey,
        destTarget: meta.destTarget,
        destLabel: meta.destLabel,
        destEngine: meta.destEngine,
        destCollection: meta.destCollection,
        result: res,
        finishedAt: new Date().toLocaleTimeString(),
      };
      set((state) => ({
        activeMigration:
          state.activeMigration?.id === id ? null : state.activeMigration,
        migrationHistory: [record, ...state.migrationHistory].slice(0, 50),
      }));

      void useTabsStore
        .getState()
        .refreshConnectionCollections(meta.destKey, meta.destTarget);

      if (res.cancelled) {
        toast.info(
          `Migration stopped (${res.migrated.toLocaleString()} migrated)`,
          `Stopped before completing ${meta.sourceCollection} → ${meta.destCollection}`,
          { persist: true },
        );
      } else if (res.failed === 0) {
        toast.success(
          `Migrated ${res.migrated.toLocaleString()} records`,
          `Moved to ${meta.destLabel} · ${meta.destCollection}`,
          { persist: true },
        );
      } else {
        toast.error(
          `Migrated ${res.migrated.toLocaleString()} with ${res.failed.toLocaleString()} failure(s)`,
          res.errors[0] ?? "Inspect migration summary for details.",
        );
      }
      return res;
    } catch (err: unknown) {
      if (get().activeMigration?.id === id) {
        set({ activeMigration: null });
      }
      toast.error("Migration failed", formatUserError(err));
      throw err;
    }
  },

  stopMigration: async () => {
    const current = get().activeMigration;
    if (!current || current.cancelling) return;
    set((state) =>
      state.activeMigration
        ? { activeMigration: { ...state.activeMigration, cancelling: true } }
        : state,
    );
    try {
      await ipcCancelMigration();
    } catch (err: unknown) {
      toast.error("Failed to stop migration", formatUserError(err));
    }
  },

  deleteCollectionInBackground: async (
    connectionKey,
    target,
    collection,
    connectionName,
  ) => {
    const resourceKey = `${connectionKey}:${collection}`;
    if (
      get().backgroundTasks.some(
        (t) => t.kind === "delete" && t.resourceKey === resourceKey,
      )
    ) {
      return false;
    }

    const taskId = get().startBackgroundTask({
      kind: "delete",
      title: `Deleting ${collection}`,
      detail: `Removing collection from ${connectionName}. Large collections may take a moment...`,
      resourceKey,
    });
    toast.info(
      `Deleting "${collection}"...`,
      "Large collections may take a moment. You can keep working while it finishes in the background.",
    );

    try {
      await ipcDeleteCollection(target, collection);
      const tabsState = useTabsStore.getState();
      tabsState.closeTabsForCollection(connectionKey, collection);
      void tabsState.refreshConnectionCollections(connectionKey, target);

      const runtimeState = useRuntimeStore.getState();
      if (target.kind === "local_instance") {
        void runtimeState.refreshInstances();
        const inst = runtimeState.instances.find(
          (i) => i.id === target.instance_id,
        );
        if (inst && supportsInstanceCompaction(inst.engine_type)) {
          toast.success(
            `Deleted collection "${collection}"`,
            `${inst.name} keeps freed SQLite pages on disk until compacted.`,
            {
              persist: true,
              action: {
                label: "Compact Storage",
                onClick: () =>
                  useRuntimeStore.getState().openCompactInstanceModal(inst.id),
              },
            },
          );
          return true;
        }
      }

      toast.success(`Deleted collection "${collection}"`, undefined, {
        persist: true,
      });
      return true;
    } catch (err: unknown) {
      toast.error(`Failed to delete "${collection}"`, formatUserError(err));
      return false;
    } finally {
      get().finishBackgroundTask(taskId);
    }
  },

  compactInstanceInBackground: async (instanceId, instanceName, wasRunning) => {
    const resourceKey = `compact:${instanceId}`;
    if (
      get().backgroundTasks.some(
        (t) => t.kind === "compact" && t.resourceKey === resourceKey,
      )
    ) {
      return false;
    }

    const taskId = get().startBackgroundTask({
      kind: "compact",
      title: `Compacting ${instanceName}`,
      detail: wasRunning
        ? "Stopping database, vacuuming storage, and restarting..."
        : "Vacuuming storage to reclaim disk space...",
      resourceKey,
    });
    toast.info(
      `Compacting "${instanceName}"...`,
      "Running in the background. You can keep working while storage is compacted.",
    );

    try {
      const res = await ipcCompactInstance(instanceId);
      await useRuntimeStore.getState().refreshInstances();
      const freedText =
        res.freed_bytes > 0
          ? `Freed ${formatBytes(res.freed_bytes)} (${formatBytes(res.before_bytes)} → ${formatBytes(res.after_bytes)}).`
          : `Disk usage is already optimal (${formatBytes(res.after_bytes)}).`;
      const restartNote = res.restarted ? " Instance restarted." : "";
      toast.success(
        `Compacted ${instanceName}`,
        `${freedText}${restartNote}`,
        { persist: true },
      );
      return true;
    } catch (err: unknown) {
      toast.error(`Failed to compact ${instanceName}`, formatUserError(err));
      return false;
    } finally {
      get().finishBackgroundTask(taskId);
    }
  },

  startBackgroundTask: (task) => {
    const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({
      backgroundTasks: [
        ...state.backgroundTasks,
        {
          ...task,
          id,
          startedAt: Date.now(),
        },
      ],
    }));
    return id;
  },

  finishBackgroundTask: (taskId) =>
    set((state) => ({
      backgroundTasks: state.backgroundTasks.filter((t) => t.id !== taskId),
    })),
}));

export function subscribeTransferProgress(): () => void {
  if (!isTauriRuntime()) return () => {};
  let disposed = false;
  let unlisten: (() => void) | undefined;

  void listen<TransferProgressEvent>("transfer-progress", (e) => {
    if (disposed) return;
    useTransferStore.getState().updateProgress(e.payload);
  })
    .then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    unlisten?.();
  };
}

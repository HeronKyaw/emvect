import * as React from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  ImportExportModal,
  type ImportExportMode,
} from "@/components/explorer/ImportExportModal";
import { ExplorerWorkspace } from "@/components/explorer/ExplorerWorkspace";
import { MigrationsPage } from "@/components/explorer/MigrationsPage";
import { MigrationWizardModal } from "@/components/explorer/MigrationWizardModal";
import { RemoteConnectionModal } from "@/components/explorer/RemoteConnectionModal";
import { ActivityRail } from "@/components/layout/ActivityRail";
import { AdaptiveTitlebar } from "@/components/layout/AdaptiveTitlebar";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { StatusBar } from "@/components/layout/StatusBar";
import { UpdateBanner } from "@/components/layout/UpdateBanner";
import { CompactInstanceDialog } from "@/components/manager/CompactInstanceDialog";
import { CreateInstanceModal } from "@/components/manager/CreateInstanceModal";
import { EngineCatalog } from "@/components/manager/EngineCatalog";
import { ServicesDashboard } from "@/components/manager/ServicesDashboard";
import { LegacyMigrationScreen } from "@/components/onboarding/LegacyMigrationScreen";
import { OnboardingPage } from "@/components/onboarding/OnboardingModal";
import { SettingsModal } from "@/components/settings/SettingsView";
import { UnusedEngineCleanupBanner } from "@/components/settings/StorageAndUpdatesPanels";
import { ViewErrorBoundary } from "@/components/ui/error-boundary";
import { ToastViewport, toast } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { backupInstance, restoreInstance } from "@/ipc/instances";

const EmbeddingScatterPlot = React.lazy(
  () => import("@/components/visualizer/EmbeddingScatterPlot"),
);
import {
  consumePendingOpenAbout,
  getAppStatus,
  getLegacyMigrationStatus,
  isTauriRuntime,
} from "@/ipc/system";
import type { LegacyMigrationStatus } from "@/types/system";
import { formatBytes } from "@/lib/format";
import { useAppStore } from "@/stores/useAppStore";
import {
  subscribeRuntimeEvents,
  useRuntimeStore,
} from "@/stores/useRuntimeStore";
import { useTabsStore } from "@/stores/useTabsStore";
import {
  subscribeTransferProgress,
  useTransferStore,
} from "@/stores/useTransferStore";
import { useUpdaterStore } from "@/stores/useUpdaterStore";
import type {
  CollectionSchema,
  ConnectionTarget,
  VectorRecord,
} from "@/types/explorer";
import type { InstanceRecord } from "@/types/runtime";

export function App() {
  const activeSection = useAppStore((s) => s.activeSection);
  const onboardingOpen = useAppStore((s) => s.onboardingOpen);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const toggleSettings = useAppStore((s) => s.toggleSettings);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const statusError = useAppStore((s) => s.statusError);
  const setAppStatus = useAppStore((s) => s.setAppStatus);
  const setStatusLoading = useAppStore((s) => s.setStatusLoading);
  const setStatusError = useAppStore((s) => s.setStatusError);
  const refreshAll = useRuntimeStore((s) => s.refreshAll);
  const refreshInstances = useRuntimeStore((s) => s.refreshInstances);
  const setSelectedConnectionKey = useRuntimeStore(
    (s) => s.setSelectedConnectionKey,
  );
  const refreshConnectionsAndProfiles = useTabsStore(
    (s) => s.refreshConnectionsAndProfiles,
  );
  const refreshConnectionCollections = useTabsStore(
    (s) => s.refreshConnectionCollections,
  );
  const setActiveTabId = useTabsStore((s) => s.setActiveTabId);

  const [transferModalOpen, setTransferModalOpen] = React.useState(false);
  const [transferConnectionKey, setTransferConnectionKey] = React.useState<
    string | null
  >(null);
  const [transferTarget, setTransferTarget] =
    React.useState<ConnectionTarget | null>(null);
  const [transferCollection, setTransferCollection] = React.useState<
    string | null
  >(null);
  const [transferSearchRecords, setTransferSearchRecords] = React.useState<
    VectorRecord[] | null
  >(null);
  const [transferReadOnly, setTransferReadOnly] = React.useState(false);
  const [transferMode, setTransferMode] =
    React.useState<ImportExportMode>("import");
  const [transferLockMode, setTransferLockMode] = React.useState(false);
  const [migrateModalOpen, setMigrateModalOpen] = React.useState(false);
  const [migrateSourceTarget, setMigrateSourceTarget] =
    React.useState<ConnectionTarget | null>(null);
  const [migrateSourceCollection, setMigrateSourceCollection] = React.useState<
    string | null
  >(null);
  const [migrateSourceSchema, setMigrateSourceSchema] =
    React.useState<CollectionSchema | null>(null);
  const [legacyMigration, setLegacyMigration] =
    React.useState<LegacyMigrationStatus | null>(null);

  const handleLegacyMigrationComplete = React.useCallback(
    async (migrated: boolean) => {
      setLegacyMigration(null);
      if (migrated) {
        useAppStore.getState().completeOnboarding();
      } else if (!useAppStore.getState().onboardingCompleted) {
        useAppStore.getState().setOnboardingOpen(true);
      }
      setStatusLoading(true);
      try {
        const status = await getAppStatus();
        setAppStatus(status);
        setStatusError(null);
      } catch (err: unknown) {
        setStatusError(err instanceof Error ? err.message : String(err));
      } finally {
        setStatusLoading(false);
      }
      await Promise.allSettled([refreshAll(), refreshConnectionsAndProfiles()]);
    },
    [
      setAppStatus,
      setStatusError,
      setStatusLoading,
      refreshAll,
      refreshConnectionsAndProfiles,
    ],
  );

  React.useEffect(() => {
    let active = true;
    let removeSplashTimer: number | undefined;
    let unlistenOpenAbout: (() => void) | undefined;

    const dismissSplash = () => {
      const splash = document.getElementById("emvect-splash");
      if (!splash) return;
      splash.classList.add("splash-hidden");
      removeSplashTimer = window.setTimeout(() => {
        splash.remove();
      }, 250);
    };

    const migrationPromise = getLegacyMigrationStatus().catch(() => null);

    setStatusLoading(true);
    const statusPromise = getAppStatus()
      .then((status) => {
        if (!active) return;
        setAppStatus(status);
        setStatusError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setStatusError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });

    // Run silent update check in parallel during the splash screen (offline-first: skips immediately if offline).
    const updateCheckPromise =
      isTauriRuntime() && useAppStore.getState().onboardingCompleted
        ? statusPromise.then(() => {
            if (!active) return;
            const ver = useAppStore.getState().appStatus?.app_version ?? "0.2.1";
            return useUpdaterStore
              .getState()
              .checkForUpdates(ver, { silent: true });
          })
        : Promise.resolve();

    const bootstrapPromise = Promise.allSettled([
      migrationPromise,
      statusPromise,
      refreshAll(),
      refreshConnectionsAndProfiles(),
      updateCheckPromise,
    ]);
    const timeoutPromise = new Promise<void>((resolve) => {
      window.setTimeout(resolve, 1200);
    });

    void Promise.race([bootstrapPromise, timeoutPromise]).then(async () => {
      if (!active) return;
      const mig = await migrationPromise;
      if (!active) return;
      dismissSplash();
      if (mig?.pending) {
        setLegacyMigration(mig);
        return;
      }
      if (!useAppStore.getState().onboardingCompleted) {
        useAppStore.getState().setOnboardingOpen(true);
      } else if (isTauriRuntime()) {
        void consumePendingOpenAbout()
          .then((shouldOpenAbout) => {
            if (active && shouldOpenAbout) {
              useAppStore.getState().openSettings("about");
            }
          })
          .catch(() => {});
      }
    });

    if (isTauriRuntime()) {
      void listen("emvect://open-update-about", () => {
        if (!active) return;
        useAppStore.getState().openSettings("about");
      })
        .then((fn) => {
          unlistenOpenAbout = fn;
        })
        .catch(() => {});
    }

    const unlisten = subscribeRuntimeEvents();
    const unlistenTransfer = subscribeTransferProgress();

    return () => {
      active = false;
      if (removeSplashTimer !== undefined) {
        window.clearTimeout(removeSplashTimer);
      }
      unlistenOpenAbout?.();
      unlisten();
      unlistenTransfer();
    };
  }, [
    setAppStatus,
    setStatusError,
    setStatusLoading,
    refreshAll,
    refreshConnectionsAndProfiles,
  ]);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (useAppStore.getState().onboardingOpen) return;
      if ((event.ctrlKey || event.metaKey) && event.key === ",") {
        event.preventDefault();
        toggleSettings();
      } else if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "b"
      ) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleSettings, toggleSidebar]);

  const handlePickDirectory = async (): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    try {
      const picked = await openDialog({ directory: true, multiple: false });
      return typeof picked === "string" ? picked : null;
    } catch {
      return null;
    }
  };

  const handleBackupInstance = async (inst: InstanceRecord) => {
    if (!isTauriRuntime()) return;
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const dest = await saveDialog({
        defaultPath: `${inst.name.replace(/\s+/g, "_")}-${stamp}.zip`,
        filters: [{ name: "Emvect Backup Archive", extensions: ["zip"] }],
      });
      if (!dest) return;
      toast.info(`Backing up "${inst.name}"...`, "Pausing service safely first.");
      const taskId = useTransferStore.getState().startBackgroundTask({
        kind: "backup",
        title: `Backing up ${inst.name}`,
        detail: "Creating backup archive...",
      });
      try {
        const res = await backupInstance(inst.id, dest);
        toast.success(
          `Backup complete (${formatBytes(res.size_bytes)})`,
          res.zip_path,
          { persist: true },
        );
        await refreshInstances();
      } finally {
        useTransferStore.getState().finishBackgroundTask(taskId);
      }
    } catch (err: unknown) {
      toast.error(
        "Backup failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const handleRestoreInstance = async (inst: InstanceRecord) => {
    if (!isTauriRuntime()) return;
    try {
      const src = await openDialog({
        multiple: false,
        filters: [{ name: "Emvect Backup Archive", extensions: ["zip"] }],
      });
      if (typeof src !== "string") return;
      toast.info(`Restoring "${inst.name}"...`, "Replacing data directory safely.");
      const taskId = useTransferStore.getState().startBackgroundTask({
        kind: "restore",
        title: `Restoring ${inst.name}`,
        detail: "Replacing data directory...",
      });
      try {
        await restoreInstance(inst.id, src);
        toast.success(`Restored snapshot for "${inst.name}"`, undefined, {
          persist: true,
        });
        await refreshInstances();
      } finally {
        useTransferStore.getState().finishBackgroundTask(taskId);
      }
    } catch (err: unknown) {
      toast.error(
        "Restore failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const handleOpenActiveTransfer = React.useCallback(() => {
    const job = useTransferStore.getState().activeJob;
    if (job) {
      setTransferConnectionKey(job.connectionKey);
      setTransferTarget(job.target);
      setTransferCollection(job.collection);
      setTransferSearchRecords(null);
      setTransferReadOnly(job.readOnly);
    }
    setTransferModalOpen(true);
  }, []);

  if (legacyMigration?.pending) {
    return (
      <TooltipProvider>
        <LegacyMigrationScreen
          status={legacyMigration}
          onComplete={(migrated) => {
            void handleLegacyMigrationComplete(migrated);
          }}
        />
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <AdaptiveTitlebar onOpenActiveTransfer={handleOpenActiveTransfer} />

        {onboardingOpen ? (
          <OnboardingPage />
        ) : (
          <>
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <ActivityRail />

              <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
                <UpdateBanner />
                {statusError && (
                  <div className="m-4 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-4 py-3 text-xs text-[var(--status-error)]">
                    IPC status check error: {statusError}
                  </div>
                )}

                {activeSection === "explorer" && (
                  <ViewErrorBoundary name="Vector Explorer" resetKey={activeSection}>
                    <ExplorerWorkspace
                      renderVisualizerButton
                      renderVisualizerTab={(tab) => (
                        <ViewErrorBoundary
                          key={tab.id}
                          name="Embedding Visualizer"
                          resetKey={tab.id}
                        >
                          <React.Suspense
                            fallback={
                              <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
                                Loading visualizer...
                              </div>
                            }
                          >
                            <EmbeddingScatterPlot key={tab.id} tab={tab} />
                          </React.Suspense>
                        </ViewErrorBoundary>
                      )}
                      onOpenImportExport={(
                        connectionKey,
                        target,
                        collection,
                        _schema,
                        readOnly,
                        mode,
                      ) => {
                        setTransferConnectionKey(connectionKey);
                        setTransferTarget(target);
                        setTransferCollection(collection);
                        setTransferSearchRecords(null);
                        setTransferReadOnly(readOnly);
                        setTransferMode(mode ?? (readOnly ? "export" : "import"));
                        setTransferLockMode(Boolean(mode));
                        setTransferModalOpen(true);
                      }}
                      onOpenMigrate={(target, collection, schema) => {
                        setMigrateSourceTarget(target);
                        setMigrateSourceCollection(collection);
                        setMigrateSourceSchema(schema);
                        setMigrateModalOpen(true);
                      }}
                      onExportSearchResults={(records) => {
                        setTransferConnectionKey(null);
                        setTransferTarget(null);
                        setTransferCollection("search-results");
                        setTransferSearchRecords(records);
                        setTransferReadOnly(false);
                        setTransferMode("export");
                        setTransferLockMode(true);
                        setTransferModalOpen(true);
                      }}
                    />
                  </ViewErrorBoundary>
                )}

                {activeSection !== "explorer" && (
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    {activeSection === "runtimes" && (
                      <ViewErrorBoundary name="Local Runtimes" resetKey={activeSection}>
                        <ServicesDashboard
                          onExploreInstance={(instanceId) => {
                            const key = `local:${instanceId}`;
                            setSelectedConnectionKey(key);
                            setActiveTabId(null);
                            setActiveSection("explorer");
                          }}
                          onBackupInstance={(inst) => void handleBackupInstance(inst)}
                          onRestoreInstance={(inst) => void handleRestoreInstance(inst)}
                        />
                      </ViewErrorBoundary>
                    )}
                    {activeSection === "store" && (
                      <ViewErrorBoundary name="Engine Store" resetKey={activeSection}>
                        <EngineCatalog
                          storageCleanupBanner={<UnusedEngineCleanupBanner />}
                        />
                      </ViewErrorBoundary>
                    )}
                    {activeSection === "migrations" && (
                      <ViewErrorBoundary name="Migrations" resetKey={activeSection}>
                        <MigrationsPage />
                      </ViewErrorBoundary>
                    )}
                  </div>
                )}
              </main>
            </div>

            <StatusBar />
          </>
        )}

        <SettingsModal />
        <CreateInstanceModal onPickDirectory={handlePickDirectory} />
        <CompactInstanceDialog />
        <RemoteConnectionModal />
        <ImportExportModal
          open={transferModalOpen}
          onOpenChange={setTransferModalOpen}
          connectionKey={transferConnectionKey}
          target={transferTarget}
          collection={transferCollection}
          searchRecords={transferSearchRecords}
          readOnly={transferReadOnly}
          initialMode={transferMode}
          lockMode={transferLockMode}
          onImported={(connKey, target, collection) => {
            if (connKey && collection) {
              useTabsStore
                .getState()
                .bumpCollectionRevision(connKey, collection);
            }
            if (connKey && target) {
              void refreshConnectionCollections(connKey, target);
            }
          }}
        />
        <MigrationWizardModal
          open={migrateModalOpen}
          onOpenChange={setMigrateModalOpen}
          sourceTarget={migrateSourceTarget}
          sourceCollection={migrateSourceCollection}
          sourceSchema={migrateSourceSchema}
          onMigrated={(destKey, destTarget) => {
            void refreshConnectionCollections(destKey, destTarget);
          }}
        />
        <CommandPalette />
        <ToastViewport />
      </div>
    </TooltipProvider>
  );
}

export default App;

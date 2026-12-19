import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { toast } from "@/components/ui/toast";
import {
  checkForAppUpdate,
  downloadAppUpdate,
  fetchGitHubReleaseNotes,
  installAppUpdate,
  isTauriRuntime,
} from "@/ipc/system";
import { formatUserError } from "@/lib/errors";
import type {
  AppUpdateInfo,
  UpdateDownloadProgressEvent,
} from "@/types/system";

export type UpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "installing";

export interface CheckForUpdatesOptions {
  silent?: boolean;
}

interface UpdaterStoreState {
  availableUpdate: AppUpdateInfo | null;
  releaseNotes: string | null;
  notesLoading: boolean;
  phase: UpdatePhase;
  downloadPercent: number | null;
  downloadedBytes: number;
  totalBytes: number;
  lastCheckedAt: string | null;
  statusText: string;
  error: string | null;
  promptOpen: boolean;
  bannerDismissedVersion: string | null;

  checkForUpdates: (
    currentVersion: string,
    options?: CheckForUpdatesOptions,
  ) => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installDownloadedUpdate: () => Promise<void>;
  resetAvailableUpdate: (statusText?: string) => void;
  deferInstall: () => void;
  dismissBanner: () => void;
  setPromptOpen: (open: boolean) => void;
}

export const useUpdaterStore = create<UpdaterStoreState>((set, get) => ({
  availableUpdate: null,
  releaseNotes: null,
  notesLoading: false,
  phase: "idle",
  downloadPercent: null,
  downloadedBytes: 0,
  totalBytes: 0,
  lastCheckedAt: null,
  statusText: "Signed updates delivered via GitHub Releases (latest.json).",
  error: null,
  promptOpen: false,
  bannerDismissedVersion: null,

  checkForUpdates: async (
    currentVersion: string,
    options?: CheckForUpdatesOptions,
  ) => {
    const silent = options?.silent ?? false;
    const { phase, availableUpdate } = get();
    if (
      phase === "checking" ||
      phase === "downloading" ||
      phase === "installing"
    ) {
      return;
    }

    if (!silent) {
      set({ error: null });
    }

    if (!isTauriRuntime()) {
      if (!silent) {
        set({
          statusText:
            "Update checking requires the installed Tauri desktop runtime.",
        });
        toast.info(
          "Desktop runtime required",
          "Run Emvect via Tauri to check signed GitHub Releases.",
        );
      }
      return;
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (!silent) {
        set({
          statusText: "Offline — connect to the internet to check for updates.",
        });
        toast.info(
          "You are offline",
          "Connect to the internet to check for Emvect updates.",
        );
      }
      return;
    }

    const previousPhase = phase;
    set({
      phase: "checking",
      ...(silent ? {} : { statusText: "Contacting release feed..." }),
    });

    try {
      const next = await checkForAppUpdate(silent ? 4000 : 15000);
      const checkedAt = new Date().toLocaleTimeString();

      if (next) {
        const version = next.version;
        const alreadyReady =
          previousPhase === "ready" &&
          availableUpdate &&
          availableUpdate.version === version;

        if (alreadyReady) {
          set({
            phase: "ready",
            lastCheckedAt: checkedAt,
            statusText: `Emvect v${availableUpdate.version} is downloaded and ready to install.`,
          });
        } else {
          set({
            availableUpdate: next,
            releaseNotes: next.body ?? null,
            notesLoading: true,
            phase: "available",
            downloadPercent: null,
            downloadedBytes: 0,
            totalBytes: 0,
            lastCheckedAt: checkedAt,
            error: null,
            statusText: `${next.is_prerelease ? "Pre-release" : "Release"} v${next.version} is available (installed: v${next.current_version}).`,
          });
          if (!silent) {
            toast.success(
              next.is_prerelease
                ? `Pre-release v${next.version} available`
                : `Update v${next.version} available`,
            );
          }
        }

        // Enrich with the live GitHub Release description so edited What's New / Bug Fixes always show.
        void fetchGitHubReleaseNotes(version)
          .then((liveNotes) => {
            const current = get().availableUpdate;
            if (!current || current.version !== version) return;
            set({
              releaseNotes: liveNotes ?? get().releaseNotes ?? current.body ?? null,
              notesLoading: false,
            });
          })
          .catch(() => {
            const current = get().availableUpdate;
            if (!current || current.version !== version) return;
            set({ notesLoading: false });
          });
      } else {
        set({
          availableUpdate: null,
          releaseNotes: null,
          notesLoading: false,
          phase: "idle",
          downloadPercent: null,
          downloadedBytes: 0,
          totalBytes: 0,
          lastCheckedAt: checkedAt,
          statusText: `You are running the latest version (v${currentVersion}).`,
        });
        if (!silent) {
          toast.success("Up to date", "No newer release found for your channel.");
        }
      }
    } catch (err: unknown) {
      const msg = formatUserError(err);
      set({
        phase: availableUpdate
          ? previousPhase === "ready"
            ? "ready"
            : "available"
          : "idle",
        ...(silent
          ? {}
          : {
              error: msg,
              statusText: "Unable to fetch update manifest.",
            }),
      });
    }
  },

  downloadUpdate: async () => {
    const { availableUpdate, phase } = get();
    if (!availableUpdate || phase !== "available") return;

    if (availableUpdate.managed_by_store) {
      try {
        await downloadAppUpdate();
        toast.info(
          "Opening Microsoft Store",
          `Update Emvect to v${availableUpdate.version} directly from Microsoft Store.`,
        );
      } catch (err: unknown) {
        const msg = formatUserError(err);
        set({ error: msg });
        toast.error("Unable to open Microsoft Store", msg);
      }
      return;
    }

    set({
      phase: "downloading",
      error: null,
      downloadPercent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      statusText: `Downloading Emvect v${availableUpdate.version}...`,
    });

    let total = 0;
    let downloaded = 0;
    let unlisten: (() => void) | null = null;

    try {
      if (isTauriRuntime()) {
        unlisten = await listen<UpdateDownloadProgressEvent>(
          "emvect://update-download-progress",
          (ev) => {
            const payload = ev.payload;
            if (payload.event === "started") {
              total = payload.content_length ?? 0;
              downloaded = 0;
              set({
                totalBytes: total,
                downloadedBytes: 0,
                downloadPercent: 0,
              });
            } else if (payload.event === "progress") {
              downloaded += payload.chunk_length;
              const percent =
                total > 0
                  ? Math.min(100, Math.round((downloaded / total) * 100))
                  : null;
              set({
                downloadedBytes: downloaded,
                totalBytes: total,
                downloadPercent: percent,
              });
            } else if (payload.event === "finished") {
              set({
                downloadedBytes: total > 0 ? total : downloaded,
                downloadPercent: 100,
              });
            }
          },
        );
      }

      await downloadAppUpdate();

      set({
        phase: "ready",
        downloadPercent: 100,
        promptOpen: true,
        statusText: `Emvect v${availableUpdate.version} is downloaded and ready to install.`,
      });
    } catch (err: unknown) {
      const msg = formatUserError(err);
      set({
        phase: "available",
        downloadPercent: null,
        error: msg,
        statusText: `${availableUpdate.is_prerelease ? "Pre-release" : "Release"} v${availableUpdate.version} is available (installed: v${availableUpdate.current_version}).`,
      });
      toast.error("Update download failed", msg);
    } finally {
      unlisten?.();
    }
  },

  installDownloadedUpdate: async () => {
    const { availableUpdate, phase } = get();
    if (!availableUpdate || phase !== "ready") return;

    set({
      phase: "installing",
      promptOpen: false,
      error: null,
      statusText: `Installing Emvect v${availableUpdate.version} and restarting...`,
    });

    try {
      await installAppUpdate();
      toast.success("Update installed", "Restarting Emvect to finish update.");
    } catch (err: unknown) {
      const msg = formatUserError(err);
      set({
        phase: "ready",
        error: msg,
        statusText: `Emvect v${availableUpdate.version} is downloaded and ready to install.`,
      });
      toast.error("Update install failed", msg);
    }
  },

  resetAvailableUpdate: (statusText?: string) => {
    set({
      availableUpdate: null,
      releaseNotes: null,
      notesLoading: false,
      phase: "idle",
      downloadPercent: null,
      downloadedBytes: 0,
      totalBytes: 0,
      error: null,
      promptOpen: false,
      bannerDismissedVersion: null,
      ...(statusText ? { statusText } : {}),
    });
  },

  deferInstall: () => {
    const { availableUpdate } = get();
    set({ promptOpen: false });
    if (availableUpdate) {
      toast.info(
        `Update v${availableUpdate.version} ready`,
        "Install anytime from the Status Bar or Settings → About.",
      );
    }
  },

  dismissBanner: () => {
    const { availableUpdate } = get();
    if (availableUpdate) {
      set({ bannerDismissedVersion: availableUpdate.version });
    }
  },

  setPromptOpen: (open: boolean) => set({ promptOpen: open }),
}));

import { invoke } from "@tauri-apps/api/core";
import type {
  AppStatus,
  AppUpdateInfo,
  CloseBehavior,
  DebugLogEntry,
  DiagnosticsReport,
  LegacyMigrationStatus,
  MigrationReport,
  PlatformInfo,
  UpdateChannel,
  UpdateChannelStatus,
} from "@/types/system";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export async function getPlatformInfo(): Promise<PlatformInfo> {
  if (!isTauriRuntime()) {
    return {
      os: "browser",
      arch: "x86_64",
      target_triple: "browser-preview",
    };
  }
  return invoke<PlatformInfo>("get_platform_info");
}

export async function getAppStatus(): Promise<AppStatus> {
  if (!isTauriRuntime()) {
    return {
      app_version: "0.2.1",
      platform: {
        os: "browser",
        arch: "x86_64",
        target_triple: "browser-preview",
      },
      data_dir: "%LOCALAPPDATA%\\com.emvect.app",
      db_path: "%LOCALAPPDATA%\\com.emvect.app\\app.db",
      schema_version: 5,
      autostart_enabled: false,
      close_behavior: "tray",
      update_channel: "stable",
      prerelease_tnc_accepted_at: null,
      debug_logging_enabled: false,
    };
  }
  return invoke<AppStatus>("get_app_status");
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("get_autostart_enabled");
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled;
  return invoke<boolean>("set_autostart_enabled", { enabled });
}

export async function setCloseBehavior(
  behavior: CloseBehavior,
): Promise<CloseBehavior> {
  if (!isTauriRuntime()) return behavior;
  return invoke<CloseBehavior>("set_close_behavior", { behavior });
}

export async function getDiagnostics(): Promise<DiagnosticsReport> {
  if (!isTauriRuntime()) {
    return {
      app: {
        version: "0.1.0",
        uptime_secs: 0,
      },
      host: {
        os_name: "Browser",
        os_version: typeof navigator !== "undefined" ? navigator.platform : "Web",
        arch: "x86_64",
        cpu_brand: "WebView Host",
        cpu_cores:
          typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4,
        cpu_percent: 0,
        memory_used_bytes: 0,
        memory_total_bytes: 0,
        disk_available_bytes: 0,
        disk_total_bytes: 0,
      },
      database: {
        schema_version: 5,
        sqlite_version: "3.x",
        journal_mode: "wal",
        foreign_keys: true,
        quick_check: "ok",
        db_bytes: 0,
        wal_bytes: 0,
        shm_bytes: 0,
        table_counts: {
          installed_engines: 0,
          instances: 0,
          remote_connections: 0,
          connection_groups: 0,
          tags: 0,
          embedding_profiles: 0,
          search_history: 0,
          search_presets: 0,
        },
        stored_secret_refs: 0,
      },
      manifest: {
        path: "%LOCALAPPDATA%\\com.emvect.app\\manifest.json",
        schema_version: 1,
        updated_at: "-",
        engine_count: 0,
      },
      keyring: {
        backend_name: "OS Keyring (Browser Preview)",
        stored_secret_refs: 0,
      },
      paths: {
        data_dir: "%LOCALAPPDATA%\\com.emvect.app",
        db_path: "%LOCALAPPDATA%\\com.emvect.app\\app.db",
        bin_dir: "%LOCALAPPDATA%\\com.emvect.app\\bin",
        instances_dir: "%LOCALAPPDATA%\\com.emvect.app\\instances",
        logs_dir: "%LOCALAPPDATA%\\com.emvect.app\\logs",
      },
    };
  }
  return invoke<DiagnosticsReport>("get_diagnostics");
}

export async function openDataPath(path?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("open_data_path", { path: path ?? null });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  return invoke<void>("open_external_url", { url });
}

export async function prepareAppUpdateRestart(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("prepare_app_update_restart");
}

export async function consumePendingOpenAbout(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("consume_pending_open_about");
}

export async function fetchGitHubReleaseNotes(
  version: string,
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("fetch_github_release_notes", { version });
}

export async function setUpdateChannel(
  channel: UpdateChannel,
  acceptedTncVersion?: string | null,
): Promise<UpdateChannelStatus> {
  if (!isTauriRuntime()) {
    return {
      update_channel: channel,
      prerelease_tnc_accepted_version:
        channel === "prerelease" ? (acceptedTncVersion ?? "1.0") : null,
      prerelease_tnc_accepted_at:
        channel === "prerelease" ? String(Math.floor(Date.now() / 1000)) : null,
    };
  }
  return invoke<UpdateChannelStatus>("set_update_channel", {
    channel,
    acceptedTncVersion: acceptedTncVersion ?? null,
  });
}

export async function checkForAppUpdate(
  timeoutMs?: number,
): Promise<AppUpdateInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<AppUpdateInfo | null>("check_for_app_update", {
    timeoutMs: timeoutMs ?? null,
  });
}

export async function downloadAppUpdate(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("download_app_update");
}

export async function installAppUpdate(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("install_app_update");
}

export async function getLegacyMigrationStatus(): Promise<LegacyMigrationStatus> {
  if (!isTauriRuntime()) {
    return {
      pending: false,
      legacy_dir: "",
      target_dir: "",
      instance_count: 0,
      engine_count: 0,
      remote_connection_count: 0,
      embedding_profile_count: 0,
    };
  }
  return invoke<LegacyMigrationStatus>("get_legacy_migration_status");
}

export async function runLegacyMigration(): Promise<MigrationReport> {
  return invoke<MigrationReport>("run_legacy_migration");
}

export async function skipLegacyMigration(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("skip_legacy_migration");
}

export async function setDebugLogging(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled;
  return invoke<boolean>("set_debug_logging", { enabled });
}

export async function appendDebugLog(
  level: string,
  source: string,
  message: string,
  details?: string | null,
): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke<void>("append_debug_log", {
      level,
      source,
      message,
      details: details ?? null,
    });
  } catch {
    // Never throw from debug logging
  }
}

export async function getDebugLogs(limit = 300): Promise<DebugLogEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DebugLogEntry[]>("get_debug_logs", { limit });
}

export async function clearDebugLogs(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("clear_debug_logs");
}

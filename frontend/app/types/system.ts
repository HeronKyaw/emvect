export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
export type CloseBehavior = "tray" | "quit";
export type UpdateChannel = "stable" | "prerelease";

export interface UpdateChannelStatus {
  update_channel: UpdateChannel;
  prerelease_tnc_accepted_version: string | null;
  prerelease_tnc_accepted_at: string | null;
}

export interface AppUpdateInfo {
  version: string;
  current_version: string;
  date: string | null;
  body: string | null;
  is_prerelease: boolean;
  channel: UpdateChannel;
  managed_by_store?: boolean;
  store_url?: string | null;
}

export type UpdateDownloadProgressEvent =
  | { event: "started"; content_length: number | null }
  | { event: "progress"; chunk_length: number }
  | { event: "finished" };

export type ActivitySection = "explorer" | "runtimes" | "store" | "migrations";

export type SettingsTabId =
  | "general"
  | "embeddings"
  | "storage"
  | "diagnostics"
  | "about";

export interface PlatformInfo {
  os: string;
  arch: string;
  target_triple: string;
}

export interface AppStatus {
  app_version: string;
  platform: PlatformInfo;
  data_dir: string;
  db_path: string;
  schema_version: number;
  autostart_enabled: boolean;
  close_behavior: CloseBehavior;
  update_channel: UpdateChannel;
  prerelease_tnc_accepted_at: string | null;
  debug_logging_enabled?: boolean;
}

export interface WorkspacePreferences {
  defaultSection: ActivitySection;
  defaultPageSize: 25 | 50 | 100 | 200;
  defaultSearchTopK: 5 | 10 | 20 | 50;
  defaultIdleTimeoutMinutes: 0 | 15 | 30 | 60;
  defaultEmbeddingProfileId: string | null;
}

export interface VacuumResult {
  before_bytes: number;
  after_bytes: number;
  freed_bytes: number;
}

export interface TableRowCounts {
  installed_engines: number;
  instances: number;
  remote_connections: number;
  connection_groups: number;
  tags: number;
  embedding_profiles: number;
  search_history: number;
  search_presets: number;
}

export interface SqliteDiagnostics {
  schema_version: number;
  sqlite_version: string;
  journal_mode: string;
  foreign_keys: boolean;
  quick_check: string;
  db_bytes: number;
  wal_bytes: number;
  shm_bytes: number;
  table_counts: TableRowCounts;
  stored_secret_refs: number;
}

export interface ManifestDiagnostics {
  path: string;
  schema_version: number;
  updated_at: string;
  engine_count: number;
}

export interface AppRuntimeDiagnostics {
  version: string;
  uptime_secs: number;
}

export interface HostDiagnostics {
  os_name: string;
  os_version: string;
  arch: string;
  cpu_brand: string;
  cpu_cores: number;
  cpu_percent: number;
  memory_used_bytes: number;
  memory_total_bytes: number;
  disk_available_bytes: number;
  disk_total_bytes: number;
}

export interface KeyringDiagnostics {
  backend_name: string;
  stored_secret_refs: number;
}

export interface DiagnosticPaths {
  data_dir: string;
  db_path: string;
  bin_dir: string;
  instances_dir: string;
  logs_dir?: string;
}

export type DebugLogLevel = "error" | "warn" | "info" | "debug";

export interface DebugLogEntry {
  timestamp_ms: number;
  level: DebugLogLevel | string;
  source: string;
  message: string;
  details: string | null;
}

export interface DiagnosticsReport {
  app: AppRuntimeDiagnostics;
  host: HostDiagnostics;
  database: SqliteDiagnostics;
  manifest: ManifestDiagnostics;
  keyring: KeyringDiagnostics;
  paths: DiagnosticPaths;
}

export interface LegacyMigrationStatus {
  pending: boolean;
  legacy_dir: string;
  target_dir: string;
  instance_count: number;
  engine_count: number;
  remote_connection_count: number;
  embedding_profile_count: number;
}

export interface MigrationProgressEvent {
  step: number;
  total_steps: number;
  label: string;
  detail: string;
  status: "running" | "done" | "error";
}

export interface MigrationReport {
  moved_entries: string[];
  rewritten_engines: number;
  rewritten_instances: number;
  migrated_secrets: number;
  autostart_migrated: boolean;
  legacy_dir_removed: boolean;
}

export interface SwatchPreset {
  id: string;
  label: string;
  hex: string;
}

export const SWATCH_PRESETS: readonly SwatchPreset[] = [
  { id: "teal", label: "Teal", hex: "#14B8A6" },
  { id: "sky", label: "Sky", hex: "#38BDF8" },
  { id: "indigo", label: "Indigo", hex: "#818CF8" },
  { id: "violet", label: "Violet", hex: "#A78BFA" },
  { id: "pink", label: "Pink", hex: "#F472B6" },
  { id: "orange", label: "Orange", hex: "#FB923C" },
  { id: "emerald", label: "Emerald", hex: "#10B981" },
  { id: "rose", label: "Rose", hex: "#F43F5E" },
] as const;

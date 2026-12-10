import { create } from "zustand";
import type {
  ActivitySection,
  AppStatus,
  ResolvedTheme,
  SettingsTabId,
  ThemeMode,
  WorkspacePreferences,
} from "@/types/system";

const THEME_STORAGE_KEY = "emvect-theme";
const LEGACY_THEME_STORAGE_KEY = "embedbay-theme";
const PREFS_STORAGE_KEY = "emvect-preferences";
const LEGACY_PREFS_STORAGE_KEY = "embedbay-preferences";
const ONBOARDING_STORAGE_KEY = "emvect-onboarding-completed";
const LEGACY_ONBOARDING_STORAGE_KEY = "embedbay-onboarding-completed";
const SIDEBAR_OPEN_STORAGE_KEY = "emvect-sidebar-open";
const LEGACY_SIDEBAR_OPEN_STORAGE_KEY = "embedbay-sidebar-open";
const SIDEBAR_WIDTH_STORAGE_KEY = "emvect-sidebar-width";
const LEGACY_SIDEBAR_WIDTH_STORAGE_KEY = "embedbay-sidebar-width";

export function readMigratedStorageItem(
  newKey: string,
  legacyKey: string,
): string | null {
  if (typeof window === "undefined") return null;
  try {
    const current = window.localStorage.getItem(newKey);
    if (current !== null) return current;
    const legacy = window.localStorage.getItem(legacyKey);
    if (legacy !== null) {
      window.localStorage.setItem(newKey, legacy);
      return legacy;
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return null;
}

export const DEFAULT_SIDEBAR_WIDTH = 192;
export const MIN_SIDEBAR_WIDTH = 160;
export const MAX_SIDEBAR_WIDTH = 300;

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.round(
    Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)),
  );
}

function readInitialSidebarOpen(): boolean {
  if (typeof window === "undefined") return true;
  const stored = readMigratedStorageItem(
    SIDEBAR_OPEN_STORAGE_KEY,
    LEGACY_SIDEBAR_OPEN_STORAGE_KEY,
  );
  if (stored === "false") return false;
  return true;
}

function readInitialSidebarWidth(): number {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_WIDTH;
  const stored = readMigratedStorageItem(
    SIDEBAR_WIDTH_STORAGE_KEY,
    LEGACY_SIDEBAR_WIDTH_STORAGE_KEY,
  );
  if (stored !== null) {
    const parsed = Number(stored);
    if (Number.isFinite(parsed)) {
      return clampSidebarWidth(parsed);
    }
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

export const DEFAULT_WORKSPACE_PREFERENCES: WorkspacePreferences = {
  defaultSection: "explorer",
  defaultPageSize: 50,
  defaultSearchTopK: 10,
  defaultIdleTimeoutMinutes: 0,
  defaultEmbeddingProfileId: null,
};

function readInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "system";
  const stored = readMigratedStorageItem(
    THEME_STORAGE_KEY,
    LEGACY_THEME_STORAGE_KEY,
  );
  if (stored === "light" || stored === "dark" || stored === "system") {
    return stored;
  }
  return "system";
}

function readInitialOnboardingCompleted(): boolean {
  if (typeof window === "undefined") return true;
  return (
    readMigratedStorageItem(
      ONBOARDING_STORAGE_KEY,
      LEGACY_ONBOARDING_STORAGE_KEY,
    ) === "true"
  );
}

function getSystemResolvedTheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function resolveTheme(theme: ThemeMode): ResolvedTheme {
  return theme === "system" ? getSystemResolvedTheme() : theme;
}

export function applyThemeToDom(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.classList.remove("dark", "light");
  root.classList.add(resolved);
}

function readInitialPreferences(): WorkspacePreferences {
  if (typeof window === "undefined") return DEFAULT_WORKSPACE_PREFERENCES;
  try {
    const raw = readMigratedStorageItem(
      PREFS_STORAGE_KEY,
      LEGACY_PREFS_STORAGE_KEY,
    );
    if (!raw) return DEFAULT_WORKSPACE_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<WorkspacePreferences>;
    return {
      defaultSection:
        parsed.defaultSection === "explorer" ||
        parsed.defaultSection === "runtimes" ||
        parsed.defaultSection === "store" ||
        parsed.defaultSection === "migrations"
          ? parsed.defaultSection
          : DEFAULT_WORKSPACE_PREFERENCES.defaultSection,
      defaultPageSize:
        parsed.defaultPageSize === 25 ||
        parsed.defaultPageSize === 50 ||
        parsed.defaultPageSize === 100 ||
        parsed.defaultPageSize === 200
          ? parsed.defaultPageSize
          : DEFAULT_WORKSPACE_PREFERENCES.defaultPageSize,
      defaultSearchTopK:
        parsed.defaultSearchTopK === 5 ||
        parsed.defaultSearchTopK === 10 ||
        parsed.defaultSearchTopK === 20 ||
        parsed.defaultSearchTopK === 50
          ? parsed.defaultSearchTopK
          : DEFAULT_WORKSPACE_PREFERENCES.defaultSearchTopK,
      defaultIdleTimeoutMinutes:
        parsed.defaultIdleTimeoutMinutes === 0 ||
        parsed.defaultIdleTimeoutMinutes === 15 ||
        parsed.defaultIdleTimeoutMinutes === 30 ||
        parsed.defaultIdleTimeoutMinutes === 60
          ? parsed.defaultIdleTimeoutMinutes
          : DEFAULT_WORKSPACE_PREFERENCES.defaultIdleTimeoutMinutes,
      defaultEmbeddingProfileId:
        typeof parsed.defaultEmbeddingProfileId === "string" ||
        parsed.defaultEmbeddingProfileId === null
          ? parsed.defaultEmbeddingProfileId
          : null,
    };
  } catch {
    return DEFAULT_WORKSPACE_PREFERENCES;
  }
}

interface AppState {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  preferences: WorkspacePreferences;
  onboardingCompleted: boolean;
  onboardingOpen: boolean;
  sidebarOpen: boolean;
  sidebarWidth: number;
  activeSection: ActivitySection;
  selectedStoreEngine: string | null;
  settingsOpen: boolean;
  settingsTab: SettingsTabId;
  commandPaletteOpen: boolean;
  appStatus: AppStatus | null;
  statusLoading: boolean;
  statusError: string | null;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  updatePreferences: (patch: Partial<WorkspacePreferences>) => void;
  setOnboardingOpen: (open: boolean) => void;
  completeOnboarding: () => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setActiveSection: (section: ActivitySection) => void;
  setSelectedStoreEngine: (engineType: string | null) => void;
  openStoreEngine: (engineType: string) => void;
  setSettingsOpen: (open: boolean) => void;
  setSettingsTab: (tab: SettingsTabId) => void;
  openSettings: (tab?: SettingsTabId) => void;
  toggleSettings: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setAppStatus: (status: AppStatus | null) => void;
  setStatusLoading: (loading: boolean) => void;
  setStatusError: (error: string | null) => void;
}

const initialTheme = readInitialTheme();
const initialResolved = resolveTheme(initialTheme);
const initialPreferences = readInitialPreferences();
const initialOnboardingCompleted = readInitialOnboardingCompleted();
const initialSidebarOpen = readInitialSidebarOpen();
const initialSidebarWidth = readInitialSidebarWidth();
applyThemeToDom(initialResolved);

export const useAppStore = create<AppState>((set) => ({
  theme: initialTheme,
  resolvedTheme: initialResolved,
  preferences: initialPreferences,
  onboardingCompleted: initialOnboardingCompleted,
  onboardingOpen: false,
  sidebarOpen: initialSidebarOpen,
  sidebarWidth: initialSidebarWidth,
  activeSection: initialPreferences.defaultSection,
  selectedStoreEngine: null,
  settingsOpen: false,
  settingsTab: "general",
  commandPaletteOpen: false,
  appStatus: null,
  statusLoading: true,
  statusError: null,
  setTheme: (theme) => {
    const resolvedTheme = resolveTheme(theme);
    applyThemeToDom(resolvedTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage write errors
    }
    set({ theme, resolvedTheme });
  },
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode =
        state.theme === "light"
          ? "dark"
          : state.theme === "dark"
            ? "system"
            : "light";
      const resolvedTheme = resolveTheme(next);
      applyThemeToDom(resolvedTheme);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors
      }
      return { theme: next, resolvedTheme };
    }),
  updatePreferences: (patch) =>
    set((state) => {
      const next = { ...state.preferences, ...patch };
      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return { preferences: next };
    }),
  setOnboardingOpen: (onboardingOpen) => set({ onboardingOpen }),
  completeOnboarding: () => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "true");
    } catch {
      // Ignore storage write errors
    }
    set({ onboardingCompleted: true, onboardingOpen: false });
  },
  setSidebarOpen: (sidebarOpen) => {
    try {
      window.localStorage.setItem(
        SIDEBAR_OPEN_STORAGE_KEY,
        String(sidebarOpen),
      );
    } catch {
      // Ignore storage write errors
    }
    set({ sidebarOpen });
  },
  toggleSidebar: () =>
    set((state) => {
      const next = !state.sidebarOpen;
      try {
        window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage write errors
      }
      return { sidebarOpen: next };
    }),
  setSidebarWidth: (width) => {
    const clamped = clampSidebarWidth(width);
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage write errors
    }
    set({ sidebarWidth: clamped });
  },
  setActiveSection: (activeSection) =>
    set((state) => ({
      activeSection,
      selectedStoreEngine:
        activeSection === "store" ? null : state.selectedStoreEngine,
    })),
  setSelectedStoreEngine: (selectedStoreEngine) => set({ selectedStoreEngine }),
  openStoreEngine: (engineType) =>
    set({ activeSection: "store", selectedStoreEngine: engineType }),
  setSettingsOpen: (settingsOpen) =>
    set((state) => ({
      settingsOpen,
      settingsTab: settingsOpen ? state.settingsTab : "general",
    })),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  openSettings: (tab) =>
    set({
      settingsOpen: true,
      settingsTab: tab ?? "general",
    }),
  toggleSettings: () =>
    set((state) => ({
      settingsOpen: !state.settingsOpen,
      settingsTab: !state.settingsOpen ? "general" : state.settingsTab,
    })),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  toggleCommandPalette: () =>
    set((state) => ({ commandPaletteOpen: !state.commandPaletteOpen })),
  setAppStatus: (appStatus) => set({ appStatus }),
  setStatusLoading: (statusLoading) => set({ statusLoading }),
  setStatusError: (statusError) => set({ statusError }),
}));

if (typeof window !== "undefined" && window.matchMedia) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystemThemeChange = () => {
    const state = useAppStore.getState();
    if (state.theme !== "system") return;
    const nextResolved: ResolvedTheme = media.matches ? "dark" : "light";
    applyThemeToDom(nextResolved);
    useAppStore.setState({ resolvedTheme: nextResolved });
  };
  media.addEventListener("change", onSystemThemeChange);
}

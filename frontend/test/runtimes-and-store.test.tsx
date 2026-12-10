import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "@/App";
import {
  createDefaultMockState,
  type MockBackendState,
  resetAppStores,
  setupTauriMocks,
} from "./mockTauri";

describe("Engine Store & Local Runtimes", () => {
  let state: MockBackendState;

  beforeEach(() => {
    state = createDefaultMockState();
    setupTauriMocks(state);
    resetAppStores({ onboardingCompleted: true });
  });

  it("installs an uninstalled engine from Engine Store", async () => {
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(within(nav).getByRole("button", { name: /Engine Store/i }));
    expect(await screen.findByText("Chroma")).toBeInTheDocument();

    const installBtn = screen.getByRole("button", {
      name: /^Install$/i,
    });
    await user.click(installBtn);

    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /Install v1\.4\.4/i }),
    );

    await waitFor(() => {
      expect(
        state.calls.some(
          (c) => c.cmd === "install_engine" && c.args.engineType === "chroma",
        ),
      ).toBe(true);
    });
  });

  it("persists download progress across page switches and supports Pause, Resume, and Stop", async () => {
    state.holdInstall = true;
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(within(nav).getByRole("button", { name: /Engine Store/i }));
    await user.click(
      await screen.findByRole("button", { name: /^Install$/i }),
    );
    const pickerDialog = await screen.findByRole("dialog");
    await user.click(
      within(pickerDialog).getByRole("button", { name: /Install v1\.4\.4/i }),
    );

    // Top-bar Downloads button activates immediately
    const dlPill = await screen.findByRole("button", {
      name: "Downloads",
    });
    expect(dlPill).toHaveAttribute("data-active", "true");

    // Switch to Explorer and Local Runtimes — download must NOT disappear
    await user.click(within(nav).getByRole("button", { name: /^Explorer/i }));
    expect(
      screen.getByRole("button", { name: "Downloads" }),
    ).toHaveAttribute("data-active", "true");

    await user.click(
      within(nav).getByRole("button", { name: /Local Runtimes/i }),
    );
    expect(
      screen.getByRole("button", { name: "Downloads" }),
    ).toHaveAttribute("data-active", "true");

    // Open Downloads popover, Pause then Resume
    await user.click(
      screen.getByRole("button", { name: "Downloads" }),
    );
    const dlDialog = await screen.findByRole("dialog", {
      name: "Downloads",
    });
    await user.click(within(dlDialog).getByRole("button", { name: /Pause/i }));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.cmd === "pause_engine_install" && c.args.engineType === "chroma",
        ),
      ).toBe(true);
    });

    await user.click(
      within(dlDialog).getByRole("button", { name: /Resume/i }),
    );
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.cmd === "resume_engine_install" &&
            c.args.engineType === "chroma",
        ),
      ).toBe(true);
    });

    // Return to Engine Store — card still shows active download + Stop button
    await user.click(within(nav).getByRole("button", { name: /Engine Store/i }));
    const stopBtn = await screen.findByRole("button", { name: /^Stop$/i });
    await user.click(stopBtn);

    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.cmd === "cancel_engine_install" &&
            c.args.engineType === "chroma",
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      const downloadsBtn = screen.getByRole("button", {
        name: "Downloads",
      });
      expect(downloadsBtn).toHaveAttribute("data-active", "false");
    });

    // Clicking idle Downloads icon shows empty state message
    await user.click(
      screen.getByRole("button", { name: "Downloads" }),
    );
    expect(
      await screen.findByText(/No active downloads/i),
    ).toBeInTheDocument();
  });

  it("navigates from Create Instance -> Open Store to Engine Detail page and supports UI Back + Mouse Back", async () => {
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(
      within(nav).getByRole("button", { name: /Local Runtimes/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /New Instance/i }),
    );

    const modal = await screen.findByRole("dialog");
    const engineSelect = within(modal).getAllByRole("combobox")[0];
    await user.selectOptions(engineSelect, "chroma");

    // Click Open Store for uninstalled Chroma -> lands directly on Chroma product page
    await user.click(within(modal).getByRole("button", { name: /Open Store/i }));

    expect(
      await screen.findByRole("button", { name: /Back to Engine Store/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Available Releases")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Chroma" })).toBeInTheDocument();

    // Mouse Back button (button === 3) returns to Engine Store catalog grid
    fireEvent.mouseDown(window, { button: 3 });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /Back to Engine Store/i }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText("Native Engine Store")).toBeInTheDocument();

    // Click Qdrant card directly (no Details button) and return via UI Back button
    await user.click(screen.getByText("Qdrant"));
    const backBtn = await screen.findByRole("button", {
      name: /Back to Engine Store/i,
    });
    await user.click(backBtn);
    expect(await screen.findByText("Native Engine Store")).toBeInTheDocument();
  });

  it("refreshes engine catalog with feedback toast", async () => {
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(within(nav).getByRole("button", { name: /Engine Store/i }));

    await user.click(
      await screen.findByRole("button", { name: /Refresh Catalog/i }),
    );

    await waitFor(() => {
      expect(state.calls.some((c) => c.cmd === "refresh_engine_catalog")).toBe(
        true,
      );
    });
    expect(await screen.findByText("Catalog refreshed")).toBeInTheDocument();
  });

  it("manages instance lifecycle, logs, and new instance creation in Local Runtimes", async () => {
    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(
      within(nav).getByRole("button", { name: /Local Runtimes/i }),
    );
    expect(await screen.findByText("Local Qdrant Dev")).toBeInTheDocument();

    // Stop running instance
    await user.click(screen.getByRole("button", { name: /^Stop$/i }));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) => c.cmd === "stop_instance" && c.args.id === "inst-qdrant-1",
        ),
      ).toBe(true);
    });

    // Start stopped instance
    await user.click(await screen.findByRole("button", { name: /^Start$/i }));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) => c.cmd === "start_instance" && c.args.id === "inst-qdrant-1",
        ),
      ).toBe(true);
    });

    // View logs (reuses Explorer Logs tab) and clear logs
    await user.click(screen.getByRole("button", { name: /^Logs$/i }));
    expect(
      await screen.findByText(/Qdrant HTTP listening on 127\.0\.0\.1:6333/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Clear/i }));
    await waitFor(() => {
      expect(state.calls.some((c) => c.cmd === "clear_instance_logs")).toBe(
        true,
      );
    });

    // Return to Local Runtimes, open Create Instance Modal and create a new instance
    await user.click(
      within(nav).getByRole("button", { name: /Local Runtimes/i }),
    );
    await user.click(await screen.findByRole("button", { name: /New Instance/i }));
    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByPlaceholderText(
      "e.g. Local Qdrant Dev",
    );
    await user.clear(nameInput);
    await user.type(nameInput, "QA Qdrant Secondary");

    const createBtn = within(dialog).getByRole("button", {
      name: /Create Instance/i,
    });
    await user.click(createBtn);

    await waitFor(() => {
      expect(state.calls.some((c) => c.cmd === "create_instance")).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByText("QA Qdrant Secondary")).toBeInTheDocument();
    });
  });

  it("displays unsupported engines in Engine Store with disabled install and detail notice", async () => {
    state.catalog.push({
      engine_type: "mariadb",
      display_name: "MariaDB 11.8 Vector",
      description: "Portable MariaDB LTS relational server with VECTOR columns.",
      tier: 1,
      embedded: false,
      runtime_kind: "sql_portable",
      ram_hint: "~80-200 MB",
      category: "sql_vector",
      install_notice: null,
      default_port: 3306,
      default_grpc_port: null,
      supported_on_current_platform: false,
      supported_platforms: ["Windows", "Linux"],
      versions: [],
    });

    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(within(nav).getByRole("button", { name: /Engine Store/i }));

    expect(await screen.findByText("MariaDB 11.8 Vector")).toBeInTheDocument();
    expect(screen.getByText("Not on this device")).toBeInTheDocument();
    const unsupportedBtn = screen.getByRole("button", { name: /^Unsupported$/i });
    expect(unsupportedBtn).toBeDisabled();

    // Open detail page and verify compatibility banner + disabled install button
    await user.click(screen.getByText("MariaDB 11.8 Vector"));
    expect(
      await screen.findByRole("button", { name: /Not Supported on This Device/i }),
    ).toBeDisabled();
    expect(
      screen.getByText(/Supported local platforms: Windows, Linux/i),
    ).toBeInTheDocument();
  });

  it("shows OS support icons with architecture tooltips on Store cards and detailed pills on Engine Detail", async () => {
    state.catalog.push({
      engine_type: "elasticsearch",
      display_name: "Elasticsearch",
      description: "Distributed search and vector engine.",
      tier: 2,
      embedded: false,
      runtime_kind: "jvm",
      ram_hint: "~1 GB RAM",
      category: "hybrid_search",
      install_notice: null,
      default_port: 9200,
      default_grpc_port: null,
      supported_on_current_platform: true,
      supported_platforms: ["Windows", "macOS", "Linux"],
      supported_targets: [
        "aarch64-apple-darwin",
        "x86_64-pc-windows-msvc",
        "x86_64-unknown-linux-gnu",
      ],
      versions: [
        {
          version: "8.17.0",
          recommended: true,
          size_bytes: 500_000_000,
          sha256: "b".repeat(64),
          archive_type: "zip",
          installed: false,
          installed_id: null,
        },
      ],
    });

    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(within(nav).getByRole("button", { name: /Engine Store/i }));

    expect(await screen.findByText("Elasticsearch")).toBeInTheDocument();

    // Compact OS badge group on Elasticsearch card has exact OS + arch aria-label
    const esBadge = screen.getByLabelText(
      "Supported OS: Windows (x64), macOS (Apple Silicon), Linux (x64)",
    );
    expect(esBadge).toBeInTheDocument();

    // Hovering reveals tooltip with architecture breakdown aligned to left edge (prevents sidebar clipping)
    await user.hover(esBadge);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.className).toContain("left-0");
    expect(within(tooltip).getByText("Local runtime support")).toBeInTheDocument();
    expect(within(tooltip).getByText("Apple Silicon")).toBeInTheDocument();
    expect(within(tooltip).queryByText(/Intel/)).not.toBeInTheDocument();

    // Card footer no longer renders default port
    expect(screen.queryByText(/:9200/)).not.toBeInTheDocument();

    // Universal embedded engine shows Universal summary
    expect(
      screen.getByLabelText("Supported OS: Windows, macOS, Linux (Universal)"),
    ).toBeInTheDocument();

    // Opening Engine Detail shows detailed platform pills
    await user.click(screen.getByText("Elasticsearch"));
    const detailPlatforms = await screen.findByLabelText(
      "Supported OS: Windows (x64), macOS (Apple Silicon), Linux (x64)",
    );
    expect(within(detailPlatforms).getByText("Platforms:")).toBeInTheDocument();
    expect(within(detailPlatforms).getByText("Windows")).toBeInTheDocument();
    expect(within(detailPlatforms).getByText("macOS")).toBeInTheDocument();
    expect(within(detailPlatforms).getByText("Apple Silicon")).toBeInTheDocument();
    expect(within(detailPlatforms).getByText("Linux")).toBeInTheDocument();
  });

  it("tracks Clean Up Unused in Background Activity and blocks instance creation across Store, Detail, and CreateInstanceModal", async () => {
    // Make Chroma installed & stale-unused so the Store banner appears
    state.installedEngines.push({
      id: "eng-chroma-144",
      engine_type: "chroma",
      version: "1.4.4",
      target_triple: "x86_64-pc-windows-msvc",
      binary_path: "C:\\Users\\qa\\AppData\\Local\\com.embedbay.app\\bin\\chroma\\1.4.4\\chroma.exe",
      sha256: "8697d3f5f55c4f982c6e114ac01cf006",
      installed_at: Math.floor(Date.now() / 1000) - 10 * 86400,
      last_used_at: null,
    });
    const chromaEntry = state.catalog.find((e) => e.engine_type === "chroma");
    if (chromaEntry && chromaEntry.versions[0]) {
      chromaEntry.versions[0].installed = true;
      chromaEntry.versions[0].installed_id = "eng-chroma-144";
    }
    state.storageUsageOverride = {
      unused_engine_count: 1,
      unused_engine_bytes: 55364096,
      stale_unused_engine_count: 1,
      stale_unused_engine_bytes: 55364096,
      unused_grace_days: 7,
      engines: [
        {
          id: "eng-chroma-144",
          engine_type: "chroma",
          version: "1.4.4",
          binary_path: "C:\\Users\\qa\\AppData\\Local\\com.embedbay.app\\bin\\chroma\\1.4.4\\chroma.exe",
          size_bytes: 55364096,
          in_use_by: [],
          installed_at: Math.floor(Date.now() / 1000) - 10 * 86400,
          last_used_at: null,
          unused_days: 10,
          is_stale_unused: true,
        },
      ],
    };
    state.holdCleanup = true;

    const user = userEvent.setup();
    render(<App />);

    const nav = await screen.findByLabelText("Primary Navigation");
    await user.click(within(nav).getByRole("button", { name: /Engine Store/i }));

    // Trigger Clean Up Unused from the Store banner
    const cleanupBtn = await screen.findByRole("button", {
      name: /Clean Up Unused/i,
    });
    await user.click(cleanupBtn);

    // Background Activity activates and lists Chroma being uninstalled
    const activityBtn = screen.getByRole("button", {
      name: "Background Activity",
    });
    await waitFor(() => {
      expect(activityBtn).toHaveAttribute("data-active", "true");
    });
    await user.click(activityBtn);
    const activityDialog = await screen.findByRole("dialog", {
      name: "Background Activity",
    });
    expect(
      within(activityDialog).getByText(/Uninstalling Chroma v1\.4\.4/i),
    ).toBeInTheDocument();
    // Close popover
    await user.click(
      within(activityDialog).getByRole("button", {
        name: "Close background activity",
      }),
    );

    // Store card shows uninstalling state and disables Create Instance
    expect(
      await screen.findByText(/Uninstalling Chroma v1\.4\.4\.\.\./i),
    ).toBeInTheDocument();
    const uninstallingBtn = screen.getByRole("button", {
      name: /^Uninstalling\.\.\.$/i,
    });
    expect(uninstallingBtn).toBeDisabled();

    // Open Chroma Detail page: live uninstall banner shown, Create Instance disabled
    await user.click(screen.getByText("Chroma"));
    expect(
      await screen.findByText(/Creating instances is temporarily disabled/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Create Instance/i }),
    ).toBeDisabled();

    // Navigate to Local Runtimes -> New Instance modal, select Chroma -> blocked from submitting
    await user.click(
      within(nav).getByRole("button", { name: /Local Runtimes/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /New Instance/i }),
    );
    const createDialog = await screen.findByRole("dialog");
    const engineSelect = within(createDialog).getAllByRole("combobox")[0];
    await user.selectOptions(engineSelect, "chroma");
    expect(
      within(createDialog).getByText(
        /is currently being uninstalled or cleaned up/i,
      ),
    ).toBeInTheDocument();
    expect(
      within(createDialog).getByRole("button", { name: /^Create Instance$/i }),
    ).toBeDisabled();

    // Complete cleanup and verify Background Activity returns to idle
    state.deferredCleanup?.resolve({
      removed_count: 1,
      freed_bytes: 55364096,
      removed_ids: ["eng-chroma-144"],
      skipped: [],
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Background Activity" }),
      ).toHaveAttribute("data-active", "false");
    });
  });
});

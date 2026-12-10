# Changelog

All notable changes to Emvect (formerly EmbedBay) are documented in this file.
Release notes for each tagged build are automatically extracted from the matching version section below and included in both the GitHub Release and the in-app updater feed (`latest.json`).

## v0.2.3

### What's New
- **Background Storage Compaction (Chroma & SQLite-vec):** Added a `compact_instance` backend command and **Compact Storage** UI workflow that safely stops running databases, runs SQLite `WAL` checkpoint + `VACUUM` (and prunes orphaned Chroma UUID HNSW segment folders), restarts automatically, and refreshes disk usage in the background. Deleting a collection on Chroma or SQLite-vec now also prompts with a one-click **Compact Storage** action.
- **Redesigned Database, Collection & Logs Pages:** Split the Explorer into distinct Database Overview, Collection Workspace, and full-height Instance Logs pages with unified container alignment, consistent breadcrumb typography, and zero duplicate Refresh icons.
- **Unified `+ Add Data ▾` & `Export` Workflow:** Replaced `Upsert Record` and `Import / Export` with a clear **`+ Add Data ▾`** dropdown (*Add Single Record*, *Ingest Documents*, *Import File*), a standalone **`Export`** button, and a **`⋯` Collection actions** menu.
- **Icon-Only Collapsed Sidebar:** Toggling the sidebar (`Ctrl+B` / titlebar button) now collapses it into a sleek 52px icon-only rail with hover tooltips and live status indicator dots instead of hiding navigation completely.

### UI & UX Improvements
- **Local Runtimes Redesign:** Clicking **Logs** in Local Runtimes now opens the shared Explorer Logs page instead of rendering logs below the cards, and runtime card footers are streamlined with a labeled `⋯` actions menu.
- **Compact Search & Consistent Collection Views:** Unified the `Records`, `Search`, and `2D/3D` toolbars, kept **Compare A/B** promoted in Search, compacted the Search query/parameter/filter layout into 3 clean rows, renamed `Vectors` to **Return Embeddings**, and slimmed empty `FilterBuilder` bars.
- **Cleaner Notifications & Auto-Read:** Opening the Notifications bell automatically marks all notifications as read, and only errors plus important lifecycle/data events are persisted in the bell (keeping copy/filter feedback toast-only).
- **Navigation & Refresh Feedback:** Settings always opens on **General** by default, switching to Engine Store resets to the catalog list, and clicking Refresh now animates smoothly and flashes a brief `✓ Updated` confirmation.

## v0.2.2

### What's New
- **Persistent & Cancellable Migrations:** Active collection migrations now persist across page switches in global state, display live progress (processed/total, percentage, and ETA) in the **Migrations** page, **Activity Rail** badge, and **Background Activity** popover, and support clean **Stop** cancellation per batch/embedding chunk.
- **Unlimited Collection Migrations:** Removed the hidden 50,000-record default cap so large collections (270k+ vectors) migrate completely by default, with an optional **Max Records** override (blank = All), raised batch size support up to 1,000, and added cursor-end/stalled guards.
- **Non-Blocking Background Collection Deletion:** Deleting large collections now runs in the background with a spinning `Deleting...` state on the collection card, an info toast, and elapsed-time tracking in **Background Activity** instead of blocking the modal.
- **2D/3D Embedding Visualizer Guide:** Added a concise explanation bar, a collapsible **"What is this for?"** guide (covering use cases, PCA vs. UMAP, and interactive tips), and tooltips on projection/dimension controls.
- **Bidirectional Filter Mode Carry-Over:** Switching between **Visual Mode** and **Raw JSON** in `FilterBuilder` now translates conditions into the active engine's native JSON format (Chroma/Pinecone, Qdrant, Elasticsearch/OpenSearch, and flat key-value engines) and parses standard Raw JSON back to Visual Mode — preserving your previous draft instead of wiping filters if custom JSON cannot be mapped.

### Bug Fixes & Performance
- **Low-RAM 2D/3D Embedding Visualizer:** Replaced the ~4.5 MB `plotly.js-dist-min` WebGL bundle with a lazy-loaded, zero-dependency HTML5 `<canvas>` 2D/3D scientific scatter renderer featuring adaptive 3D back-face grid walls, real numeric axis ticks, hover spike drop-lines, and a compact zoom/reset modebar—eliminating the 300–450 MB visualizer RAM spike. Optimized Rust PCA/UMAP projection to use in-place `f32` matrices and drop raw vectors early (~4× lower backend peak RAM).
- **Migrations & Top-Bar UI Fixes:** Fixed the **Re-Embedding** dropdown text overflow on the Migrations page with a balanced 2×2 grid layout, and stabilized the top-bar Notifications bell icon color so it no longer flips colors based on incoming notification type.
- **Skip `list_collections` on Logs & Session Caching:** Opening **Logs** for a running local database no longer triggers `list_collections` in the background (preventing lazy-loaded engines like Chroma from loading gigabytes of collection segments into RAM just to view logs). Navigating back to previously explored local connections now reuses the in-memory session cache until you click **Refresh** or stop the instance, and duplicate collection fetches from Local Runtimes were eliminated.
- **Explicit Apply for Record Filters:** Typing in record metadata filter fields now updates a local draft and only queries the database when you click **Apply** (or press **Enter**), instead of firing a query on every keystroke.

## v0.2.1

### What's New
- **Top-Bar Notifications Center:** Added an anchored Notifications popover in the top bar with an unread badge, persistent filter tabs (`all`, `error`, `success`, `info`), always-visible **Read all** and **Clear** controls, one-click message copy, and direct links from error notifications to Debug Logs.
- **Persistent Debug Logging & Error Boundary:** Added opt-in Debug Logging with a live log viewer and management controls in **Settings → Diagnostics**, plus a React crash `ErrorBoundary` and global uncaught error capture.
- **Faster Bounded Embedding Visualizer:** Added Rust-side `project_collection_sample` pagination that strips raw float vectors from IPC payloads, along with interactive sample-size slider/apply controls and improved scatter plot legend UX.
- **Cancellable Document Ingestion Scanning:** Added live directory scan progress, configurable file size limits and excluded folders, oversized/unreadable file skipping, and cancel controls for both chunk preview and ingestion.
- **Live Download & Task ETAs:** Added real-time remaining time (`ETA`) estimates for engine downloads, app updates, and active transfer/ingestion jobs.
- **Inline Form Validation:** Added engine-specific collection name validation rules in Create Collection, inline Extra JSON validation in Remote Connections, and inline dimension validation in Embedding Profiles.

### Maintenance & Security
- **Dependency Updates & Cargo Audit Config:** Upgraded `rusqlite` (`0.43`), `zip` (`9`), and `mysql_async` (`0.37`), and added `.cargo/audit.toml` advisory tracking.

## v0.2.0

### Breaking Changes & Rebrand
- **Renamed EmbedBay → Emvect (`com.emvect.app`):** Updated the application name, bundle identifier, executables, installers, and repository links to **Emvect** (`HeronKyaw/emvect`).
- **Guided Full-Screen Migration from EmbedBay:** Existing EmbedBay users upgrading to Emvect are greeted with a full-screen confirmation and live progress screen that automatically moves `app.db`, downloaded engines (`bin/`), local vector database instances (`instances/`), and manifests from `com.embedbay.app` → `com.emvect.app`, rewrites stored paths, migrates OS Keyring credentials and Windows Startup registration, and cleans up the legacy folder on completion.
- **New `emvect` Internal Database Naming:** Newly created DuckDB, SQLite-vec, LanceDB, MariaDB, SurrealDB, Elasticsearch, and OpenSearch instances use `emvect` metadata/namespace/cluster naming, while migrated EmbedBay instances automatically upgrade or preserve compatibility with zero data loss.

### What's New
- **macOS & Linux Desktop Support:** Added native Apple Silicon (`aarch64`) & Intel (`x64`) macOS builds (`.dmg`, `.app`) and Linux `x64` builds (`AppImage`, `.deb`, `.rpm`) with POSIX process-group lifecycle management, macOS overlay titlebar + Dock reopen handling, OS-native credential storage (macOS Keychain & Linux Secret Service), and platform-aware keyboard shortcuts (`⌘` on macOS, `Ctrl` on Windows/Linux).
- **Create Collection Guidance & Smart Presets:** Added quick numeric dimension pills (`384`, `768`, `1024`, `1536`, `3072`), an inline **From profile…** Embedding Profile matcher (auto-filled from your default profile), a 3-option **Distance Metric** selector (`Cosine`, `Dot Product`, `Euclidean (L2)`) with live contextual explanations, engine-specific dynamic-dimension notices for Chroma/Weaviate, and a collapsible **"Guide: What should I pick?"** cheat sheet with clickable model-dimension rows.
- **Weaviate & Redis Stack Local Providers:** Added native local runtime providers for Weaviate and Redis Stack on macOS and Linux.
- **Engine Store OS & Architecture Badges:** Added OS and architecture compatibility badges with tooltips across Engine Store cards and Engine Detail pages, while clearly marking platform-specific engines.
- **Branded 2× HiDPI Windows Installer Assets:** Added `scripts/generate-installer-assets.ps1` and updated NSIS/WiX installer branding assets (`sidebar.bmp`, `header.bmp`, `dialog.bmp`, `banner.bmp`) with HiDPI `FitControl` scaling and right-aligned header branding.
- **Opt-In Pre-release Updates Channel & Terms & Conditions:** Added a **Try Pre-release Versions** toggle in **Settings → About → Software Updates** gated behind an explicit **Pre-release Program Terms & Conditions** dialog, with channel-aware background tray checks and Ed25519-verified delivery.

### Bug Fixes
- **Archive Extraction Hardening:** Preserved Unix executable permissions and safe internal symlinks in `.zip` and `.tar.gz` engine archives, added safe internal hard-link handling, and blocked escaping symlink/hard-link paths.
- **Unix Engine Initialization:** Passed `--auth-root-authentication-method=normal` to `mariadb-install-db` on Unix for local TCP root access, and configured instance-local Unix sockets for MariaDB and PostgreSQL.
- **Remote Connection Deletion Guard:** Added an explicit confirmation dialog before deleting remote vector database connections in Explorer.
- **Nested Dialog Close Isolation:** Stopped nested `<dialog>` close/cancel events from bubbling to outer modal dialogs such as Settings.
- **Cleaner Release Assets:** Automatically removes redundant `.sig` assets from GitHub Releases once Ed25519 signatures are embedded in `latest.json`.

## v0.2.0-beta.2

### What's New
- **Create Collection Guidance & Smart Presets:** Added quick numeric dimension pills (`384`, `768`, `1024`, `1536`, `3072`), an inline **From profile…** Embedding Profile matcher (auto-filled from your default profile), a 3-option **Distance Metric** selector (`Cosine`, `Dot Product`, `Euclidean (L2)`) with live contextual explanations, engine-specific dynamic-dimension notices for Chroma/Weaviate, and a collapsible **"Guide: What should I pick?"** cheat sheet with clickable model-dimension rows.
- **Branded 2× HiDPI Windows Installer Assets:** Added `scripts/generate-installer-assets.ps1` and updated NSIS/WiX installer branding assets (`sidebar.bmp`, `header.bmp`, `dialog.bmp`, `banner.bmp`) with HiDPI `FitControl` scaling and right-aligned header branding.

## v0.2.0-beta.1

### Breaking Changes & Rebrand
- **Renamed EmbedBay → Emvect (`com.emvect.app`):** Updated the application name, bundle identifier, executables, installers, and repository links to **Emvect** (`HeronKyaw/emvect`).
- **Guided Full-Screen Migration from EmbedBay:** Existing EmbedBay users upgrading to Emvect are greeted with a full-screen confirmation and live progress screen that automatically moves `app.db`, downloaded engines (`bin/`), local vector database instances (`instances/`), and manifests from `com.embedbay.app` → `com.emvect.app`, rewrites stored paths, migrates OS Keyring credentials and Windows Startup registration, and cleans up the legacy folder on completion.
- **New `emvect` Internal Database Naming:** Newly created DuckDB, SQLite-vec, LanceDB, MariaDB, SurrealDB, Elasticsearch, and OpenSearch instances use `emvect` metadata/namespace/cluster naming, while migrated EmbedBay instances automatically upgrade or preserve compatibility with zero data loss.

### What's New
- **macOS & Linux Desktop Support (Beta):** Added native Apple Silicon (`aarch64`) & Intel (`x64`) macOS builds (`.dmg`, `.app`) and Linux `x64` builds (`AppImage`, `.deb`, `.rpm`) with POSIX process-group lifecycle management, macOS overlay titlebar + Dock reopen handling, OS-native credential storage (macOS Keychain & Linux Secret Service), and platform-aware keyboard shortcuts (`⌘` on macOS, `Ctrl` on Windows/Linux).
- **Opt-In Pre-release Updates Channel & Terms & Conditions:** Added a **Try Pre-release Versions** toggle in **Settings → About → Software Updates** gated behind an explicit **Pre-release Program Terms & Conditions** dialog, with channel-aware background tray checks and Ed25519-verified pre-release delivery.
- **Weaviate & Redis Stack Local Providers:** Added native local runtime providers for Weaviate and Redis Stack on macOS and Linux.
- **Engine Store OS & Architecture Badges:** Added OS and architecture compatibility badges with tooltips across Engine Store cards and Engine Detail pages, while clearly marking platform-specific engines.

### Bug Fixes
- **Archive Extraction Hardening:** Preserved Unix executable permissions and safe internal symlinks in `.zip` and `.tar.gz` engine archives, added safe internal hard-link handling, and blocked escaping symlink/hard-link paths.
- **Unix Engine Initialization:** Passed `--auth-root-authentication-method=normal` to `mariadb-install-db` on Unix for local TCP root access, and configured instance-local Unix sockets for MariaDB and PostgreSQL.
- **Remote Connection Deletion Guard:** Added an explicit confirmation dialog before deleting remote vector database connections in Explorer.
- **Nested Dialog Close Isolation:** Stopped nested `<dialog>` close/cancel events from bubbling to outer modal dialogs such as Settings.

## v0.1.5

### What's New
- **Opt-In Pre-release Updates Channel & Terms & Conditions:** Added a **Try Pre-release Versions** toggle in **Settings → About → Software Updates** gated behind an explicit **Pre-release Program Terms & Conditions** dialog, enabling Stable users to opt in to `v0.2.0-beta.x` builds in-app with full Ed25519 signature verification.
- **Channel-Aware Background Tray Updates:** Minimized-to-tray background update checks now respect your selected Stable or Pre-release update channel.

### Bug Fixes
- **Nested Dialog Close Isolation:** Stopped nested `<dialog>` close/cancel events from bubbling to outer modal dialogs such as Settings.

## v0.1.4

### What's New
- **Collection-Scoped Mode Switcher & Interactive Breadcrumbs:** Replaced the floating collection tab bar with an integrated `Records | Search | 2D/3D` mode switcher and interactive breadcrumb segments (`Connections / <Connection> ▾ / <Collection> ▾`) for fast connection and collection switching.
- **Whole-Page Explorer & Search Scrolling:** Updated Vector Explorer, Search Playground, and `RecordTable` to scroll naturally as a single page so search controls, score telemetry, and results are no longer trapped inside a cramped table viewport.
- **Resizable & Toggleable Sidebar (`Ctrl+B`):** Added drag-to-resize (`160px–300px`, double-click to reset, persisted across sessions), a `Ctrl+B` (`⌘B`) keyboard shortcut, a titlebar toggle button, and a Command Palette entry.
- **Top-Bar Downloads & Background Activity Center:** Moved engine/app downloads and background workspace jobs (document chunking/ingestion, imports/exports, engine uninstalls, backups, restores, and migrations) into two dedicated, fixed-width top-bar icon buttons with pinned center search alignment.
- **Record Deletion Confirmation:** Added explicit destructive confirmation dialogs before deleting single records, bulk-selected records, or records inside the Record Inspector.

### Bug Fixes
- **Background Document Ingestion & Auto-Refresh:** Minimizing or clicking outside the Import/Export dialog while chunking/embedding now preserves live progress in the top bar without duplicating the background toast, and automatically refreshes collection records and counts upon completion.
- **Global Engine Uninstall Tracking:** Tracked engine uninstalls in global store state so closing the uninstall dialog no longer leaves **Uninstall** or **Create Instance** clickable or causes Windows `Access is denied` errors on retry.
- **In-Collection Delete Cleanup:** Deleting a collection while viewing it now closes all tabs (`Records`, `Search`, `2D/3D`) for that collection and returns immediately to the Collections overview.
- **Engine Store Card Alignment:** Fixed adjacent Engine Store cards stretching vertically when a neighboring card expands to show download progress.

## v0.1.3

### What's New
- **In-App Update Module:** Added an offline-first update check during the splash screen, a slim top workspace **Update Banner** with **What's New** / **Update Now** actions, indicator dots on **Settings** and **About**, and a **Command Palette (`Ctrl+K`)** update action.
- **Background Download & Restart Prompt:** Updates now download in the background (tracked in the bottom **Status Bar** Downloads popover) and prompt with **Install & Restart Now** or **Later** once finished.
- **Formatted Live Release Notes:** Fetches the live GitHub Release description and renders formatted Markdown (**What's New / Bug Fixes**) cleanly inside **Settings → About**, stripping web-only installer boilerplate.
- **Clickable Windows Tray Notifications:** When running in the background (`--minimized`), EmbedBay sends a native Windows toast notification once per new release; clicking it opens EmbedBay directly to **Settings → About**.

### Bug Fixes
- **Post-Update Relaunch:** Reopens the full EmbedBay window automatically after installing an update instead of staying minimized in the system tray.
- **Safe Database Shutdown on Update:** Gracefully stops running local vector database services before applying an in-app update.

## v0.1.2

### Bug Fixes
- **Launch on OS Startup (Windows):** Fixed an issue where EmbedBay failed to start minimized in the system tray after a reboot when Windows Explorer's taskbar was not yet ready. Tray initialization now retries in the background and falls back to opening the main window if the tray remains unavailable.
- **Autostart Path Refresh:** Re-registers the autostart entry on launch when enabled so it always points to the current executable with `--minimized` after upgrades or moves.

## v0.1.1

### What's New
- Added Engine Detail product views, downloadable engine progress tracking with pause/resume/stop, and Migrations page.
- Added full-page animated onboarding flow and engine last-used grace period.
- Fixed clearing instance group to Ungrouped and live-editing running instance metadata.

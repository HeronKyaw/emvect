# Emvect Release Integrity, Signing & Privacy Policy

## 1. Release Integrity Overview

Emvect is an open-source, MIT-licensed cross-platform desktop application (Windows, macOS, and Linux) built directly from public tagged commits in GitHub Actions (`.github/workflows/release.yml`).

- **Windows Installers (`.exe` / `.msi`):** Distributed **without a commercial Authenticode certificate** (community open-source release). On first launch, Windows SmartScreen may display *"Windows protected your PC"* — click **More info → Run anyway** after verifying the SHA-256 checksum from the GitHub Release page.
- **macOS Disk Images (`.dmg` — Apple Silicon & Intel):** Distributed **without an Apple Developer ID certificate / notarization** (community open-source release). After dragging `Emvect.app` to `/Applications`, clear the browser quarantine attribute once before first launch:
  ```bash
  xattr -cr /Applications/Emvect.app
  ```
- **Linux Packages (`.AppImage`, `.rpm`, `.deb`):** Built on `ubuntu-22.04` for broad `glibc` compatibility across Fedora (`.rpm` or `.AppImage`), Ubuntu/Debian (`.deb` or `.AppImage`), Arch, and openSUSE.
- **In-App Auto-Updater:** All self-updates delivered via `tauri-plugin-updater` are cryptographically signed with Emvect's Ed25519 release key and verified against `plugins.updater.pubkey` in `backend/tauri.conf.json` before installation.
- **Engine Downloads:** Local vector database binaries downloaded through the Engine Store are fetched directly from upstream HTTPS release URLs in `manifests/engines.json` and verified against pinned SHA-256 checksums before extraction.

---

## 2. Team & Roles

| Role | Member | Responsibility |
| --- | --- | --- |
| **Project Maintainer / Owner** | Wunna Kyaw ([@HeronKyaw](https://github.com/HeronKyaw)) | Repository administration, code review, release tagging |
| **Committers / Reviewers** | Wunna Kyaw ([@HeronKyaw](https://github.com/HeronKyaw)) | Reviewing and merging changes into `main` |

External contributions submitted via Pull Requests are reviewed by a maintainer before merging into `main`.

---

## 3. Build Provenance

- Official Windows, macOS, and Linux releases are built exclusively from tagged commits (`v*.*.*`) on the public [`HeronKyaw/emvect`](https://github.com/HeronKyaw/emvect) GitHub repository via GitHub Actions (`.github/workflows/release.yml`).
- The CI pipeline runs `cargo test --manifest-path backend/Cargo.toml`, `npm --prefix frontend test`, and `npm --prefix frontend run build` prior to packaging desktop installers.

---

## 4. Scope of Distributed Artifacts

### Built & Published by Emvect CI
- **Windows (`x64`):** `Emvect_<version>_x64-setup.exe` (NSIS) and `Emvect_<version>_x64_en-US.msi` (WiX)
- **macOS (`aarch64` & `x64`):** `Emvect_<version>_aarch64.dmg` (Apple Silicon), `Emvect_<version>_x64.dmg` (Intel), and `.app.tar.gz` updater bundles
- **Linux (`x64`):** `Emvect_<version>_amd64.AppImage` (universal), `Emvect-<version>-1.x86_64.rpm` (Fedora/RHEL), and `Emvect_<version>_amd64.deb` (Ubuntu/Debian)
- **Auto-Updater Metadata:** `latest.json` — Tauri auto-updater manifest with embedded Ed25519 signatures covering all supported desktop targets

### Not Bundled by Emvect
Emvect **does not** bundle third-party database binaries inside its installers. Local Tier 1 engines (Qdrant, Chroma, PostgreSQL + pgvector, Meilisearch, SurrealDB, Elasticsearch, OpenSearch, MariaDB 11.8 Vector, and DuckDB + vss) are downloaded on demand by the user directly from their official upstream HTTPS release URLs listed in `manifests/engines.json`, and every download is verified against its pinned SHA-256 checksum before extraction.

---

## 5. Privacy Policy (Zero-Telemetry Disclosure)

Emvect is a local-first desktop application designed to manage and inspect vector databases on your own machine or your own configured infrastructure.

- **No Telemetry or Analytics:** Emvect collects **no** usage analytics, crash telemetry, tracking identifiers, or behavioral metrics, and does not transmit data to Emvect authors or third-party analytics services.
- **Network Connections Initiated by Emvect:**
  1. **Engine Downloads:** When you click *Install* in the Engine Store, Emvect downloads the requested engine archive directly from the upstream HTTPS URL in `manifests/engines.json` and verifies its SHA-256 digest.
  2. **Auto-Updater Checks:** `tauri-plugin-updater` queries `https://github.com/HeronKyaw/emvect/releases/latest/download/latest.json` and verifies any update payload against the bundled Ed25519 public key (`plugins.updater.pubkey` in `backend/tauri.conf.json`).
  3. **User-Configured Connections & Embeddings:** Remote vector database adapters and HTTP embedding profiles (Ollama, OpenAI-compatible, Google Gemini, Cohere, Voyage AI, HuggingFace TEI) connect only to endpoints you explicitly configure and invoke.
- **Local Storage & Credentials:** Application metadata and instance configurations reside locally in the OS app-data directory (`%LOCALAPPDATA%\com.emvect.app` on Windows, `~/Library/Application Support/com.emvect.app` on macOS, `~/.local/share/com.emvect.app` on Linux). Remote API keys and tokens are stored in the OS native keyring (**Windows Credential Manager**, **macOS Keychain**, or **Linux Secret Service**) via `keyring` and are never written in plaintext to SQLite or log files.

---

## 6. Security & Incident Reporting

If you discover a security vulnerability, suspect a compromised release artifact, or need to report abuse, please open a private report via [GitHub Security Advisories](https://github.com/HeronKyaw/emvect/security/advisories/new).

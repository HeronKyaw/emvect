use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State, Url};

use crate::db::Database;
use crate::AppState;

pub const STABLE_LATEST_JSON_URL: &str =
    "https://github.com/HeronKyaw/emvect/releases/latest/download/latest.json";
pub const GITHUB_RELEASES_API_URL: &str =
    "https://api.github.com/repos/HeronKyaw/emvect/releases?per_page=20";
pub const UPDATE_CHANNEL_SETTING_KEY: &str = "update_channel";
pub const PRERELEASE_TNC_VERSION_KEY: &str = "prerelease_tnc_accepted_version";
pub const PRERELEASE_TNC_ACCEPTED_AT_KEY: &str = "prerelease_tnc_accepted_at";
pub const UPDATE_DOWNLOAD_PROGRESS_EVENT: &str = "emvect://update-download-progress";
pub const MICROSOFT_STORE_PRODUCT_ID: &str = "9MXK961P82BR";
pub const MICROSOFT_STORE_URL: &str = "ms-windows-store://pdp/?productid=9MXK961P82BR";

#[cfg(desktop)]
pub struct PendingAppUpdate {
    pub update: tauri_plugin_updater::Update,
    pub downloaded_bytes: Option<Vec<u8>>,
    pub channel: String,
    pub is_prerelease: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppUpdateInfo {
    pub version: String,
    pub current_version: String,
    pub date: Option<String>,
    pub body: Option<String>,
    pub is_prerelease: bool,
    pub channel: String,
    pub managed_by_store: bool,
    pub store_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateChannelStatus {
    pub update_channel: String,
    pub prerelease_tnc_accepted_version: Option<String>,
    pub prerelease_tnc_accepted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "lowercase")]
pub enum UpdateDownloadProgressEvent {
    Started { content_length: Option<u64> },
    Progress { chunk_length: usize },
    Finished,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubRelease {
    pub tag_name: String,
    pub draft: bool,
    pub prerelease: bool,
    #[serde(default)]
    pub assets: Vec<GitHubReleaseAsset>,
}

pub fn normalize_update_channel(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "stable" => Ok("stable"),
        "prerelease" => Ok("prerelease"),
        other => Err(format!(
            "Invalid update channel '{}': expected 'stable' or 'prerelease'",
            other
        )),
    }
}

pub fn read_update_channel(db: &Database) -> String {
    match db
        .get_app_setting(UPDATE_CHANNEL_SETTING_KEY)
        .ok()
        .flatten()
        .as_deref()
    {
        Some("prerelease") => "prerelease".to_string(),
        _ => "stable".to_string(),
    }
}

pub fn is_prerelease_version(version: &str) -> bool {
    let trimmed = version.trim().trim_start_matches(['v', 'V']);
    semver::Version::parse(trimmed)
        .map(|v| !v.pre.is_empty())
        .unwrap_or_else(|_| trimmed.contains('-'))
}

pub fn select_highest_release_manifest_url(
    releases: &[GitHubRelease],
    include_prereleases: bool,
) -> Option<String> {
    let mut best: Option<(semver::Version, String)> = None;

    for release in releases {
        if release.draft {
            continue;
        }
        let raw_ver = release.tag_name.trim().trim_start_matches(['v', 'V']);
        let Ok(parsed_ver) = semver::Version::parse(raw_ver) else {
            continue;
        };
        let is_pre = release.prerelease || !parsed_ver.pre.is_empty();
        if is_pre && !include_prereleases {
            continue;
        }
        let Some(asset) = release
            .assets
            .iter()
            .find(|a| a.name.eq_ignore_ascii_case("latest.json"))
        else {
            continue;
        };

        let is_newer = match &best {
            None => true,
            Some((current_best, _)) => parsed_ver > *current_best,
        };
        if is_newer {
            best = Some((parsed_ver, asset.browser_download_url.clone()));
        }
    }

    best.map(|(_, url)| url)
}

async fn resolve_updater_endpoints(include_prereleases: bool, timeout: Duration) -> Vec<Url> {
    let stable_url = Url::parse(STABLE_LATEST_JSON_URL).expect("valid stable latest.json URL");
    if !include_prereleases {
        return vec![stable_url];
    }

    let client = match reqwest::Client::builder()
        .timeout(timeout)
        .user_agent(format!("Emvect/{}", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(c) => c,
        Err(_) => return vec![stable_url],
    };

    let resp = match client
        .get(GITHUB_RELEASES_API_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return vec![stable_url],
    };

    let releases = match resp.json::<Vec<GitHubRelease>>().await {
        Ok(list) => list,
        Err(_) => return vec![stable_url],
    };

    if let Some(manifest_url) = select_highest_release_manifest_url(&releases, true) {
        if let Ok(parsed) = Url::parse(&manifest_url) {
            return vec![parsed, stable_url];
        }
    }

    vec![stable_url]
}

fn current_unix_timestamp_string() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    secs.to_string()
}

pub fn persist_update_channel(
    db: &Database,
    channel: &str,
    accepted_tnc_version: Option<&str>,
) -> Result<UpdateChannelStatus, String> {
    let normalized = normalize_update_channel(channel)?;

    if normalized == "prerelease" {
        let tnc_ver = accepted_tnc_version
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                "Accepting the Pre-release Terms & Conditions is required before enabling pre-release updates."
                    .to_string()
            })?;
        let accepted_at = current_unix_timestamp_string();
        db.set_app_setting(PRERELEASE_TNC_VERSION_KEY, tnc_ver)
            .map_err(|e| e.to_string())?;
        db.set_app_setting(PRERELEASE_TNC_ACCEPTED_AT_KEY, &accepted_at)
            .map_err(|e| e.to_string())?;
    }

    db.set_app_setting(UPDATE_CHANNEL_SETTING_KEY, normalized)
        .map_err(|e| e.to_string())?;

    let stored_tnc_version = db
        .get_app_setting(PRERELEASE_TNC_VERSION_KEY)
        .ok()
        .flatten();
    let stored_tnc_at = db
        .get_app_setting(PRERELEASE_TNC_ACCEPTED_AT_KEY)
        .ok()
        .flatten();

    Ok(UpdateChannelStatus {
        update_channel: normalized.to_string(),
        prerelease_tnc_accepted_version: stored_tnc_version,
        prerelease_tnc_accepted_at: stored_tnc_at,
    })
}

#[cfg(desktop)]
pub async fn check_for_update_with_channel(
    app: &AppHandle,
    include_prereleases: bool,
    timeout_ms: Option<u64>,
) -> Result<Option<tauri_plugin_updater::Update>, String> {
    use tauri_plugin_updater::UpdaterExt;

    let timeout = Duration::from_millis(timeout_ms.unwrap_or(15_000).clamp(2_000, 60_000));
    let endpoints = resolve_updater_endpoints(include_prereleases, timeout).await;

    let updater = app
        .updater_builder()
        .endpoints(endpoints)
        .map_err(|e| e.to_string())?
        .timeout(timeout)
        .build()
        .map_err(|e| e.to_string())?;

    updater.check().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_update_channel(
    state: State<'_, AppState>,
    channel: String,
    accepted_tnc_version: Option<String>,
) -> Result<UpdateChannelStatus, String> {
    let status = persist_update_channel(&state.db, &channel, accepted_tnc_version.as_deref())?;

    #[cfg(desktop)]
    {
        let mut guard = state.pending_update.lock().await;
        *guard = None;
    }

    Ok(status)
}

#[tauri::command]
pub async fn check_for_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
    timeout_ms: Option<u64>,
) -> Result<Option<AppUpdateInfo>, String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, state, timeout_ms);
        return Ok(None);
    }

    #[cfg(desktop)]
    {
        let channel = read_update_channel(&state.db);
        let include_prereleases = channel == "prerelease";
        let next = check_for_update_with_channel(&app, include_prereleases, timeout_ms).await?;

        let mut guard = state.pending_update.lock().await;
        let Some(update) = next else {
            *guard = None;
            return Ok(None);
        };

        let is_prerelease = is_prerelease_version(&update.version);
        let managed_by_store = crate::platform::is_msix_package();
        let info = AppUpdateInfo {
            version: update.version.clone(),
            current_version: update.current_version.clone(),
            date: update.date.map(|d| d.to_string()),
            body: update.body.clone(),
            is_prerelease,
            channel: channel.clone(),
            managed_by_store,
            store_url: managed_by_store.then(|| MICROSOFT_STORE_URL.to_string()),
        };

        let same_version_already_downloaded = guard
            .as_ref()
            .is_some_and(|p| p.update.version == update.version && p.downloaded_bytes.is_some());

        if !same_version_already_downloaded {
            *guard = Some(PendingAppUpdate {
                update,
                downloaded_bytes: None,
                channel,
                is_prerelease,
            });
        }

        Ok(Some(info))
    }
}

#[tauri::command]
pub async fn download_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        return Err("In-app updates are only supported on desktop.".to_string());
    }

    #[cfg(desktop)]
    {
        if crate::platform::is_msix_package() {
            return crate::platform::open_microsoft_store_product(MICROSOFT_STORE_PRODUCT_ID);
        }

        let update = {
            let guard = state.pending_update.lock().await;
            let Some(pending) = guard.as_ref() else {
                return Err("No available update found. Check for updates first.".to_string());
            };
            if pending.downloaded_bytes.is_some() {
                let _ = app.emit(
                    UPDATE_DOWNLOAD_PROGRESS_EVENT,
                    UpdateDownloadProgressEvent::Finished,
                );
                return Ok(());
            }
            pending.update.clone()
        };

        let app_for_chunk = app.clone();
        let app_for_finish = app.clone();
        let started_flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let started_for_chunk = std::sync::Arc::clone(&started_flag);

        let bytes = update
            .download(
                move |chunk_length, content_length| {
                    if !started_for_chunk.swap(true, std::sync::atomic::Ordering::SeqCst) {
                        let _ = app_for_chunk.emit(
                            UPDATE_DOWNLOAD_PROGRESS_EVENT,
                            UpdateDownloadProgressEvent::Started { content_length },
                        );
                    }
                    let _ = app_for_chunk.emit(
                        UPDATE_DOWNLOAD_PROGRESS_EVENT,
                        UpdateDownloadProgressEvent::Progress { chunk_length },
                    );
                },
                move || {
                    let _ = app_for_finish.emit(
                        UPDATE_DOWNLOAD_PROGRESS_EVENT,
                        UpdateDownloadProgressEvent::Finished,
                    );
                },
            )
            .await
            .map_err(|e| e.to_string())?;

        let mut guard = state.pending_update.lock().await;
        if let Some(pending) = guard.as_mut() {
            if pending.update.version == update.version {
                pending.downloaded_bytes = Some(bytes);
            }
        }

        Ok(())
    }
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        return Err("In-app updates are only supported on desktop.".to_string());
    }

    #[cfg(desktop)]
    {
        if crate::platform::is_msix_package() {
            return crate::platform::open_microsoft_store_product(MICROSOFT_STORE_PRODUCT_ID);
        }

        let (update, bytes) = {
            let mut guard = state.pending_update.lock().await;
            let Some(pending) = guard.as_mut() else {
                return Err("No downloaded update is ready to install.".to_string());
            };
            let Some(bytes) = pending.downloaded_bytes.take() else {
                return Err("Update has not been downloaded yet.".to_string());
            };
            (pending.update.clone(), bytes)
        };

        let _ = state.process_manager.stop_all_instances().await;
        let _ = state.db.set_app_setting("post_update_show_window", "1");

        if let Err(err) = update.install(bytes.as_slice()) {
            let mut guard = state.pending_update.lock().await;
            if let Some(pending) = guard.as_mut() {
                if pending.update.version == update.version {
                    pending.downloaded_bytes = Some(bytes);
                }
            }
            return Err(err.to_string());
        }

        #[cfg(not(target_os = "windows"))]
        app.restart();

        #[cfg(target_os = "windows")]
        let _ = app;

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_release(tag: &str, draft: bool, prerelease: bool, has_manifest: bool) -> GitHubRelease {
        let assets = if has_manifest {
            vec![GitHubReleaseAsset {
                name: "latest.json".to_string(),
                browser_download_url: format!(
                    "https://github.com/HeronKyaw/emvect/releases/download/{tag}/latest.json"
                ),
            }]
        } else {
            vec![]
        };
        GitHubRelease {
            tag_name: tag.to_string(),
            draft,
            prerelease,
            assets,
        }
    }

    #[test]
    fn normalize_update_channel_validates_values() {
        assert_eq!(normalize_update_channel("stable").unwrap(), "stable");
        assert_eq!(
            normalize_update_channel(" PRERELEASE ").unwrap(),
            "prerelease"
        );
        assert!(normalize_update_channel("nightly").is_err());
        assert!(normalize_update_channel("").is_err());
    }

    #[test]
    fn persist_update_channel_requires_tnc_for_prerelease() {
        let tmp = tempfile::tempdir().expect("temp dir");
        let db = Database::init(tmp.path().to_path_buf()).expect("db init");

        assert_eq!(read_update_channel(&db), "stable");
        assert!(persist_update_channel(&db, "prerelease", None).is_err());
        assert!(persist_update_channel(&db, "prerelease", Some("   ")).is_err());
        assert_eq!(read_update_channel(&db), "stable");

        let enabled = persist_update_channel(&db, "prerelease", Some("1.0"))
            .expect("enable prerelease with tnc");
        assert_eq!(enabled.update_channel, "prerelease");
        assert_eq!(
            enabled.prerelease_tnc_accepted_version.as_deref(),
            Some("1.0")
        );
        assert!(enabled.prerelease_tnc_accepted_at.is_some());
        assert_eq!(read_update_channel(&db), "prerelease");

        let disabled = persist_update_channel(&db, "stable", None).expect("disable prerelease");
        assert_eq!(disabled.update_channel, "stable");
        assert_eq!(read_update_channel(&db), "stable");
    }

    #[test]
    fn select_highest_release_manifest_url_respects_semver_and_channel() {
        let releases = vec![
            make_release("v0.2.0-beta.2", true, true, true), // draft — ignored
            make_release("v0.2.0-beta.1", false, true, true),
            make_release("v0.1.5", false, false, true),
            make_release("v0.3.0-alpha.1", false, true, false), // missing latest.json — ignored
        ];

        assert_eq!(
            select_highest_release_manifest_url(&releases, false).as_deref(),
            Some("https://github.com/HeronKyaw/emvect/releases/download/v0.1.5/latest.json")
        );
        assert_eq!(
            select_highest_release_manifest_url(&releases, true).as_deref(),
            Some("https://github.com/HeronKyaw/emvect/releases/download/v0.2.0-beta.1/latest.json")
        );

        let with_final_020 = vec![
            make_release("v0.2.0-beta.1", false, true, true),
            make_release("v0.2.0", false, false, true),
        ];
        assert_eq!(
            select_highest_release_manifest_url(&with_final_020, true).as_deref(),
            Some("https://github.com/HeronKyaw/emvect/releases/download/v0.2.0/latest.json")
        );
    }
}

use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

const MAX_MEMORY_ENTRIES: usize = 1_000;
const MAX_LOG_FILE_BYTES: u64 = 5 * 1024 * 1024; // 5 MB
const MAX_ROTATED_FILES: usize = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DebugLogEntry {
    pub timestamp_ms: u64,
    pub level: String,
    pub source: String,
    pub message: String,
    pub details: Option<String>,
}

pub struct DebugLogStore {
    enabled: AtomicBool,
    log_dir: PathBuf,
    log_file: PathBuf,
    entries: Mutex<VecDeque<DebugLogEntry>>,
}

impl DebugLogStore {
    pub fn new(data_root: &Path, enabled: bool) -> Self {
        let log_dir = data_root.join("logs");
        let log_file = log_dir.join("emvect-debug.log");
        let mut initial = VecDeque::with_capacity(128);

        if let Ok(content) = fs::read_to_string(&log_file) {
            for line in content.lines().rev().take(MAX_MEMORY_ENTRIES) {
                if let Ok(entry) = serde_json::from_str::<DebugLogEntry>(line) {
                    initial.push_front(entry);
                }
            }
        }

        Self {
            enabled: AtomicBool::new(enabled),
            log_dir,
            log_file,
            entries: Mutex::new(initial),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::SeqCst)
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::SeqCst);
    }

    pub fn log_dir(&self) -> &Path {
        &self.log_dir
    }

    pub fn log_file(&self) -> &Path {
        &self.log_file
    }

    pub fn record(
        &self,
        level: &str,
        source: &str,
        message: impl Into<String>,
        details: Option<String>,
    ) {
        let norm_level = normalize_level(level);
        let always_capture = matches!(norm_level, "error" | "warn");
        if !always_capture && !self.is_enabled() {
            return;
        }

        let timestamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let entry = DebugLogEntry {
            timestamp_ms,
            level: norm_level.to_string(),
            source: source.trim().to_string(),
            message: message.into(),
            details: details.filter(|d| !d.trim().is_empty()),
        };

        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= MAX_MEMORY_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry.clone());
        }

        let _ = self.append_to_disk(&entry);
    }

    pub fn list(&self, limit: usize) -> Vec<DebugLogEntry> {
        let cap = limit.clamp(1, MAX_MEMORY_ENTRIES);
        let Ok(guard) = self.entries.lock() else {
            return Vec::new();
        };
        guard.iter().rev().take(cap).cloned().collect()
    }

    pub fn clear(&self) -> Result<(), String> {
        if let Ok(mut guard) = self.entries.lock() {
            guard.clear();
        }
        if self.log_file.exists() {
            fs::remove_file(&self.log_file)
                .map_err(|e| format!("Failed to clear debug log file: {}", e))?;
        }
        for idx in 1..=MAX_ROTATED_FILES {
            let rotated = self.rotated_path(idx);
            if rotated.exists() {
                let _ = fs::remove_file(rotated);
            }
        }
        Ok(())
    }

    fn rotated_path(&self, idx: usize) -> PathBuf {
        self.log_dir.join(format!("emvect-debug.log.{}", idx))
    }

    fn rotate_if_needed(&self) -> std::io::Result<()> {
        let Ok(meta) = fs::metadata(&self.log_file) else {
            return Ok(());
        };
        if meta.len() < MAX_LOG_FILE_BYTES {
            return Ok(());
        }

        for idx in (1..=MAX_ROTATED_FILES).rev() {
            let src = if idx == 1 {
                self.log_file.clone()
            } else {
                self.rotated_path(idx - 1)
            };
            let dst = self.rotated_path(idx);
            if src.exists() {
                let _ = fs::remove_file(&dst);
                let _ = fs::rename(&src, &dst);
            }
        }
        Ok(())
    }

    fn append_to_disk(&self, entry: &DebugLogEntry) -> std::io::Result<()> {
        fs::create_dir_all(&self.log_dir)?;
        self.rotate_if_needed()?;
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.log_file)?;
        if let Ok(line) = serde_json::to_string(entry) {
            writeln!(file, "{}", line)?;
        }
        Ok(())
    }
}

fn normalize_level(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "error" | "err" => "error",
        "warn" | "warning" => "warn",
        "debug" | "trace" => "debug",
        _ => "info",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_log_store_gates_verbose_logs_and_persists_errors() {
        let dir = tempfile::tempdir().expect("temp dir");
        let store = DebugLogStore::new(dir.path(), false);

        store.record("debug", "ui", "ignored while off", None);
        store.record("info", "ingest", "also ignored while off", None);
        store.record("warn", "graph", "always captured warn", None);
        store.record(
            "error",
            "visualizer",
            "crash captured",
            Some("stack line 1".to_string()),
        );

        let entries = store.list(50);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].level, "error");
        assert_eq!(entries[1].level, "warn");

        store.set_enabled(true);
        store.record("debug", "ingest", "now captured", None);
        let entries_after = store.list(50);
        assert_eq!(entries_after.len(), 3);
        assert_eq!(entries_after[0].level, "debug");

        // Reloading from disk restores persisted entries
        let reloaded = DebugLogStore::new(dir.path(), true);
        assert_eq!(reloaded.list(50).len(), 3);

        reloaded.clear().expect("clear logs");
        assert!(reloaded.list(50).is_empty());
        assert!(!reloaded.log_file().exists());
    }
}

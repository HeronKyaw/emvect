use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use serde::Serialize;

use crate::db::Database;
use crate::supervisor::metrics::dir_size_bytes;
use crate::supervisor::process_manager::ProcessManager;

#[derive(Debug, Clone, Serialize)]
pub struct CompactInstanceResult {
    pub instance_id: String,
    pub engine_type: String,
    pub before_bytes: u64,
    pub after_bytes: u64,
    pub freed_bytes: u64,
    pub restarted: bool,
    pub pruned_segments: usize,
    pub summary: String,
}

pub fn supports_instance_compaction(engine_type: &str) -> bool {
    matches!(engine_type, "chroma" | "sqlite_vec" | "sqlite-vec")
}

pub async fn compact_instance(
    db: &Database,
    pm: &Arc<ProcessManager>,
    instance_id: &str,
) -> Result<CompactInstanceResult, String> {
    let instance = db
        .get_instance(instance_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Instance '{}' not found", instance_id))?;

    if !supports_instance_compaction(&instance.engine_type) {
        return Err(format!(
            "Offline storage compaction is supported for Chroma and SQLite-vec instances (not '{}').",
            instance.engine_type
        ));
    }

    let was_running = pm.is_instance_running(instance_id).await;
    if was_running {
        pm.log_system(
            instance_id,
            "Stopping instance cleanly before compacting storage...",
        );
        pm.stop_instance(instance_id).await?;
    }

    let data_dir = PathBuf::from(&instance.data_dir);
    let engine_type = instance.engine_type.clone();
    let compact_dir = data_dir.clone();
    let compact_engine = engine_type.clone();

    let compact_res = tokio::task::spawn_blocking(move || {
        compact_data_dir(&compact_engine, &compact_dir)
    })
    .await
    .map_err(|e| format!("Compaction task failed: {}", e));

    let mut restarted = false;
    if was_running {
        pm.log_system(instance_id, "Restarting instance after storage compaction...");
        if pm.start_instance(instance_id).await.is_ok() {
            restarted = true;
        }
    }

    pm.refresh_instance_disk_bytes(instance_id).await;

    let outcome = compact_res??;
    pm.log_system(
        instance_id,
        &format!(
            "Storage compaction completed: {} -> {} (freed {} bytes, pruned {} orphan segment(s)).",
            outcome.before_bytes,
            outcome.after_bytes,
            outcome.freed_bytes,
            outcome.pruned_segments
        ),
    );

    Ok(CompactInstanceResult {
        instance_id: instance.id,
        engine_type,
        before_bytes: outcome.before_bytes,
        after_bytes: outcome.after_bytes,
        freed_bytes: outcome.freed_bytes,
        restarted,
        pruned_segments: outcome.pruned_segments,
        summary: outcome.summary,
    })
}

struct CompactOutcome {
    before_bytes: u64,
    after_bytes: u64,
    freed_bytes: u64,
    pruned_segments: usize,
    summary: String,
}

fn compact_data_dir(engine_type: &str, data_dir: &Path) -> Result<CompactOutcome, String> {
    if !data_dir.exists() {
        return Ok(CompactOutcome {
            before_bytes: 0,
            after_bytes: 0,
            freed_bytes: 0,
            pruned_segments: 0,
            summary: "Data directory does not exist yet.".to_string(),
        });
    }

    let before_bytes = dir_size_bytes(data_dir);

    let (pruned_segments, summary) = match engine_type {
        "chroma" => compact_chroma_dir(data_dir)?,
        "sqlite_vec" | "sqlite-vec" => compact_sqlite_dir(data_dir)?,
        _ => {
            return Err(format!(
                "Unsupported engine type for compaction: {}",
                engine_type
            ))
        }
    };

    let after_bytes = dir_size_bytes(data_dir);
    let freed_bytes = before_bytes.saturating_sub(after_bytes);

    Ok(CompactOutcome {
        before_bytes,
        after_bytes,
        freed_bytes,
        pruned_segments,
        summary,
    })
}

fn vacuum_sqlite_file(path: &Path) -> Result<(), String> {
    let conn = Connection::open(path)
        .map_err(|e| format!("Failed to open SQLite database '{}': {}", path.display(), e))?;
    conn.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA wal_checkpoint(TRUNCATE); VACUUM;")
        .map_err(|e| format!("Failed to vacuum '{}': {}", path.display(), e))?;
    Ok(())
}

fn read_chroma_active_segments(sqlite_path: &Path) -> Option<HashSet<String>> {
    let conn = Connection::open(sqlite_path).ok()?;
    let mut stmt = conn.prepare("SELECT id FROM segments").ok()?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .ok()?;

    let mut active = HashSet::new();
    for row in rows {
        let id = row.ok()?;
        active.insert(id.to_lowercase());
    }
    Some(active)
}

fn compact_chroma_dir(data_dir: &Path) -> Result<(usize, String), String> {
    let sqlite_path = data_dir.join("chroma.sqlite3");
    if !sqlite_path.is_file() {
        return Ok((0, "No chroma.sqlite3 file found to compact.".to_string()));
    }

    let active_segments = read_chroma_active_segments(&sqlite_path);
    vacuum_sqlite_file(&sqlite_path)?;

    let mut pruned_segments = 0usize;
    if let Some(active) = active_segments {
        if let Ok(entries) = fs::read_dir(data_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if uuid::Uuid::parse_str(name).is_ok() && !active.contains(&name.to_lowercase()) {
                    if fs::remove_dir_all(&path).is_ok() {
                        pruned_segments += 1;
                    }
                }
            }
        }
    }

    let summary = if pruned_segments > 0 {
        format!(
            "Vacuumed chroma.sqlite3 and removed {} orphaned HNSW segment folder(s).",
            pruned_segments
        )
    } else {
        "Vacuumed chroma.sqlite3.".to_string()
    };

    Ok((pruned_segments, summary))
}

fn compact_sqlite_dir(data_dir: &Path) -> Result<(usize, String), String> {
    let mut vacuumed = 0usize;
    let entries = fs::read_dir(data_dir)
        .map_err(|e| format!("Failed to read data directory '{}': {}", data_dir.display(), e))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase());
        if matches!(ext.as_deref(), Some("db" | "sqlite" | "sqlite3")) {
            vacuum_sqlite_file(&path)?;
            vacuumed += 1;
        }
    }

    let summary = if vacuumed > 0 {
        format!("Vacuumed {} SQLite database file(s).", vacuumed)
    } else {
        "No SQLite database files found to compact.".to_string()
    };

    Ok((0, summary))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compacts_chroma_sqlite_and_prunes_only_orphan_uuid_segments() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let sqlite_path = tmp.path().join("chroma.sqlite3");

        let active_uuid = uuid::Uuid::new_v4().to_string();
        let orphan_uuid = uuid::Uuid::new_v4().to_string();

        {
            let conn = Connection::open(&sqlite_path).expect("open sqlite");
            conn.execute_batch(
                "CREATE TABLE segments (id TEXT PRIMARY KEY);
                 CREATE TABLE payload (id INTEGER PRIMARY KEY, blob BLOB);",
            )
            .expect("create tables");
            conn.execute("INSERT INTO segments (id) VALUES (?1)", [&active_uuid])
                .expect("insert active segment");

            let big_blob = vec![42u8; 64 * 1024];
            for i in 0..30 {
                conn.execute(
                    "INSERT INTO payload (id, blob) VALUES (?1, ?2)",
                    rusqlite::params![i, &big_blob],
                )
                .expect("insert blob");
            }
            conn.execute("DELETE FROM payload", []).expect("delete rows");
        }

        let active_dir = tmp.path().join(&active_uuid);
        let orphan_dir = tmp.path().join(&orphan_uuid);
        let non_uuid_dir = tmp.path().join("custom_notes");
        fs::create_dir_all(&active_dir).unwrap();
        fs::create_dir_all(&orphan_dir).unwrap();
        fs::create_dir_all(&non_uuid_dir).unwrap();
        fs::write(active_dir.join("index.bin"), vec![1u8; 1024]).unwrap();
        fs::write(orphan_dir.join("index.bin"), vec![2u8; 256 * 1024]).unwrap();
        fs::write(non_uuid_dir.join("keep.txt"), b"keep").unwrap();

        let outcome = compact_data_dir("chroma", tmp.path()).expect("compact chroma");
        assert!(outcome.freed_bytes > 0, "expected freed bytes > 0");
        assert_eq!(outcome.pruned_segments, 1);
        assert!(active_dir.exists(), "active segment must be preserved");
        assert!(!orphan_dir.exists(), "orphan segment must be removed");
        assert!(non_uuid_dir.exists(), "non-UUID folder must be preserved");
    }

    #[test]
    fn compacts_sqlite_vec_database() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let db_path = tmp.path().join("vectors.db");

        {
            let conn = Connection::open(&db_path).expect("open sqlite");
            conn.execute_batch("CREATE TABLE docs (id INTEGER PRIMARY KEY, body BLOB);")
                .expect("create table");
            let blob = vec![7u8; 64 * 1024];
            for i in 0..20 {
                conn.execute(
                    "INSERT INTO docs (id, body) VALUES (?1, ?2)",
                    rusqlite::params![i, &blob],
                )
                .expect("insert");
            }
            conn.execute("DELETE FROM docs", []).expect("delete");
        }

        let outcome = compact_data_dir("sqlite_vec", tmp.path()).expect("compact sqlite_vec");
        assert!(outcome.freed_bytes > 0);
        assert_eq!(outcome.pruned_segments, 0);
    }
}

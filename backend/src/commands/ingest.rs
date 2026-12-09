use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;
use uuid::Uuid;

use crate::adapters::embeddings;
use crate::adapters::{assert_writable, resolve_adapter, ConnectionTarget, VectorRecord};
use crate::commands::transfer::TransferProgressEvent;
use crate::db::Database;
use crate::platform::secrets;
use crate::supervisor::process_manager::ProcessManager;
use crate::supervisor::EventSink;
use crate::AppState;

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    "__pycache__",
    "venv",
    ".venv",
    "vendor",
    "Pods",
    "bin",
    "obj",
    ".next",
    ".nuxt",
    "out",
    "coverage",
    ".cache",
    ".turbo",
    ".cargo",
    "third_party",
    "tmp",
];

const DEFAULT_MAX_FILE_BYTES: usize = 2 * 1024 * 1024; // 2 MB
const PREVIEW_CHUNK_LIMIT: usize = 50;
const PREVIEW_MAX_SCAN_FILES: usize = 50_000;
const PREVIEW_SAMPLE_BYTE_BUDGET: u64 = 2 * 1024 * 1024; // Read at most ~2 MB during preview
const SCAN_PROGRESS_INTERVAL_MS: u64 = 150;

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChunkStrategy {
    Recursive,
    MarkdownHeaders,
}

impl Default for ChunkStrategy {
    fn default() -> Self {
        Self::MarkdownHeaders
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct ChunkOptions {
    #[serde(default)]
    pub strategy: ChunkStrategy,
    #[serde(default = "default_chunk_size")]
    pub chunk_size: usize,
    #[serde(default = "default_chunk_overlap")]
    pub chunk_overlap: usize,
    #[serde(default = "default_max_file_bytes")]
    pub max_file_bytes: usize,
    #[serde(default)]
    pub exclude_dirs: Vec<String>,
}

fn default_chunk_size() -> usize {
    800
}

fn default_chunk_overlap() -> usize {
    120
}

fn default_max_file_bytes() -> usize {
    DEFAULT_MAX_FILE_BYTES
}

#[derive(Debug, Clone, Serialize)]
pub struct DocumentChunk {
    pub source_file: String,
    pub file_name: String,
    pub chunk_index: usize,
    pub heading: Option<String>,
    pub text: String,
    pub char_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct DocumentChunkPreview {
    pub total_files: usize,
    pub total_chunks: usize,
    pub avg_chunk_length: usize,
    pub chunks: Vec<DocumentChunk>,
    pub total_bytes: u64,
    pub skipped_oversized: usize,
    pub skipped_unreadable: usize,
    pub scan_truncated: bool,
    pub is_estimated: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct IngestScanProgressEvent {
    pub phase: String,
    pub dirs_scanned: usize,
    pub files_found: usize,
    pub total_bytes: u64,
    pub skipped_oversized: usize,
    pub skipped_unreadable: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct IngestResult {
    pub files_processed: usize,
    pub chunks_ingested: usize,
    pub failed: usize,
    pub errors: Vec<String>,
    pub cancelled: bool,
    pub skipped_files: usize,
}

#[derive(Debug, Clone)]
pub struct ScannedDocuments {
    pub files: Vec<(PathBuf, u64)>,
    pub total_bytes: u64,
    pub dirs_scanned: usize,
    pub skipped_oversized: usize,
    pub skipped_unreadable: usize,
    pub truncated: bool,
}

fn emit_ingest_progress(sink: Option<&dyn EventSink>, evt: TransferProgressEvent) {
    if let Some(s) = sink {
        if let Ok(val) = serde_json::to_value(evt) {
            s.emit_json("transfer-progress", val);
        }
    }
}

fn emit_scan_progress(sink: Option<&dyn EventSink>, evt: IngestScanProgressEvent) {
    if let Some(s) = sink {
        if let Ok(val) = serde_json::to_value(evt) {
            s.emit_json("ingest-scan-progress", val);
        }
    }
}

fn is_supported_doc(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("md") | Some("txt")
    )
}

fn should_skip_dir(path: &Path, extra_excludes: &[String]) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    if name.starts_with('.') || IGNORED_DIRS.contains(&name) {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    extra_excludes
        .iter()
        .any(|pat| !pat.trim().is_empty() && pat.trim().to_ascii_lowercase() == lower)
}

pub fn scan_document_files(
    paths: &[String],
    max_file_bytes: usize,
    extra_excludes: &[String],
    max_files: Option<usize>,
    cancel_check: &dyn Fn() -> bool,
    sink: Option<&dyn EventSink>,
) -> Result<ScannedDocuments, String> {
    let mut files_map: BTreeMap<PathBuf, u64> = BTreeMap::new();
    let mut stack: Vec<PathBuf> = Vec::new();
    let mut dirs_scanned = 0usize;
    let mut total_bytes = 0u64;
    let mut skipped_oversized = 0usize;
    let mut skipped_unreadable = 0usize;
    let mut truncated = false;
    let mut last_emit = Instant::now();
    let mut ops = 0usize;

    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let p = PathBuf::from(trimmed);
        let meta = fs::metadata(&p)
            .map_err(|_| format!("Path does not exist or is unreadable: {}", trimmed))?;
        if meta.is_dir() {
            stack.push(p);
        } else if meta.is_file() {
            if is_supported_doc(&p) {
                let len = meta.len();
                if max_file_bytes > 0 && len > max_file_bytes as u64 {
                    skipped_oversized += 1;
                } else if files_map.insert(p, len).is_none() {
                    total_bytes += len;
                }
            }
        }
    }

    while let Some(dir) = stack.pop() {
        if cancel_check() {
            return Err("Scan cancelled".to_string());
        }
        dirs_scanned += 1;

        let entries = match fs::read_dir(&dir) {
            Ok(rd) => rd,
            Err(_) => {
                skipped_unreadable += 1;
                continue;
            }
        };

        for entry_res in entries {
            ops += 1;
            if ops % 64 == 0 {
                if cancel_check() {
                    return Err("Scan cancelled".to_string());
                }
                if last_emit.elapsed() >= Duration::from_millis(SCAN_PROGRESS_INTERVAL_MS) {
                    emit_scan_progress(
                        sink,
                        IngestScanProgressEvent {
                            phase: "scanning".to_string(),
                            dirs_scanned,
                            files_found: files_map.len(),
                            total_bytes,
                            skipped_oversized,
                            skipped_unreadable,
                        },
                    );
                    last_emit = Instant::now();
                }
            }

            let Ok(entry) = entry_res else {
                skipped_unreadable += 1;
                continue;
            };
            let Ok(ft) = entry.file_type() else {
                skipped_unreadable += 1;
                continue;
            };
            // Never follow symlinks or Windows directory junctions to avoid cycles.
            if ft.is_symlink() {
                continue;
            }

            let path = entry.path();
            if ft.is_dir() {
                if !should_skip_dir(&path, extra_excludes) {
                    stack.push(path);
                }
            } else if ft.is_file() && is_supported_doc(&path) {
                let len = match entry.metadata() {
                    Ok(m) => m.len(),
                    Err(_) => {
                        skipped_unreadable += 1;
                        continue;
                    }
                };
                if max_file_bytes > 0 && len > max_file_bytes as u64 {
                    skipped_oversized += 1;
                    continue;
                }
                if let Some(cap) = max_files {
                    if files_map.len() >= cap {
                        truncated = true;
                        break;
                    }
                }
                if files_map.insert(path, len).is_none() {
                    total_bytes += len;
                }
            }
        }

        if truncated {
            break;
        }
    }

    emit_scan_progress(
        sink,
        IngestScanProgressEvent {
            phase: "chunking".to_string(),
            dirs_scanned,
            files_found: files_map.len(),
            total_bytes,
            skipped_oversized,
            skipped_unreadable,
        },
    );

    Ok(ScannedDocuments {
        files: files_map.into_iter().collect(),
        total_bytes,
        dirs_scanned,
        skipped_oversized,
        skipped_unreadable,
        truncated,
    })
}

pub fn collect_document_files(paths: &[String]) -> Result<Vec<PathBuf>, String> {
    let scanned = scan_document_files(
        paths,
        DEFAULT_MAX_FILE_BYTES,
        &[],
        None,
        &|| false,
        None,
    )?;
    Ok(scanned.files.into_iter().map(|(p, _)| p).collect())
}

fn take_tail_chars(s: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    let total = s.chars().count();
    if total <= max_chars {
        return s.to_string();
    }
    s.chars().skip(total - max_chars).collect()
}

fn split_units_by_separator(text: &str, sep: &str) -> Vec<String> {
    if sep.is_empty() {
        return text.chars().map(|c| c.to_string()).collect();
    }
    let parts: Vec<&str> = text.split(sep).collect();
    let mut out = Vec::with_capacity(parts.len());
    for (idx, part) in parts.iter().enumerate() {
        if idx + 1 < parts.len() {
            out.push(format!("{}{}", part, sep));
        } else if !part.is_empty() {
            out.push((*part).to_string());
        }
    }
    out
}

fn split_with_separators(text: &str, max_size: usize, seps: &[&str]) -> Vec<String> {
    if text.chars().count() <= max_size {
        return vec![text.to_string()];
    }
    let Some((&sep, rest)) = seps.split_first() else {
        // Hard char-boundary fallback
        let chars: Vec<char> = text.chars().collect();
        return chars
            .chunks(max_size)
            .map(|c| c.iter().collect::<String>())
            .collect();
    };

    let units = split_units_by_separator(text, sep);
    if units.len() <= 1 {
        return split_with_separators(text, max_size, rest);
    }

    let mut pieces = Vec::new();
    let mut current = String::new();
    let mut current_len = 0usize;

    for unit in units {
        let u_len = unit.chars().count();
        if u_len > max_size {
            if !current.trim().is_empty() {
                pieces.push(current.trim().to_string());
                current.clear();
                current_len = 0;
            }
            pieces.extend(split_with_separators(&unit, max_size, rest));
            continue;
        }
        if current_len + u_len > max_size && !current.trim().is_empty() {
            pieces.push(current.trim().to_string());
            current.clear();
            current_len = 0;
        }
        current.push_str(&unit);
        current_len += u_len;
    }

    if !current.trim().is_empty() {
        pieces.push(current.trim().to_string());
    }
    pieces
}

pub fn recursive_split(text: &str, chunk_size: usize, chunk_overlap: usize) -> Vec<String> {
    let size = chunk_size.clamp(64, 16_000);
    let overlap = chunk_overlap.min(size.saturating_sub(1) / 2);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let base_pieces = split_with_separators(trimmed, size, &["\n\n", "\n", ". ", " "]);
    if overlap == 0 || base_pieces.len() <= 1 {
        return base_pieces
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
    }

    let mut out = Vec::with_capacity(base_pieces.len());
    for (idx, piece) in base_pieces.into_iter().enumerate() {
        let clean = piece.trim();
        if clean.is_empty() {
            continue;
        }
        if idx == 0 {
            out.push(clean.to_string());
        } else {
            let prev = out.last().map(|s| s.as_str()).unwrap_or("");
            let tail = take_tail_chars(prev, overlap);
            let tail_trimmed = tail.trim_start();
            let combined = if tail_trimmed.is_empty() {
                clean.to_string()
            } else {
                format!("{}\n{}", tail_trimmed, clean)
            };
            // Ensure combined stays bounded within size + overlap
            if combined.chars().count() > size + overlap {
                out.push(clean.to_string());
            } else {
                out.push(combined);
            }
        }
    }
    out
}

fn parse_markdown_heading(line: &str) -> Option<(usize, String)> {
    let trimmed = line.trim_start();
    if !trimmed.starts_with('#') {
        return None;
    }
    let level = trimmed.bytes().take_while(|&b| b == b'#').count();
    if level == 0 || level > 3 {
        return None;
    }
    let after = &trimmed[level..];
    if !after.starts_with(' ') && !after.starts_with('\t') {
        return None;
    }
    let title = after.trim().trim_end_matches('#').trim().to_string();
    if title.is_empty() {
        None
    } else {
        Some((level, title))
    }
}

pub fn markdown_headers_split(
    text: &str,
    chunk_size: usize,
    chunk_overlap: usize,
) -> Vec<(Option<String>, String)> {
    let mut sections: Vec<(Option<String>, String)> = Vec::new();
    let mut stack: [Option<String>; 3] = [None, None, None];
    let mut buf = String::new();
    let mut in_fence = false;

    let current_breadcrumb = |st: &[Option<String>; 3]| -> Option<String> {
        let parts: Vec<&str> = st.iter().filter_map(|x| x.as_deref()).collect();
        if parts.is_empty() {
            None
        } else {
            Some(parts.join(" > "))
        }
    };

    for line in text.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
        }

        if !in_fence {
            if let Some((level, title)) = parse_markdown_heading(line) {
                if !buf.trim().is_empty() {
                    sections.push((current_breadcrumb(&stack), buf.trim().to_string()));
                    buf.clear();
                }
                let idx = level - 1;
                stack[idx] = Some(title);
                for slot in stack.iter_mut().skip(idx + 1) {
                    *slot = None;
                }
                buf.push_str(line);
                buf.push('\n');
                continue;
            }
        }

        buf.push_str(line);
        buf.push('\n');
    }

    if !buf.trim().is_empty() {
        sections.push((current_breadcrumb(&stack), buf.trim().to_string()));
    }

    let mut out = Vec::new();
    for (heading, body) in sections {
        for piece in recursive_split(&body, chunk_size, chunk_overlap) {
            out.push((heading.clone(), piece));
        }
    }
    out
}

fn chunk_single_file(
    file_path: &Path,
    options: &ChunkOptions,
) -> Result<Vec<DocumentChunk>, String> {
    let raw = fs::read_to_string(file_path)
        .map_err(|e| format!("Failed to read '{}': {}", file_path.display(), e))?;
    let size = options.chunk_size.clamp(64, 16_000);
    let overlap = options.chunk_overlap.min(size.saturating_sub(1) / 2);

    let source_file = file_path.to_string_lossy().into_owned();
    let file_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document")
        .to_string();

    let is_md = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("md"))
        .unwrap_or(false);

    let pieces: Vec<(Option<String>, String)> =
        if options.strategy == ChunkStrategy::MarkdownHeaders && is_md {
            markdown_headers_split(&raw, size, overlap)
        } else {
            recursive_split(&raw, size, overlap)
                .into_iter()
                .map(|t| (None, t))
                .collect()
        };

    let mut chunks = Vec::with_capacity(pieces.len());
    for (idx, (heading, text)) in pieces.into_iter().enumerate() {
        let char_count = text.chars().count();
        chunks.push(DocumentChunk {
            source_file: source_file.clone(),
            file_name: file_name.clone(),
            chunk_index: idx,
            heading,
            text,
            char_count,
        });
    }
    Ok(chunks)
}

pub fn preview_document_chunks_impl(
    paths: &[String],
    options: &ChunkOptions,
) -> Result<DocumentChunkPreview, String> {
    preview_document_chunks_with_cancel(paths, options, &|| false, None)
}

pub fn preview_document_chunks_with_cancel(
    paths: &[String],
    options: &ChunkOptions,
    cancel_check: &dyn Fn() -> bool,
    sink: Option<&dyn EventSink>,
) -> Result<DocumentChunkPreview, String> {
    let scanned = scan_document_files(
        paths,
        options.max_file_bytes,
        &options.exclude_dirs,
        Some(PREVIEW_MAX_SCAN_FILES),
        cancel_check,
        sink,
    )?;

    let total_files = scanned.files.len();
    let mut skipped_unreadable = scanned.skipped_unreadable;
    let mut preview_chunks: Vec<DocumentChunk> = Vec::with_capacity(PREVIEW_CHUNK_LIMIT);
    let mut sampled_chunks = 0usize;
    let mut sampled_chars = 0usize;
    let mut sampled_bytes = 0u64;
    let mut files_read = 0usize;

    for (file_path, file_len) in &scanned.files {
        if cancel_check() {
            return Err("Scan cancelled".to_string());
        }
        // Once we have all 50 preview chunks and enough sampled data, stop reading disk!
        if preview_chunks.len() >= PREVIEW_CHUNK_LIMIT
            && (files_read >= 8 || sampled_bytes >= PREVIEW_SAMPLE_BYTE_BUDGET)
        {
            break;
        }
        if sampled_bytes >= PREVIEW_SAMPLE_BYTE_BUDGET && !preview_chunks.is_empty() {
            break;
        }

        match chunk_single_file(file_path, options) {
            Ok(file_chunks) => {
                files_read += 1;
                sampled_bytes += *file_len;
                for c in file_chunks {
                    sampled_chunks += 1;
                    sampled_chars += c.char_count;
                    if preview_chunks.len() < PREVIEW_CHUNK_LIMIT {
                        preview_chunks.push(c);
                    }
                }
            }
            Err(_) => {
                skipped_unreadable += 1;
            }
        }
    }

    let is_estimated = files_read < total_files || scanned.truncated;
    let total_chunks = if !is_estimated {
        sampled_chunks
    } else if sampled_bytes > 0 && sampled_chunks > 0 {
        let ratio = (scanned.total_bytes as f64) / (sampled_bytes as f64);
        ((sampled_chunks as f64) * ratio).round().max(sampled_chunks as f64) as usize
    } else {
        sampled_chunks
    };

    let avg_chunk_length = if sampled_chunks == 0 {
        0
    } else {
        sampled_chars / sampled_chunks
    };

    Ok(DocumentChunkPreview {
        total_files,
        total_chunks,
        avg_chunk_length,
        chunks: preview_chunks,
        total_bytes: scanned.total_bytes,
        skipped_oversized: scanned.skipped_oversized,
        skipped_unreadable,
        scan_truncated: scanned.truncated,
        is_estimated,
    })
}

pub async fn ingest_documents_impl(
    db: &Database,
    pm: &ProcessManager,
    sink: Option<&dyn EventSink>,
    target: &ConnectionTarget,
    collection: &str,
    paths: &[String],
    options: &ChunkOptions,
    embedding_profile_id: &str,
) -> Result<IngestResult, String> {
    ingest_documents_with_cancel(
        db,
        pm,
        sink,
        target,
        collection,
        paths,
        options,
        embedding_profile_id,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn ingest_documents_with_cancel(
    db: &Database,
    pm: &ProcessManager,
    sink: Option<&dyn EventSink>,
    target: &ConnectionTarget,
    collection: &str,
    paths: &[String],
    options: &ChunkOptions,
    embedding_profile_id: &str,
    cancel_flag: Option<Arc<AtomicBool>>,
) -> Result<IngestResult, String> {
    assert_writable(db, target)?;

    let pid = embedding_profile_id.trim();
    if pid.is_empty() {
        return Err("An embedding profile is required to ingest documents".to_string());
    }
    let profile = db
        .get_embedding_profile(pid)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Embedding profile '{}' not found", pid))?;
    let api_key = match &profile.secret_ref {
        Some(ref_key) => secrets::get_secret(ref_key)?,
        None => None,
    };

    let adapter = resolve_adapter(db, pm, target)
        .await
        .map_err(|e| e.to_string())?;

    let is_cancelled = || {
        cancel_flag
            .as_ref()
            .map(|f| f.load(Ordering::SeqCst))
            .unwrap_or(false)
    };

    emit_ingest_progress(
        sink,
        TransferProgressEvent {
            kind: "ingest".to_string(),
            processed: 0,
            total: 0,
            message: "Scanning directories for .md / .txt files...".to_string(),
        },
    );

    let paths_owned = paths.to_vec();
    let max_bytes = options.max_file_bytes;
    let excludes = options.exclude_dirs.clone();
    let cancel_for_scan = cancel_flag.clone();
    let scanned = tokio::task::spawn_blocking(move || {
        scan_document_files(
            &paths_owned,
            max_bytes,
            &excludes,
            None,
            &|| {
                cancel_for_scan
                    .as_ref()
                    .map(|f| f.load(Ordering::SeqCst))
                    .unwrap_or(false)
            },
            None,
        )
    })
    .await
    .map_err(|e| format!("Directory scan worker failed: {}", e))?;

    let scanned = match scanned {
        Ok(s) => s,
        Err(err) if err == "Scan cancelled" => {
            return Ok(IngestResult {
                files_processed: 0,
                chunks_ingested: 0,
                failed: 0,
                errors: Vec::new(),
                cancelled: true,
                skipped_files: 0,
            });
        }
        Err(err) => return Err(err),
    };

    let total_files = scanned.files.len();
    let mut skipped_files = scanned.skipped_oversized + scanned.skipped_unreadable;
    if total_files == 0 {
        return Ok(IngestResult {
            files_processed: 0,
            chunks_ingested: 0,
            failed: 0,
            errors: Vec::new(),
            cancelled: false,
            skipped_files,
        });
    }

    let mut files_processed = 0usize;
    let mut chunks_ingested = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();
    let mut cancelled = false;
    let mut pending_batch: Vec<DocumentChunk> = Vec::with_capacity(32);

    async fn flush_batch(
        batch: &mut Vec<DocumentChunk>,
        profile: &crate::db::models::EmbeddingProfile,
        api_key: Option<&str>,
        adapter: &dyn crate::adapters::VectorDbAdapter,
        collection: &str,
        chunks_ingested: &mut usize,
        failed: &mut usize,
        errors: &mut Vec<String>,
    ) {
        if batch.is_empty() {
            return;
        }
        let texts: Vec<String> = batch.iter().map(|c| c.text.clone()).collect();
        match embeddings::embed_texts(profile, api_key, &texts).await {
            Ok((vecs, _)) => {
                let mut records = Vec::with_capacity(batch.len());
                for (idx, chunk) in batch.iter().enumerate() {
                    let Some(vec) = vecs.get(idx).filter(|v| !v.is_empty()) else {
                        *failed += 1;
                        if errors.len() < 50 {
                            errors.push(format!(
                                "{} chunk {}: empty embedding returned",
                                chunk.file_name, chunk.chunk_index
                            ));
                        }
                        continue;
                    };
                    records.push(VectorRecord {
                        id: Uuid::new_v4().to_string(),
                        payload: json!({
                            "source_file": chunk.source_file,
                            "file_name": chunk.file_name,
                            "chunk_index": chunk.chunk_index,
                            "heading": chunk.heading,
                        }),
                        document: Some(chunk.text.clone()),
                        vector: Some(vec.clone()),
                        score: None,
                    });
                }

                if !records.is_empty() {
                    match adapter.upsert_records(collection, records.clone()).await {
                        Ok(n) => *chunks_ingested += n,
                        Err(err) => {
                            *failed += records.len();
                            if errors.len() < 50 {
                                errors.push(err.to_string());
                            }
                        }
                    }
                }
            }
            Err(err) => {
                *failed += batch.len();
                if errors.len() < 50 {
                    errors.push(format!("Embedding batch failed: {}", err));
                }
            }
        }
        batch.clear();
    }

    for (file_idx, (file_path, _)) in scanned.files.into_iter().enumerate() {
        if is_cancelled() {
            cancelled = true;
            break;
        }

        let opts_clone = options.clone();
        let path_clone = file_path.clone();
        let file_chunks = tokio::task::spawn_blocking(move || chunk_single_file(&path_clone, &opts_clone))
            .await
            .map_err(|e| format!("Chunk worker failed: {}", e))?;

        match file_chunks {
            Ok(chunks) => {
                files_processed += 1;
                for chunk in chunks {
                    pending_batch.push(chunk);
                    if pending_batch.len() >= 32 {
                        if is_cancelled() {
                            cancelled = true;
                            break;
                        }
                        flush_batch(
                            &mut pending_batch,
                            &profile,
                            api_key.as_deref(),
                            adapter.as_ref(),
                            collection,
                            &mut chunks_ingested,
                            &mut failed,
                            &mut errors,
                        )
                        .await;
                        emit_ingest_progress(
                            sink,
                            TransferProgressEvent {
                                kind: "ingest".to_string(),
                                processed: file_idx + 1,
                                total: total_files,
                                message: format!(
                                    "File {}/{} · {} chunks ingested",
                                    file_idx + 1,
                                    total_files,
                                    chunks_ingested
                                ),
                            },
                        );
                    }
                }
                if cancelled {
                    break;
                }
            }
            Err(_) => {
                skipped_files += 1;
            }
        }
    }

    if !cancelled && !pending_batch.is_empty() {
        flush_batch(
            &mut pending_batch,
            &profile,
            api_key.as_deref(),
            adapter.as_ref(),
            collection,
            &mut chunks_ingested,
            &mut failed,
            &mut errors,
        )
        .await;
    }

    emit_ingest_progress(
        sink,
        TransferProgressEvent {
            kind: "ingest".to_string(),
            processed: files_processed,
            total: total_files,
            message: if cancelled {
                format!(
                    "Cancelled after {} files ({} chunks ingested)",
                    files_processed, chunks_ingested
                )
            } else {
                format!(
                    "Ingested {} chunks from {}/{} files",
                    chunks_ingested, files_processed, total_files
                )
            },
        },
    );

    Ok(IngestResult {
        files_processed,
        chunks_ingested,
        failed,
        errors,
        cancelled,
        skipped_files,
    })
}

#[tauri::command]
pub async fn preview_document_chunks(
    state: State<'_, AppState>,
    paths: Vec<String>,
    options: ChunkOptions,
) -> Result<DocumentChunkPreview, String> {
    let my_gen = state.preview_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let gen_ref = Arc::clone(&state.preview_generation);
    let sink = Arc::clone(&state.event_sink);
    let debug_logs = Arc::clone(&state.debug_logs);

    debug_logs.record(
        "debug",
        "ingest",
        format!("Starting async preview scan for {} path(s)", paths.len()),
        None,
    );

    let res = tokio::task::spawn_blocking(move || {
        preview_document_chunks_with_cancel(
            &paths,
            &options,
            &|| gen_ref.load(Ordering::SeqCst) != my_gen,
            Some(sink.as_ref()),
        )
    })
    .await
    .map_err(|e| format!("Preview worker panicked: {}", e))?;

    if let Ok(ref preview) = res {
        debug_logs.record(
            "debug",
            "ingest",
            format!(
                "Preview scan done: {} files, {} chunks (estimated={}), {} bytes",
                preview.total_files,
                preview.total_chunks,
                preview.is_estimated,
                preview.total_bytes
            ),
            None,
        );
    }
    res
}

#[tauri::command]
pub fn cancel_document_preview(state: State<'_, AppState>) {
    state.preview_generation.fetch_add(1, Ordering::SeqCst);
    state
        .debug_logs
        .record("debug", "ingest", "Document preview scan cancelled by user", None);
}

#[tauri::command]
pub fn cancel_document_ingest(state: State<'_, AppState>) {
    state.ingest_cancel.store(true, Ordering::SeqCst);
    state
        .debug_logs
        .record("info", "ingest", "Document ingestion cancellation requested", None);
}

#[tauri::command]
pub async fn ingest_documents(
    state: State<'_, AppState>,
    target: ConnectionTarget,
    collection: String,
    paths: Vec<String>,
    options: ChunkOptions,
    embedding_profile_id: String,
) -> Result<IngestResult, String> {
    state.ingest_cancel.store(false, Ordering::SeqCst);
    let cancel_flag = Arc::clone(&state.ingest_cancel);
    ingest_documents_with_cancel(
        &state.db,
        &state.process_manager,
        Some(state.event_sink.as_ref()),
        &target,
        &collection,
        &paths,
        &options,
        &embedding_profile_id,
        Some(cancel_flag),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn default_test_options(strategy: ChunkStrategy, chunk_size: usize, chunk_overlap: usize) -> ChunkOptions {
        ChunkOptions {
            strategy,
            chunk_size,
            chunk_overlap,
            max_file_bytes: DEFAULT_MAX_FILE_BYTES,
            exclude_dirs: Vec::new(),
        }
    }

    #[test]
    fn recursive_split_respects_size_overlap_and_utf8() {
        let para1 = "Rust ownership ensures memory safety without garbage collection. ".repeat(3);
        let para2 = "Vector databases store embeddings for semantic retrieval — café naïve 🚀. ".repeat(3);
        let combined = format!("{}\n\n{}", para1.trim(), para2.trim());

        let chunks = recursive_split(&combined, 140, 30);
        assert!(chunks.len() >= 3);
        for chunk in &chunks {
            assert!(
                chunk.chars().count() <= 170,
                "chunk unexpectedly large: {}",
                chunk.chars().count()
            );
        }
        let first_tail = take_tail_chars(&chunks[0], 20);
        assert!(chunks[1].contains(first_tail.trim()));
    }

    #[test]
    fn markdown_headers_split_preserves_breadcrumbs_and_ignores_code_fences() {
        let md = "\
# EmbedBay Guide

Intro paragraph.

## Installation
Download the installer.

```bash
# This is a bash comment, not a heading
echo hello
```

### Windows
Run the setup executable.
";

        let chunks = markdown_headers_split(md, 800, 100);
        assert_eq!(chunks.len(), 3);
        assert_eq!(chunks[0].0.as_deref(), Some("EmbedBay Guide"));
        assert_eq!(
            chunks[1].0.as_deref(),
            Some("EmbedBay Guide > Installation")
        );
        assert!(chunks[1].1.contains("# This is a bash comment"));
        assert_eq!(
            chunks[2].0.as_deref(),
            Some("EmbedBay Guide > Installation > Windows")
        );
    }

    #[test]
    fn collect_document_files_skips_ignored_dirs_and_non_doc_files() {
        let dir = tempfile::tempdir().expect("temp dir");
        fs::write(dir.path().join("readme.md"), "# Root").expect("write md");
        fs::write(dir.path().join("notes.txt"), "Plain notes").expect("write txt");
        fs::write(dir.path().join("image.png"), "binary").expect("write png");

        let sub = dir.path().join("docs");
        fs::create_dir_all(&sub).expect("mkdir docs");
        fs::write(sub.join("guide.md"), "# Guide").expect("write guide");

        for ignored in [".git", "node_modules", "venv", "vendor", ".next", "target"] {
            let d = dir.path().join(ignored);
            fs::create_dir_all(&d).expect("mkdir ignored");
            fs::write(d.join("ignored.md"), "ignored").expect("write ignored");
        }

        let files =
            collect_document_files(&[dir.path().to_string_lossy().into_owned()]).expect("collect");
        let names: Vec<String> = files
            .iter()
            .filter_map(|p| p.file_name().and_then(|n| n.to_str()).map(ToString::to_string))
            .collect();
        assert_eq!(names.len(), 3);
        assert!(names.contains(&"readme.md".to_string()));
        assert!(names.contains(&"notes.txt".to_string()));
        assert!(names.contains(&"guide.md".to_string()));
    }

    #[test]
    fn preview_skips_oversized_and_invalid_utf8_and_supports_cancel() {
        let dir = tempfile::tempdir().expect("temp dir");
        fs::write(dir.path().join("good.md"), "# Hello\nWorld content.").expect("write good");
        fs::write(dir.path().join("huge.txt"), "a".repeat(4096)).expect("write huge");
        fs::write(dir.path().join("bad_utf8.txt"), &[0xff, 0xfe, 0xfd]).expect("write bad");

        let custom_dir = dir.path().join("custom_skip");
        fs::create_dir_all(&custom_dir).expect("mkdir custom_skip");
        fs::write(custom_dir.join("skip.md"), "should be excluded").expect("write skip");

        let opts = ChunkOptions {
            strategy: ChunkStrategy::MarkdownHeaders,
            chunk_size: 400,
            chunk_overlap: 50,
            max_file_bytes: 1024,
            exclude_dirs: vec!["custom_skip".to_string()],
        };

        let preview = preview_document_chunks_impl(
            &[dir.path().to_string_lossy().into_owned()],
            &opts,
        )
        .expect("preview");

        assert_eq!(preview.total_files, 2); // good.md + bad_utf8.txt discovered
        assert_eq!(preview.skipped_oversized, 1); // huge.txt
        assert_eq!(preview.skipped_unreadable, 1); // bad_utf8.txt
        assert_eq!(preview.chunks.len(), 1);
        assert_eq!(preview.chunks[0].file_name, "good.md");

        // Cancellation returns Err("Scan cancelled") immediately
        let cancelled = preview_document_chunks_with_cancel(
            &[dir.path().to_string_lossy().into_owned()],
            &opts,
            &|| true,
            None,
        );
        assert!(cancelled.is_err());
    }

    #[tokio::test]
    async fn ingest_documents_embeds_and_upserts_and_respects_read_only() {
        use std::sync::Arc;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        use crate::adapters::lancedb::LanceDbAdapter;
        use crate::adapters::{CreateCollectionRequest, VectorDbAdapter};
        use crate::commands::connections::{
            create_embedding_profile_impl, create_remote_connection_impl,
        };
        use crate::db::models::{
            CreateEmbeddingProfilePayload, CreateInstancePayload, CreateRemoteConnectionPayload,
        };
        use crate::supervisor::logs::InstanceLogStore;

        let dir = tempfile::tempdir().expect("temp dir");
        let docs_dir = dir.path().join("docs");
        fs::create_dir_all(&docs_dir).expect("mkdir docs");
        fs::write(
            docs_dir.join("spec.md"),
            "# Architecture\nEmbedBay uses Rust.\n\n## Security\nKeyring stores secrets.",
        )
        .expect("write spec");

        let preview = preview_document_chunks_impl(
            &[docs_dir.to_string_lossy().into_owned()],
            &default_test_options(ChunkStrategy::MarkdownHeaders, 400, 50),
        )
        .expect("preview");
        assert_eq!(preview.total_files, 1);
        assert_eq!(preview.total_chunks, 2);
        assert_eq!(
            preview.chunks[1].heading.as_deref(),
            Some("Architecture > Security")
        );

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let mut buf = [0u8; 4096];
                let _ = sock.read(&mut buf).await;
                let body = serde_json::to_string(&json!({
                    "embeddings": [[0.1, 0.2, 0.3], [0.4, 0.5, 0.6]]
                }))
                .expect("json");
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = sock.write_all(resp.as_bytes()).await;
                let _ = sock.shutdown().await;
            }
        });

        let db = Arc::new(Database::init(dir.path().to_path_buf()).expect("db init"));
        let logs = Arc::new(InstanceLogStore::default());
        let pm = ProcessManager::new(Arc::clone(&db), logs);

        let lance_dir = dir.path().join("lance");
        let inst = db
            .create_instance(CreateInstancePayload {
                name: "Local Lance".to_string(),
                description: None,
                color: None,
                group_id: None,
                engine_type: "lancedb".to_string(),
                engine_version: "embedded-1.0".to_string(),
                host: None,
                port: 0,
                grpc_port: None,
                data_dir: Some(lance_dir.to_string_lossy().into_owned()),
                config_json: None,
                auto_start: None,
                idle_timeout_minutes: None,
                tag_ids: None,
            })
            .expect("create inst");
        let lance = LanceDbAdapter::new(lance_dir).expect("lance");
        lance
            .create_collection(CreateCollectionRequest {
                name: "kb".to_string(),
                dimensions: 3,
                distance_metric: "cosine".to_string(),
                index_type: None,
            })
            .await
            .expect("create kb");

        let profile = create_embedding_profile_impl(
            &db,
            CreateEmbeddingProfilePayload {
                name: "Mock Embed".to_string(),
                provider: "ollama".to_string(),
                model_name: "mock".to_string(),
                base_url: Some(format!("http://127.0.0.1:{}", port)),
                dimensions: Some(3),
                api_key: None,
            },
        )
        .expect("create profile");

        let ingest_res = ingest_documents_impl(
            &db,
            &pm,
            None,
            &ConnectionTarget::LocalInstance {
                instance_id: inst.id,
            },
            "kb",
            &[docs_dir.to_string_lossy().into_owned()],
            &default_test_options(ChunkStrategy::MarkdownHeaders, 400, 50),
            &profile.id,
        )
        .await
        .expect("ingest docs");
        server.abort();

        assert_eq!(ingest_res.files_processed, 1);
        assert_eq!(ingest_res.chunks_ingested, 2);
        assert_eq!(ingest_res.failed, 0);
        assert!(!ingest_res.cancelled);

        let info = lance.get_collection_info("kb").await.expect("kb info");
        assert_eq!(info.vector_count, 2);

        // Read-only connection blocks ingest
        let ro_conn = create_remote_connection_impl(
            &db,
            CreateRemoteConnectionPayload {
                name: "RO Cluster".to_string(),
                description: None,
                color: None,
                group_id: None,
                engine_type: "qdrant".to_string(),
                endpoint_url: "http://127.0.0.1:6333".to_string(),
                auth_type: "none".to_string(),
                secret: None,
                extra_json: None,
                read_only: Some(true),
                tag_ids: None,
            },
        )
        .expect("create ro conn");

        let ro_err = ingest_documents_impl(
            &db,
            &pm,
            None,
            &ConnectionTarget::RemoteConnection {
                connection_id: ro_conn.id,
            },
            "kb",
            &[docs_dir.to_string_lossy().into_owned()],
            &default_test_options(ChunkStrategy::MarkdownHeaders, 400, 50),
            &profile.id,
        )
        .await;
        assert!(ro_err.is_err());
    }
}

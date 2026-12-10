use serde::Serialize;
use tauri::State;

use crate::adapters::{
    resolve_adapter, BrowseRecordsRequest, ConnectionTarget, FilterSpec, VectorRecord,
};
use crate::analytics::projection::{compute_projection_owned, ProjectionMethod, ProjectionResult};
use crate::AppState;

const MAX_PROJECTION_SAMPLE: usize = 5_000;
const BROWSE_PAGE_SIZE: usize = 1_000;

#[derive(Debug, Clone, Serialize)]
pub struct CollectionProjectionSample {
    pub projection: ProjectionResult,
    pub records: Vec<VectorRecord>,
    pub total_collection_vectors: Option<u64>,
}

#[tauri::command]
pub async fn compute_embedding_projection(
    vectors: Vec<Vec<f32>>,
    method: ProjectionMethod,
    dims: usize,
) -> Result<ProjectionResult, String> {
    tokio::task::spawn_blocking(move || compute_projection_owned(vectors, method, dims))
        .await
        .map_err(|e| format!("Projection worker panicked: {}", e))?
}

/// Fetches a bounded sample directly inside Rust (paginating across adapter page caps),
/// computes the 2D/3D projection in a blocking worker, and strips raw float vectors
/// from the returned records so large embeddings never cross the JSON IPC bridge twice.
#[tauri::command]
pub async fn project_collection_sample(
    state: State<'_, AppState>,
    target: ConnectionTarget,
    collection: String,
    sample_size: usize,
    method: ProjectionMethod,
    dims: usize,
    filter: Option<FilterSpec>,
) -> Result<CollectionProjectionSample, String> {
    let target_limit = if sample_size == 0 {
        MAX_PROJECTION_SAMPLE
    } else {
        sample_size.clamp(1, MAX_PROJECTION_SAMPLE)
    };
    let adapter = resolve_adapter(&state.db, &state.process_manager, &target)
        .await
        .map_err(|e| e.to_string())?;

    let total_collection_vectors = adapter
        .get_collection_info(&collection)
        .await
        .ok()
        .map(|info| info.vector_count);

    let mut vectors = Vec::with_capacity(target_limit.min(2048));
    let mut records = Vec::with_capacity(target_limit.min(2048));
    let mut cursor: Option<String> = None;
    let mut offset: usize = 0;

    while records.len() < target_limit {
        let remaining = target_limit - records.len();
        let page_limit = remaining.min(BROWSE_PAGE_SIZE);
        let page = adapter
            .browse_records(
                &collection,
                BrowseRecordsRequest {
                    limit: page_limit,
                    offset,
                    cursor: cursor.clone(),
                    include_vectors: true,
                    filter: filter.clone(),
                },
            )
            .await
            .map_err(|e| e.to_string())?;

        let fetched = page.records.len();
        if fetched == 0 {
            break;
        }

        for mut rec in page.records {
            if records.len() >= target_limit {
                break;
            }
            if let Some(vec) = rec.vector.take() {
                if !vec.is_empty() {
                    vectors.push(vec);
                    records.push(rec);
                }
            }
        }

        if let Some(next_c) = page.next_cursor {
            if cursor.as_deref() == Some(next_c.as_str()) {
                break;
            }
            cursor = Some(next_c);
        } else {
            offset += fetched;
            if let Some(total) = total_collection_vectors {
                if offset as u64 >= total {
                    break;
                }
            }
            if fetched < page_limit && page.total_count.map(|t| offset as u64 >= t).unwrap_or(true) {
                break;
            }
        }
    }

    let projection =
        tokio::task::spawn_blocking(move || compute_projection_owned(vectors, method, dims))
        .await
        .map_err(|e| format!("Projection worker panicked: {}", e))??;

    state.debug_logs.record(
        "debug",
        "visualizer",
        format!(
            "Projected {} vectors (requested {}, {} {}D) for '{}' in {} ms",
            records.len(),
            target_limit,
            projection.method,
            projection.dims,
            collection,
            projection.elapsed_ms
        ),
        None,
    );

    Ok(CollectionProjectionSample {
        projection,
        records,
        total_collection_vectors,
    })
}

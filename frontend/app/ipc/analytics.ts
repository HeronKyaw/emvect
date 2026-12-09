import { invoke } from "@tauri-apps/api/core";
import type {
  ConnectionTarget,
  FilterSpec,
  VectorRecord,
} from "@/types/explorer";

export type ProjectionMethod = "pca" | "umap";

export interface ProjectionResult {
  coords: Array<[number, number, number]>;
  dims: number;
  method: string;
  elapsed_ms: number;
  explained_variance: number[];
}

export interface CollectionProjectionSample {
  projection: ProjectionResult;
  records: VectorRecord[];
  total_collection_vectors: number | null;
}

export async function computeEmbeddingProjection(
  vectors: number[][],
  method: ProjectionMethod,
  dims: 2 | 3,
): Promise<ProjectionResult> {
  return invoke<ProjectionResult>("compute_embedding_projection", {
    vectors,
    method,
    dims,
  });
}

export async function projectCollectionSample(
  target: ConnectionTarget,
  collection: string,
  sampleSize: number,
  method: ProjectionMethod,
  dims: 2 | 3,
  filter?: FilterSpec | null,
): Promise<CollectionProjectionSample> {
  return invoke<CollectionProjectionSample>("project_collection_sample", {
    target,
    collection,
    sampleSize,
    method,
    dims,
    filter: filter ?? null,
  });
}

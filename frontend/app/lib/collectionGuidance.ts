export type DistanceMetricId = "cosine" | "dot" | "euclidean";

export interface DimensionPreset {
  dimensions: number;
  models: string;
}

export interface DistanceMetricGuidance {
  id: DistanceMetricId;
  label: string;
  shortLabel: string;
  recommended?: boolean;
  summary: string;
  bestFor: string;
}

export const DIMENSION_PRESETS: readonly DimensionPreset[] = [
  {
    dimensions: 384,
    models: "all-MiniLM, BAAI/bge-small-en-v1.5, e5-small",
  },
  {
    dimensions: 768,
    models: "nomic-embed-text, text-embedding-004",
  },
  {
    dimensions: 1024,
    models: "bge-m3, mxbai-embed-large, voyage-3, Cohere v3",
  },
  {
    dimensions: 1536,
    models: "text-embedding-3-small, Cohere embed-v4.0",
  },
  {
    dimensions: 3072,
    models: "text-embedding-3-large, gemini-embedding-001",
  },
];

export const DISTANCE_METRICS: readonly DistanceMetricGuidance[] = [
  {
    id: "cosine",
    label: "Cosine",
    shortLabel: "Cosine",
    recommended: true,
    summary:
      "Measures the angle between vectors regardless of length. Best default for almost all text, RAG, and semantic search embeddings.",
    bestFor: "Text, RAG & semantic search",
  },
  {
    id: "dot",
    label: "Dot Product",
    shortLabel: "Dot Product",
    summary:
      "Fastest equivalent to Cosine when vectors are unit-normalized, or when vector magnitude carries relevance weight (MIPS).",
    bestFor: "Normalized vectors & recommendations",
  },
  {
    id: "euclidean",
    label: "Euclidean (L2)",
    shortLabel: "Euclidean (L2)",
    summary:
      "Straight-line geometric distance where absolute magnitude matters. Common for image, audio, spatial, or raw feature vectors.",
    bestFor: "Images, spatial & raw numeric features",
  },
];

export const DISTANCE_METRIC_MAP: Record<
  DistanceMetricId,
  DistanceMetricGuidance
> = {
  cosine: DISTANCE_METRICS[0],
  dot: DISTANCE_METRICS[1],
  euclidean: DISTANCE_METRICS[2],
};

const DYNAMIC_DIMENSION_ENGINES = new Set(["chroma", "weaviate"]);

/**
 * Engines like Chroma and Weaviate infer vector dimensions from the first
 * inserted record rather than enforcing a fixed dimension at creation time.
 */
export function isDynamicDimensionEngine(engineType?: string | null): boolean {
  if (!engineType) return false;
  return DYNAMIC_DIMENSION_ENGINES.has(engineType.trim().toLowerCase());
}

/**
 * Validates a collection/index name against common and engine-specific naming rules.
 * Returns null when valid, or an actionable inline error message when invalid.
 */
export function validateCollectionName(
  rawName: string,
  engineType?: string | null,
): string | null {
  const name = rawName.trim();
  if (!name) return null; // Empty state handled by required/disabled submit

  if (/\s/.test(name)) {
    return "Spaces are not allowed. Use underscores (_) or hyphens (-) instead.";
  }

  const engine = (engineType ?? "").trim().toLowerCase();

  if (engine === "chroma") {
    if (name.length < 3 || name.length > 63) {
      return "Chroma collection names must be 3–63 characters long.";
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]$/.test(name)) {
      return "Chroma names must start and end with a letter or number, and contain only letters, numbers, '.', '_', or '-'.";
    }
    if (name.includes("..")) {
      return "Chroma names cannot contain consecutive dots ('..').";
    }
    return null;
  }

  if (engine === "pinecone") {
    if (name.length > 45) {
      return "Pinecone index names must be at most 45 characters.";
    }
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name)) {
      return "Pinecone names must use lowercase letters, numbers, and hyphens only (no leading/trailing hyphen).";
    }
    return null;
  }

  if (engine === "elasticsearch" || engine === "opensearch") {
    if (name !== name.toLowerCase()) {
      return `${engine === "elasticsearch" ? "Elasticsearch" : "OpenSearch"} index names must be lowercase.`;
    }
    if (/^[-_+]/.test(name)) {
      return "Index names cannot start with '-', '_', or '+'.";
    }
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
      return "Use lowercase letters, numbers, '.', '_', or '-' only.";
    }
    return null;
  }

  if (
    engine === "pgvector" ||
    engine === "sqlite_vec" ||
    engine === "duckdb" ||
    engine === "mariadb" ||
    engine === "surrealdb" ||
    engine === "milvus"
  ) {
    if (name.length > 63) {
      return "Collection/table names must be at most 63 characters.";
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      return "Must start with a letter or underscore, and contain only letters, numbers, and underscores (_).";
    }
    return null;
  }

  if (engine === "weaviate") {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
      return "Weaviate class names must start with a letter and contain only letters, numbers, and underscores (_).";
    }
    return null;
  }

  // Qdrant, LanceDB, Meilisearch, Redis Stack, and generic default
  if (name.length > 128) {
    return "Collection name must be at most 128 characters.";
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    return "Must start with a letter or number and contain only letters, numbers, '.', '_', or '-'.";
  }
  return null;
}

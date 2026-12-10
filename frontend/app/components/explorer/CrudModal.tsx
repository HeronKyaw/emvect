import * as React from "react";
import {
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Info,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { embedTexts } from "@/ipc/connections";
import { createCollection, upsertRecords } from "@/ipc/explorer";
import {
  DIMENSION_PRESETS,
  DISTANCE_METRICS,
  DISTANCE_METRIC_MAP,
  type DistanceMetricId,
  isDynamicDimensionEngine,
  validateCollectionName,
} from "@/lib/collectionGuidance";
import { formatUserError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/useAppStore";
import { useTabsStore } from "@/stores/useTabsStore";
import type { ConnectionTarget } from "@/types/explorer";

export function CreateCollectionModal({
  open,
  onOpenChange,
  target,
  engineType,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ConnectionTarget | null;
  engineType?: string;
  onCreated: (name: string) => void;
}) {
  const embeddingProfiles = useTabsStore((s) => s.embeddingProfiles);
  const defaultEmbeddingProfileId = useAppStore(
    (s) => s.preferences.defaultEmbeddingProfileId,
  );

  const profilesWithDimensions = React.useMemo(
    () =>
      embeddingProfiles.filter(
        (p) => typeof p.dimensions === "number" && p.dimensions > 0,
      ),
    [embeddingProfiles],
  );

  const [name, setName] = React.useState("");
  const [dimensions, setDimensions] = React.useState(384);
  const [metric, setMetric] = React.useState<DistanceMetricId>("cosine");
  const [matchedProfileId, setMatchedProfileId] = React.useState<string | null>(
    null,
  );
  const [guideOpen, setGuideOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setName("");
    setMetric("cosine");
    setGuideOpen(false);
    setSubmitError(null);

    const defaultProfile = profilesWithDimensions.find(
      (p) => p.id === defaultEmbeddingProfileId,
    );
    if (defaultProfile?.dimensions) {
      setDimensions(defaultProfile.dimensions);
      setMatchedProfileId(defaultProfile.id);
    } else {
      setDimensions(384);
      setMatchedProfileId(null);
    }
  }, [open, defaultEmbeddingProfileId, profilesWithDimensions]);

  const dynamicDimensions = isDynamicDimensionEngine(engineType);
  const activeMetricInfo = DISTANCE_METRIC_MAP[metric];
  const nameError = React.useMemo(
    () => validateCollectionName(name, engineType),
    [name, engineType],
  );
  const dimensionsError =
    !Number.isInteger(dimensions) || dimensions < 1 || dimensions > 65536
      ? "Dimensions must be a whole number between 1 and 65,536."
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || !name.trim() || nameError || dimensionsError || busy) return;
    setBusy(true);
    setSubmitError(null);
    try {
      await createCollection(target, {
        name: name.trim(),
        dimensions: Math.max(1, Math.round(dimensions || 1)),
        distance_metric: metric,
      });
      toast.success(`Created collection "${name.trim()}"`, undefined, {
        persist: true,
      });
      onCreated(name.trim());
      onOpenChange(false);
    } catch (err: unknown) {
      setSubmitError(formatUserError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Create Collection"
      description="Create a new vector collection / index on the active database."
      maxWidthClass="w-[480px]"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label
            htmlFor="create-collection-name"
            className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
          >
            Collection Name
          </label>
          <input
            id="create-collection-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (submitError) setSubmitError(null);
            }}
            placeholder="e.g. docs_embeddings"
            autoFocus
            aria-invalid={Boolean(nameError || submitError)}
            className={cn(
              "h-8 w-full rounded-md border bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-primary)] focus:outline-none",
              nameError || submitError
                ? "border-[var(--status-error)] focus:border-[var(--status-error)]"
                : "border-[var(--border-strong)] focus:border-[var(--accent-primary)]",
            )}
          />
          {nameError && (
            <p className="mt-1 text-[11px] text-[var(--status-error)]">
              {nameError}
            </p>
          )}
          {!nameError && submitError && (
            <p className="mt-1 break-words text-[11px] text-[var(--status-error)]">
              {submitError}
            </p>
          )}
        </div>

        {/* Dimensions */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="create-collection-dimensions"
              className="text-[11px] font-medium text-[var(--text-secondary)]"
            >
              Dimensions
            </label>
            {profilesWithDimensions.length > 0 && (
              <select
                aria-label="Match embedding profile"
                value={matchedProfileId ?? ""}
                onChange={(e) => {
                  const nextId = e.target.value || null;
                  setMatchedProfileId(nextId);
                  if (nextId) {
                    const prof = profilesWithDimensions.find(
                      (p) => p.id === nextId,
                    );
                    if (prof?.dimensions) {
                      setDimensions(prof.dimensions);
                    }
                  }
                }}
                className="h-6 max-w-[200px] rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-[10px] text-[var(--text-secondary)] focus:border-[var(--accent-primary)] focus:outline-none cursor-pointer"
              >
                <option value="">From profile…</option>
                {profilesWithDimensions.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name} ({profile.dimensions}d)
                  </option>
                ))}
              </select>
            )}
          </div>

          <input
            id="create-collection-dimensions"
            type="number"
            min={1}
            max={65536}
            value={dimensions}
            onChange={(e) => {
              const val = Number(e.target.value);
              setDimensions(Number.isFinite(val) ? val : 0);
              setMatchedProfileId(null);
            }}
            aria-invalid={Boolean(dimensionsError)}
            className={cn(
              "h-8 w-full rounded-md border bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-[var(--text-primary)] focus:outline-none",
              dimensionsError
                ? "border-[var(--status-error)] focus:border-[var(--status-error)]"
                : "border-[var(--border-strong)] focus:border-[var(--accent-primary)]",
            )}
          />
          {dimensionsError && (
            <p className="text-[11px] text-[var(--status-error)]">
              {dimensionsError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {DIMENSION_PRESETS.map((preset) => {
              const isSelected = dimensions === preset.dimensions;
              return (
                <button
                  key={preset.dimensions}
                  type="button"
                  onClick={() => {
                    setDimensions(preset.dimensions);
                    setMatchedProfileId(null);
                  }}
                  className={cn(
                    "inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] transition-colors cursor-pointer",
                    isSelected
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 font-medium text-[var(--accent-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {preset.dimensions}
                </button>
              );
            })}
          </div>

          {dynamicDimensions && (
            <p className="flex items-start gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[10px] leading-relaxed text-[var(--text-secondary)]">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent-secondary)]" />
              <span>
                <strong className="font-medium capitalize text-[var(--text-primary)]">
                  {engineType}
                </strong>{" "}
                infers dimensions automatically from the first inserted vector,
                so this setting is optional.
              </span>
            </p>
          )}
        </div>

        {/* Distance Metric Selector + Inline Guidance */}
        <div className="space-y-2">
          <span
            id="create-collection-metric-label"
            className="block text-[11px] font-medium text-[var(--text-secondary)]"
          >
            Distance Metric
          </span>

          <div
            role="radiogroup"
            aria-labelledby="create-collection-metric-label"
            className="grid grid-cols-3 gap-1.5"
          >
            {DISTANCE_METRICS.map((opt) => {
              const selected = metric === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setMetric(opt.id)}
                  className={cn(
                    "flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer",
                    selected
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/10"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                      {opt.shortLabel}
                    </span>
                    {opt.recommended && (
                      <span className="rounded bg-[var(--accent-primary)]/15 px-1 py-0.5 text-[9px] font-medium leading-none text-[var(--accent-primary)]">
                        Default
                      </span>
                    )}
                  </div>
                  <span className="mt-0.5 line-clamp-1 text-[10px] text-[var(--text-muted)]">
                    {opt.bestFor}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {activeMetricInfo.summary}
          </p>
        </div>

        {/* Collapsible Quick Guide */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <button
            type="button"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <HelpCircle className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />
              Guide: What should I pick?
            </span>
            {guideOpen ? (
              <ChevronUp className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            )}
          </button>

          {guideOpen && (
            <div className="space-y-2.5 border-t border-[var(--border-subtle)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  1. Dimensions = your embedding model&apos;s output size
                </div>
                <p className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
                  Every vector inserted or queried must have the exact same
                  length.{" "}
                  {dynamicDimensions
                    ? "Chroma and Weaviate infer this on first upsert, so you can change models on a fresh collection."
                    : "Most vector databases lock dimensions at creation—changing models later requires creating a new collection or migrating."}
                </p>
                <div className="mt-1.5 grid grid-cols-1 gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1.5 font-mono text-[10px]">
                  {DIMENSION_PRESETS.map((p) => (
                    <button
                      key={p.dimensions}
                      type="button"
                      onClick={() => {
                        setDimensions(p.dimensions);
                        setMatchedProfileId(null);
                      }}
                      className="flex items-baseline justify-between gap-2 rounded px-1.5 py-0.5 text-left transition-colors hover:bg-[var(--bg-elevated)] cursor-pointer"
                    >
                      <span className="shrink-0 font-semibold text-[var(--accent-primary)]">
                        {p.dimensions}d
                      </span>
                      <span className="truncate font-sans text-[var(--text-secondary)]">
                        {p.models}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  2. Distance Metric = how similarity is scored
                </div>
                <ul className="mt-0.5 space-y-0.5 text-[10px] text-[var(--text-secondary)]">
                  <li>
                    <strong className="text-[var(--text-primary)]">
                      Cosine:
                    </strong>{" "}
                    Safe default for ~95% of text, RAG, and semantic search.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">
                      Dot Product:
                    </strong>{" "}
                    Faster for L2-normalized vectors or when magnitude matters.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">
                      Euclidean (L2):
                    </strong>{" "}
                    Best for image, audio, spatial, or raw numeric features.
                  </li>
                </ul>
              </div>

              <p className="text-[10px] text-[var(--text-muted)]">
                Tip: Not sure of your model&apos;s dimensions? Add an Embedding
                Profile in Settings and click <strong>Test</strong> to
                auto-detect it.
              </p>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={
              busy || !name.trim() || Boolean(nameError) || Boolean(dimensionsError)
            }
          >
            Create Collection
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function UpsertRecordModal({
  open,
  onOpenChange,
  target,
  collection,
  expectedDimensions,
  onUpserted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ConnectionTarget | null;
  collection: string | null;
  expectedDimensions?: number | null;
  onUpserted: () => void;
}) {
  const embeddingProfiles = useTabsStore((s) => s.embeddingProfiles);

  const [id, setId] = React.useState("");
  const [documentText, setDocumentText] = React.useState("");
  const [payloadText, setPayloadText] = React.useState("{}");
  const [vectorText, setVectorText] = React.useState("");
  const [profileId, setProfileId] = React.useState("");
  const [embeddingBusy, setEmbeddingBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setId(crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
    setDocumentText("");
    setPayloadText('{\n  "source": "manual"\n}');
    setVectorText(
      expectedDimensions && expectedDimensions <= 16
        ? JSON.stringify(
            Array.from({ length: expectedDimensions }, () => 0.1),
          )
        : "",
    );
    setProfileId(embeddingProfiles[0]?.id ?? "");
    setUpsertError(null);
  }, [open, expectedDimensions, embeddingProfiles]);

  const [upsertError, setUpsertError] = React.useState<string | null>(null);

  const payloadValidation = React.useMemo(() => {
    try {
      const raw = JSON.parse(payloadText || "{}");
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return {
          value: null,
          error: 'Payload must be a JSON object (e.g. {"key": "value"}).',
        };
      }
      return { value: raw as Record<string, unknown>, error: null };
    } catch {
      return { value: null, error: "Invalid JSON syntax." };
    }
  }, [payloadText]);

  const vectorValidation = React.useMemo(() => {
    const trimmed = vectorText.trim();
    if (!trimmed) {
      return { value: null as number[] | null, error: null as string | null };
    }
    try {
      const cleaned = trimmed.startsWith("[")
        ? JSON.parse(trimmed)
        : trimmed
            .split(/[\s,]+/)
            .filter(Boolean)
            .map(Number);
      if (
        !Array.isArray(cleaned) ||
        cleaned.length === 0 ||
        cleaned.some((n) => typeof n !== "number" || !Number.isFinite(n))
      ) {
        return {
          value: null,
          error: "Vector must be a non-empty list of finite numbers.",
        };
      }
      return { value: cleaned as number[], error: null };
    } catch {
      return {
        value: null,
        error:
          "Invalid vector syntax. Use a JSON array like [0.1, 0.2] or comma-separated floats.",
      };
    }
  }, [vectorText]);

  const handleEmbedDocument = async () => {
    if (!profileId || !documentText.trim() || embeddingBusy) return;
    setEmbeddingBusy(true);
    setUpsertError(null);
    try {
      const [vecs, ms] = await embedTexts(profileId, [documentText]);
      if (vecs[0]) {
        setVectorText(JSON.stringify(vecs[0]));
        toast.success(`Embedded ${vecs[0].length}d vector in ${ms} ms`);
      }
    } catch (err: unknown) {
      setUpsertError(`Embedding failed: ${formatUserError(err)}`);
    } finally {
      setEmbeddingBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !target ||
      !collection ||
      !id.trim() ||
      saving ||
      payloadValidation.error ||
      vectorValidation.error
    ) {
      return;
    }

    setSaving(true);
    setUpsertError(null);
    try {
      await upsertRecords(target, collection, [
        {
          id: id.trim(),
          payload: payloadValidation.value ?? {},
          document: documentText.trim() || null,
          vector: vectorValidation.value,
        },
      ]);
      toast.success(`Saved record ${id.trim()}`);
      onUpserted();
      onOpenChange(false);
    } catch (err: unknown) {
      setUpsertError(formatUserError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Add Record · ${collection ?? ""}`}
      description="Insert or update a single vector record with text and JSON metadata."
      maxWidthClass="w-[540px]"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
            Record ID (UUID or Integer)
          </label>
          <input
            type="text"
            value={id}
            onChange={(e) => setId(e.target.value)}
            className="h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-[11px] font-medium text-[var(--text-secondary)]">
              Document Text (Optional)
            </label>
            {embeddingProfiles.length > 0 && (
              <div className="flex items-center gap-1.5">
                <select
                  value={profileId}
                  onChange={(e) => setProfileId(e.target.value)}
                  className="h-6 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 text-[10px] text-[var(--text-primary)]"
                >
                  {embeddingProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.model_name})
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-6 px-2 text-[10px]"
                  disabled={embeddingBusy || !documentText.trim()}
                  onClick={() => void handleEmbedDocument()}
                >
                  {embeddingBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3 text-[var(--accent-ai)]" />
                  )}
                  Embed Text
                </Button>
              </div>
            )}
          </div>
          <textarea
            rows={2}
            value={documentText}
            onChange={(e) => setDocumentText(e.target.value)}
            placeholder="Text document to store and optionally embed..."
            className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
            Vector Floats{" "}
            {expectedDimensions
              ? `(expected ${expectedDimensions} dimensions)`
              : "(JSON array or comma-separated)"}
          </label>
          <textarea
            rows={3}
            value={vectorText}
            onChange={(e) => {
              setVectorText(e.target.value);
              if (upsertError) setUpsertError(null);
            }}
            placeholder="[0.12, -0.04, 0.88, ...]"
            aria-invalid={Boolean(vectorValidation.error)}
            className={cn(
              "w-full rounded-md border bg-[var(--bg-canvas)] p-2 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none",
              vectorValidation.error
                ? "border-[var(--status-error)] focus:border-[var(--status-error)]"
                : "border-[var(--border-strong)] focus:border-[var(--accent-primary)]",
            )}
          />
          {vectorValidation.error && (
            <p className="mt-1 text-[11px] text-[var(--status-error)]">
              {vectorValidation.error}
            </p>
          )}
          {!vectorValidation.error &&
            expectedDimensions &&
            vectorValidation.value &&
            vectorValidation.value.length !== expectedDimensions && (
              <p className="mt-1 text-[11px] text-[var(--status-warning)]">
                Vector has {vectorValidation.value.length} dimensions, expected{" "}
                {expectedDimensions}.
              </p>
            )}
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
            Metadata Payload (JSON)
          </label>
          <textarea
            rows={4}
            value={payloadText}
            onChange={(e) => {
              setPayloadText(e.target.value);
              if (upsertError) setUpsertError(null);
            }}
            aria-invalid={Boolean(payloadValidation.error)}
            className={cn(
              "w-full rounded-md border bg-[var(--bg-canvas)] p-2 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none",
              payloadValidation.error
                ? "border-[var(--status-error)] focus:border-[var(--status-error)]"
                : "border-[var(--border-strong)] focus:border-[var(--accent-primary)]",
            )}
          />
          {payloadValidation.error && (
            <p className="mt-1 text-[11px] text-[var(--status-error)]">
              {payloadValidation.error}
            </p>
          )}
        </div>

        {upsertError && (
          <div className="rounded-md border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3 py-2 text-[11px] break-words text-[var(--status-error)]">
            {upsertError}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={
              saving ||
              !id.trim() ||
              Boolean(payloadValidation.error) ||
              Boolean(vectorValidation.error)
            }
          >
            Upsert Record
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

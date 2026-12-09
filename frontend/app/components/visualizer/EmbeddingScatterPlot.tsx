import * as React from "react";
import Plotly, { type PlotlyHTMLElement } from "plotly.js-dist-min";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  List,
  Loader2,
  RefreshCw,
  ScatterChart,
  X,
} from "lucide-react";
import { MetadataDrawer } from "@/components/explorer/MetadataDrawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  computeEmbeddingProjection,
  projectCollectionSample,
  type ProjectionMethod,
  type ProjectionResult,
} from "@/ipc/analytics";
import { browseRecords, deleteRecords, upsertRecords } from "@/ipc/explorer";
import { isTauriRuntime } from "@/ipc/system";
import { debugLog } from "@/lib/debugLog";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/useAppStore";
import { useTabsStore, type WorkspaceTab } from "@/stores/useTabsStore";
import type { VectorRecord } from "@/types/explorer";
import { SWATCH_PRESETS } from "@/types/system";

const MAX_CATEGORY_TRACES = 15;
const MAX_SAMPLE_POINTS = 5_000;

interface LegendEntry {
  label: string;
  color: string;
  count: number;
}

interface PlotSnapshot {
  records: VectorRecord[];
  projection: ProjectionResult;
  totalVectors: number | null;
}

export function EmbeddingScatterPlot({ tab }: { tab: WorkspaceTab }) {
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const updateTab = useTabsStore((s) => s.updateTab);
  const openSearchTab = useTabsStore((s) => s.openSearchTab);

  const [method, setMethod] = React.useState<ProjectionMethod>("pca");
  const [dims, setDims] = React.useState<2 | 3>(3);
  const [sampleSize, setSampleSize] = React.useState(250);
  const [draftSampleSize, setDraftSampleSize] = React.useState(250);
  const [colorField, setColorField] = React.useState<string>("");
  const [legendOpen, setLegendOpen] = React.useState(false);
  const [guideOpen, setGuideOpen] = React.useState(false);
  const [legendEntries, setLegendEntries] = React.useState<LegendEntry[]>([]);
  const [plotData, setPlotData] = React.useState<PlotSnapshot | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [renderError, setRenderError] = React.useState<string | null>(null);

  const plotRef = React.useRef<HTMLDivElement | null>(null);
  const requestIdRef = React.useRef(0);

  const records = plotData?.records ?? [];
  const projection = plotData?.projection ?? null;
  const totalVectors = plotData?.totalVectors ?? null;

  const sliderMax = React.useMemo(() => {
    if (totalVectors != null && totalVectors > 0) {
      return Math.min(MAX_SAMPLE_POINTS, Math.max(50, totalVectors));
    }
    return MAX_SAMPLE_POINTS;
  }, [totalVectors]);
  const sliderMin = Math.min(50, sliderMax);
  const sliderStep = sliderMax <= 500 ? 10 : 50;
  const sampleDirty = draftSampleSize !== sampleSize;

  const applySampleSize = React.useCallback(
    (nextVal?: number) => {
      const targetVal = nextVal ?? draftSampleSize;
      const clamped = Math.min(
        MAX_SAMPLE_POINTS,
        Math.max(10, Math.round(Number.isFinite(targetVal) ? targetVal : 250)),
      );
      setDraftSampleSize(clamped);
      setSampleSize(clamped);
    },
    [draftSampleSize],
  );

  const payloadKeys = React.useMemo(() => {
    const keys = new Set<string>();
    for (const r of records) {
      for (const k of Object.keys(r.payload ?? {})) {
        keys.add(k);
      }
    }
    return Array.from(keys).sort();
  }, [records]);

  const selectedIndex = tab.selectedRecord
    ? records.findIndex((r) => r.id === tab.selectedRecord?.id)
    : -1;

  const computeMap = React.useCallback(async () => {
    if (!tab.target || !tab.collection) return;
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setRenderError(null);
    debugLog.debug(
      "visualizer",
      `Computing ${method.toUpperCase()} ${dims}D (${sampleSize} pts) for ${tab.collection}`,
    );

    try {
      let nextRecords: VectorRecord[];
      let nextProjection: ProjectionResult;
      let nextTotal: number | null = null;

      if (isTauriRuntime()) {
        try {
          const sample = await projectCollectionSample(
            tab.target,
            tab.collection,
            sampleSize,
            method,
            dims,
            tab.filter,
          );
          nextRecords = sample.records;
          nextProjection = sample.projection;
          nextTotal = sample.total_collection_vectors;
        } catch (ipcErr) {
          // Fallback if running under a test harness mocking browse_records only
          debugLog.warn(
            "visualizer",
            "project_collection_sample unavailable, falling back to browse+project",
            ipcErr instanceof Error ? ipcErr.message : String(ipcErr),
          );
          const resp = await browseRecords(tab.target, tab.collection, {
            limit: sampleSize,
            offset: 0,
            include_vectors: true,
            filter: tab.filter,
          });
          nextRecords = resp.records.filter(
            (r) => Array.isArray(r.vector) && r.vector.length > 0,
          );
          if (nextRecords.length === 0) {
            if (reqId === requestIdRef.current) {
              setPlotData(null);
              toast.info(
                "No vectors available",
                "This collection has no vectors in the sampled records.",
              );
            }
            return;
          }
          nextProjection = await computeEmbeddingProjection(
            nextRecords.map((r) => r.vector as number[]),
            method,
            dims,
          );
        }
      } else {
        const resp = await browseRecords(tab.target, tab.collection, {
          limit: sampleSize,
          offset: 0,
          include_vectors: true,
          filter: tab.filter,
        });
        nextRecords = resp.records.filter(
          (r) => Array.isArray(r.vector) && r.vector.length > 0,
        );
        if (nextRecords.length === 0) {
          if (reqId === requestIdRef.current) {
            setPlotData(null);
            toast.info(
              "No vectors available",
              "This collection has no vectors in the sampled records.",
            );
          }
          return;
        }
        nextProjection = await computeEmbeddingProjection(
          nextRecords.map((r) => r.vector as number[]),
          method,
          dims,
        );
      }

      if (reqId !== requestIdRef.current) {
        return;
      }

      if (nextRecords.length === 0) {
        setPlotData(null);
        toast.info(
          "No vectors available",
          "This collection has no vectors in the sampled records.",
        );
        return;
      }

      // Atomic update: records and projection always stay length-synchronized.
      setPlotData({
        records: nextRecords,
        projection: nextProjection,
        totalVectors: nextTotal,
      });
    } catch (err: unknown) {
      if (reqId !== requestIdRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      debugLog.error("visualizer", "Projection failed", msg);
      setRenderError(msg);
      toast.error("Projection failed", msg);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [tab.target, tab.collection, tab.filter, sampleSize, method, dims]);

  React.useEffect(() => {
    const t = window.setTimeout(() => {
      void computeMap();
    }, 150);
    return () => window.clearTimeout(t);
  }, [computeMap]);

  React.useEffect(() => {
    const container = plotRef.current;
    if (!container) return;

    if (!plotData || plotData.records.length === 0) {
      try {
        Plotly.purge(container);
      } catch {
        // Ignore purge errors on unmounted/empty containers
      }
      return;
    }

    const { records: curRecords, projection: curProjection } = plotData;
    const count = Math.min(curRecords.length, curProjection.coords.length);
    if (count === 0) return;

    let cancelled = false;

    try {
      const isDark = resolvedTheme === "dark";
      const bgCanvas = isDark ? "#090C12" : "#F8FAFC";
      const gridColor = isDark ? "#1E2738" : "#E2E8F0";
      const textColor = isDark ? "#94A3B8" : "#475569";

      const boundedRecords = curRecords.slice(0, count);
      const boundedCoords = curProjection.coords.slice(0, count);

      const hoverTexts = boundedRecords.map((r) => {
        const doc = r.document ? `<br>${r.document.slice(0, 80)}` : "";
        const fieldLine =
          colorField && r.payload?.[colorField] !== undefined
            ? `<br>${colorField}: ${String(r.payload[colorField])}`
            : "";
        return `<b>${r.id}</b>${fieldLine}${doc}`;
      });

      const values = colorField
        ? boundedRecords.map((r) => r.payload?.[colorField])
        : [];
      const allNumeric =
        Boolean(colorField) &&
        values.some((v) => typeof v === "number") &&
        values.every((v) => v === undefined || typeof v === "number");

      const traces: Record<string, unknown>[] = [];
      const nextLegend: LegendEntry[] = [];
      const plotDims = curProjection.dims === 2 ? 2 : 3;
      const isDense = count > 1_500;
      const markerSize = plotDims === 3 ? (isDense ? 3 : 4) : isDense ? 5 : 7;
      const markerOpacity = isDense ? 0.72 : 0.88;

      if (colorField && !allNumeric) {
        const groups = new Map<string, number[]>();
        boundedRecords.forEach((r, idx) => {
          const raw = r.payload?.[colorField];
          const label =
            raw === undefined || raw === null ? "(unset)" : String(raw);
          const arr = groups.get(label) ?? [];
          arr.push(idx);
          groups.set(label, arr);
        });

        // Cap categorical traces to top MAX_CATEGORY_TRACES to keep WebGL fast
        const sortedGroups = Array.from(groups.entries()).sort(
          (a, b) => b[1].length - a[1].length,
        );
        const topGroups = sortedGroups.slice(0, MAX_CATEGORY_TRACES);
        const overflowGroups = sortedGroups.slice(MAX_CATEGORY_TRACES);
        if (overflowGroups.length > 0) {
          const otherIndices: number[] = [];
          for (const [, idxs] of overflowGroups) {
            otherIndices.push(...idxs);
          }
          topGroups.push([
            `Other (${overflowGroups.length} groups)`,
            otherIndices,
          ]);
        }

        let colorIdx = 0;
        for (const [label, indices] of topGroups) {
          const isOther =
            overflowGroups.length > 0 && colorIdx === topGroups.length - 1;
          const swatch = isOther
            ? "#64748B"
            : SWATCH_PRESETS[colorIdx % SWATCH_PRESETS.length].hex;
          colorIdx += 1;

          nextLegend.push({ label, color: swatch, count: indices.length });

          traces.push({
            type: plotDims === 3 ? "scatter3d" : "scattergl",
            mode: "markers",
            name: label,
            x: indices.map((i) => boundedCoords[i]?.[0] ?? 0),
            y: indices.map((i) => boundedCoords[i]?.[1] ?? 0),
            ...(plotDims === 3
              ? { z: indices.map((i) => boundedCoords[i]?.[2] ?? 0) }
              : {}),
            text: indices.map((i) => hoverTexts[i]),
            customdata: indices,
            hoverinfo: "text",
            marker: {
              size: markerSize,
              color: swatch,
              opacity: isOther ? 0.5 : markerOpacity,
            },
          });
        }
      } else {
        const numericColors = allNumeric
          ? boundedRecords.map((r) => Number(r.payload?.[colorField] ?? 0))
          : undefined;
        traces.push({
          type: plotDims === 3 ? "scatter3d" : "scattergl",
          mode: "markers",
          name: tab.collection ?? "Vectors",
          x: boundedCoords.map((c) => c[0]),
          y: boundedCoords.map((c) => c[1]),
          ...(plotDims === 3 ? { z: boundedCoords.map((c) => c[2]) } : {}),
          text: hoverTexts,
          customdata: boundedRecords.map((_, i) => i),
          hoverinfo: "text",
          marker: {
            size: markerSize,
            color: numericColors ?? "#14B8A6",
            colorscale: allNumeric ? "Teal" : undefined,
            showscale: allNumeric,
            opacity: markerOpacity,
          },
        });
      }

      setLegendEntries(nextLegend);
      if (nextLegend.length === 0) {
        setLegendOpen(false);
      }

      const layout: Record<string, unknown> = {
        paper_bgcolor: bgCanvas,
        plot_bgcolor: bgCanvas,
        font: { color: textColor, size: 11 },
        margin: { l: 28, r: 20, t: 18, b: 28 },
        showlegend: false,
        xaxis: { gridcolor: gridColor, zerolinecolor: gridColor, title: "Dim 1" },
        yaxis: { gridcolor: gridColor, zerolinecolor: gridColor, title: "Dim 2" },
        scene: {
          xaxis: { gridcolor: gridColor, title: "Dim 1" },
          yaxis: { gridcolor: gridColor, title: "Dim 2" },
          zaxis: { gridcolor: gridColor, title: "Dim 3" },
        },
        hovermode: "closest",
      };

      void Plotly.react(container, traces, layout, {
        responsive: true,
        displaylogo: false,
      })
        .then((el: PlotlyHTMLElement) => {
          if (cancelled) return;
          setRenderError(null);
          el.removeAllListeners?.("plotly_click");
          el.on("plotly_click", (evt) => {
            const pt = evt.points?.[0];
            const idx =
              typeof pt?.customdata === "number"
                ? pt.customdata
                : pt?.pointIndex ?? pt?.pointNumber;
            if (typeof idx === "number" && boundedRecords[idx]) {
              updateTab(tab.id, {
                selectedRecord: boundedRecords[idx],
                drawerOpen: true,
              });
            }
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : String(err);
          debugLog.error("visualizer", "Plotly WebGL render failed", msg);
          setRenderError(`Chart render error: ${msg}`);
        });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      debugLog.error("visualizer", "Failed to prepare scatter plot traces", msg);
      setRenderError(`Plot build error: ${msg}`);
    }

    return () => {
      cancelled = true;
    };
  }, [plotData, colorField, resolvedTheme, tab.id, tab.collection, updateTab]);

  React.useEffect(() => {
    const container = plotRef.current;
    return () => {
      requestIdRef.current += 1;
      if (container) {
        try {
          Plotly.purge(container);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Controls Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent">
              <ScatterChart className="h-3 w-3" />
              Embedding Visualizer
            </Badge>
            <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
              {tab.collection}
            </span>
            {projection && (
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {totalVectors != null && totalVectors > records.length
                  ? `${records.length.toLocaleString()} of ${totalVectors.toLocaleString()} pts`
                  : `${records.length.toLocaleString()} pts`}{" "}
                · {projection.elapsed_ms} ms
                {projection.explained_variance.length > 0 &&
                  ` · var ${(
                    projection.explained_variance.reduce((a, b) => a + b, 0) *
                    100
                  ).toFixed(1)}%`}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
              <button
                type="button"
                title="PCA — fast linear projection preserving global variance"
                onClick={() => setMethod("pca")}
                className={cn(
                  "rounded-md px-2 py-0.5 font-medium cursor-pointer",
                  method === "pca"
                    ? "bg-[var(--accent-primary)] text-slate-950 font-semibold"
                    : "text-[var(--text-secondary)]",
                )}
              >
                PCA
              </button>
              <button
                type="button"
                title="UMAP — non-linear projection that separates local semantic clusters"
                onClick={() => setMethod("umap")}
                className={cn(
                  "rounded-md px-2 py-0.5 font-medium cursor-pointer",
                  method === "umap"
                    ? "bg-[var(--accent-ai)] text-white"
                    : "text-[var(--text-secondary)]",
                )}
              >
                UMAP
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
              <button
                type="button"
                title="Flat 2D scatter plot"
                onClick={() => setDims(2)}
                className={cn(
                  "rounded-md px-2 py-0.5 font-mono cursor-pointer",
                  dims === 2
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold"
                    : "text-[var(--text-muted)]",
                )}
              >
                2D
              </button>
              <button
                type="button"
                title="Interactive 3D scatter plot (drag to rotate)"
                onClick={() => setDims(3)}
                className={cn(
                  "rounded-md px-2 py-0.5 font-mono cursor-pointer",
                  dims === 3
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold"
                    : "text-[var(--text-muted)]",
                )}
              >
                3D
              </button>
            </div>

            <div
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5"
              title="Adjust sample size and click Apply"
            >
              <input
                type="range"
                aria-label="Sample size slider"
                min={sliderMin}
                max={sliderMax}
                step={sliderStep}
                value={Math.min(sliderMax, Math.max(sliderMin, draftSampleSize))}
                onChange={(e) => setDraftSampleSize(Number(e.target.value))}
                className="h-1.5 w-24 cursor-pointer accent-[var(--accent-primary)]"
              />
              <input
                type="number"
                aria-label="Sample size"
                min={10}
                max={MAX_SAMPLE_POINTS}
                value={draftSampleSize}
                onChange={(e) => setDraftSampleSize(Number(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    applySampleSize();
                  }
                }}
                className="h-6 w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 text-right font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                pts
              </span>
              <button
                type="button"
                disabled={loading || !sampleDirty}
                onClick={() => applySampleSize()}
                className={cn(
                  "rounded px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-45",
                  sampleDirty
                    ? "bg-[var(--accent-primary)] font-semibold text-slate-950 hover:opacity-90"
                    : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
                )}
              >
                Apply
              </button>
              <button
                type="button"
                disabled={loading || sampleSize === sliderMax}
                onClick={() => applySampleSize(sliderMax)}
                title={
                  totalVectors != null && totalVectors <= MAX_SAMPLE_POINTS
                    ? `Load all ${totalVectors.toLocaleString()} vectors`
                    : `Load max ${MAX_SAMPLE_POINTS.toLocaleString()} vectors`
                }
                className="rounded px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer disabled:pointer-events-none disabled:opacity-40"
              >
                {totalVectors != null && totalVectors <= MAX_SAMPLE_POINTS
                  ? "All"
                  : "5k"}
              </button>
            </div>

            <select
              value={colorField}
              onChange={(e) => {
                const next = e.target.value;
                setColorField(next);
                setLegendOpen(Boolean(next));
              }}
              className="h-7 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              title="Color points by metadata field"
            >
              <option value="">Color: Uniform</option>
              {payloadKeys.map((k) => (
                <option key={k} value={k}>
                  Color: {k}
                </option>
              ))}
            </select>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => void computeMap()}
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Recompute
            </Button>
          </div>
        </div>

        {/* Usage Summary & Collapsible Guide */}
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-4 py-1.5 text-[11px] text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0 text-[var(--accent-secondary)]" />
              <span>
                Projects high-dimensional embeddings into 2D/3D space so
                semantically similar records cluster together. Click any point
                to inspect its metadata or find neighbors.
              </span>
            </span>
            <button
              type="button"
              onClick={() => setGuideOpen((v) => !v)}
              aria-expanded={guideOpen}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <span>{guideOpen ? "Hide Guide" : "What is this for?"}</span>
              {guideOpen ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          </div>

          {guideOpen && (
            <div className="mt-2 grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] pt-2 md:grid-cols-3">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  Why use 2D/3D?
                </div>
                <p className="mt-0.5 leading-relaxed text-[var(--text-muted)]">
                  Quickly spot topic clusters, duplicate chunks, outliers, or
                  mislabeled records without reading raw vector arrays.
                </p>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  PCA vs. UMAP
                </div>
                <p className="mt-0.5 leading-relaxed text-[var(--text-muted)]">
                  <strong className="text-[var(--text-secondary)]">PCA</strong>{" "}
                  is instant and preserves global spread.{" "}
                  <strong className="text-[var(--text-secondary)]">UMAP</strong>{" "}
                  separates tighter local clusters (best under 2k points).
                </p>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  How to explore
                </div>
                <p className="mt-0.5 leading-relaxed text-[var(--text-muted)]">
                  Pick a metadata field in{" "}
                  <strong className="text-[var(--text-secondary)]">Color</strong>{" "}
                  to verify if categories group cleanly, drag to rotate in 3D,
                  and click any dot to inspect or search similar.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Pre-Apply Advisory for Heavy UMAP Sample Sizes */}
        {method === "umap" && draftSampleSize > 2_000 && sampleDirty && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--status-warning)]/30 bg-[var(--status-warning)]/10 px-4 py-1.5 text-[11px] text-[var(--text-primary)]">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
              UMAP on {draftSampleSize.toLocaleString()} points may take a few
              seconds. PCA is much faster for large samples.
            </span>
            <button
              type="button"
              onClick={() => setMethod("pca")}
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              Switch to PCA
            </button>
          </div>
        )}

        {/* Plot Canvas */}
        <div className="relative min-h-0 flex-1 bg-[var(--bg-canvas)]">
          <div ref={plotRef} className="h-full w-full" />

          {/* Floating Collapsible Legend (keeps 100% of 2D/3D canvas unobstructed) */}
          {legendEntries.length > 0 && !renderError && (
            <div className="absolute top-3 left-3 z-20 flex flex-col items-start gap-1.5">
              <button
                type="button"
                onClick={() => setLegendOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)]/95 px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] shadow-md backdrop-blur-sm hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <List className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                <span>
                  Legend ({legendEntries.length})
                </span>
              </button>

              {legendOpen && (
                <div className="ui-popover-in max-h-56 w-56 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)]/85 p-2 text-[11px] shadow-xl backdrop-blur-sm">
                  <div className="mb-1.5 flex items-center justify-between border-b border-[var(--border-subtle)] pb-1">
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      {colorField}
                    </span>
                    <button
                      type="button"
                      onClick={() => setLegendOpen(false)}
                      aria-label="Close legend"
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {legendEntries.map((entry) => (
                      <div
                        key={entry.label}
                        className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-[var(--bg-surface)]"
                        title={entry.label}
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: entry.color }}
                        />
                        <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                          {entry.label}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                          {entry.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {renderError && !loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-[var(--bg-canvas)]/90 p-6">
              <div className="w-full max-w-md rounded-xl border border-[var(--status-error)]/40 bg-[var(--bg-surface)] p-4 text-xs shadow-xl">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-error)]" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Unable to render 2D/3D graph
                    </div>
                    <p className="mt-1 break-words text-[11px] text-[var(--text-secondary)]">
                      {renderError}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void computeMap()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </Button>
                </div>
              </div>
            </div>
          )}

          {loading && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[var(--bg-canvas)]/60">
              <div className="flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2 text-xs text-[var(--text-primary)] shadow-xl">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
                Computing {method.toUpperCase()} {dims}D projection in Rust...
              </div>
            </div>
          )}
        </div>
      </div>

      {tab.drawerOpen && (
        <MetadataDrawer
          record={tab.selectedRecord}
          positionLabel={
            selectedIndex >= 0
              ? `${selectedIndex + 1} / ${records.length}`
              : undefined
          }
          hasPrev={selectedIndex > 0}
          hasNext={selectedIndex >= 0 && selectedIndex < records.length - 1}
          onPrev={() => {
            if (selectedIndex > 0) {
              updateTab(tab.id, { selectedRecord: records[selectedIndex - 1] });
            }
          }}
          onNext={() => {
            if (selectedIndex >= 0 && selectedIndex < records.length - 1) {
              updateTab(tab.id, { selectedRecord: records[selectedIndex + 1] });
            }
          }}
          onClose={() => updateTab(tab.id, { drawerOpen: false })}
          onFindSimilar={(rec) => {
            if (!tab.target || !tab.collection) return;
            openSearchTab(
              tab.connectionKey,
              tab.target,
              tab.collection,
              tab.collection,
              rec,
            );
          }}
          onSave={async (updated) => {
            if (!tab.target || !tab.collection) return;
            await upsertRecords(tab.target, tab.collection, [updated]);
            updateTab(tab.id, { selectedRecord: updated });
          }}
          onDelete={async (id) => {
            if (!tab.target || !tab.collection) return;
            await deleteRecords(tab.target, tab.collection, [id]);
            updateTab(tab.id, { drawerOpen: false, selectedRecord: null });
            void computeMap();
          }}
        />
      )}
    </div>
  );
}

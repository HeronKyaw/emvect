import * as React from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Download,
  FileText,
  Filter,
  FolderOpen,
  Loader2,
  Minimize2,
  Sparkles,
  Square,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { isTauriRuntime } from "@/ipc/system";
import {
  cancelDocumentIngest,
  cancelDocumentPreview,
  exportRecords,
  exportSearchResults,
  importRecords,
  ingestDocuments,
  previewDocumentChunks,
  type ChunkStrategy,
  type DocumentChunkPreview,
  type IngestScanProgressEvent,
  type TransferFormat,
} from "@/ipc/transfer";
import { debugLog } from "@/lib/debugLog";
import { estimateEtaSeconds, formatBytes, formatEta } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTabsStore } from "@/stores/useTabsStore";
import { useTransferStore } from "@/stores/useTransferStore";
import type { ConnectionTarget, VectorRecord } from "@/types/explorer";

export type ImportExportMode = "import" | "export" | "documents";

export function ImportExportModal({
  open,
  onOpenChange,
  connectionKey = null,
  target,
  collection,
  searchRecords,
  readOnly = false,
  initialMode,
  lockMode = false,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionKey?: string | null;
  target: ConnectionTarget | null;
  collection: string | null;
  searchRecords?: VectorRecord[] | null;
  readOnly?: boolean;
  initialMode?: ImportExportMode;
  lockMode?: boolean;
  onImported?: (
    connectionKey: string | null,
    target: ConnectionTarget | null,
    collection: string | null,
  ) => void;
}) {
  const embeddingProfiles = useTabsStore((s) => s.embeddingProfiles);
  const activeJob = useTransferStore((s) => s.activeJob);
  const startJob = useTransferStore((s) => s.startJob);
  const clearJob = useTransferStore((s) => s.clearJob);

  const [mode, setMode] = React.useState<ImportExportMode>(
    searchRecords || readOnly ? "export" : (initialMode ?? "import"),
  );
  const [format, setFormat] = React.useState<TransferFormat>("jsonl");
  const [filePath, setFilePath] = React.useState("");
  const [idField, setIdField] = React.useState("id");
  const [vectorField, setVectorField] = React.useState("vector");
  const [textField, setTextField] = React.useState("document");
  const [embeddingProfileId, setEmbeddingProfileId] = React.useState("");
  const [includeVectors, setIncludeVectors] = React.useState(true);
  const [exportLimit, setExportLimit] = React.useState(5000);

  // Document ingestion state
  const [docPaths, setDocPaths] = React.useState<string[]>([]);
  const [chunkStrategy, setChunkStrategy] =
    React.useState<ChunkStrategy>("markdown_headers");
  const [chunkSize, setChunkSize] = React.useState(800);
  const [chunkOverlap, setChunkOverlap] = React.useState(120);
  const [maxFileSizeMb, setMaxFileSizeMb] = React.useState(2);
  const [excludeDirsText, setExcludeDirsText] = React.useState("");
  const [showScanFilters, setShowScanFilters] = React.useState(false);
  const [docProfileId, setDocProfileId] = React.useState("");
  const [chunkPreview, setChunkPreview] =
    React.useState<DocumentChunkPreview | null>(null);
  const [previewing, setPreviewing] = React.useState(false);
  const [scanProgress, setScanProgress] =
    React.useState<IngestScanProgressEvent | null>(null);
  const [cancellingIngest, setCancellingIngest] = React.useState(false);
  const wasOpenRef = React.useRef(false);
  const previewReqIdRef = React.useRef(0);

  const parsedExcludeDirs = React.useMemo(
    () =>
      excludeDirsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    [excludeDirsText],
  );

  const busy = activeJob !== null;
  const progress = activeJob?.progress ?? null;
  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.max(0, (progress.processed / progress.total) * 100))
      : null;
  const progressEta =
    activeJob && progress && progress.total > 0
      ? formatEta(
          estimateEtaSeconds(
            progress.processed,
            progress.total,
            activeJob.startedAt,
          ),
        )
      : null;

  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    if (useTransferStore.getState().activeJob) {
      const job = useTransferStore.getState().activeJob!;
      setMode(job.kind);
      return;
    }
    setMode(
      searchRecords || readOnly ? "export" : (initialMode ?? "import"),
    );
    setFilePath("");
    setDocPaths([]);
    setChunkPreview(null);
    setDocProfileId(embeddingProfiles[0]?.id ?? "");
  }, [open, searchRecords, readOnly, initialMode, embeddingProfiles]);

  React.useEffect(() => {
    if (open && !docProfileId && embeddingProfiles.length > 0) {
      setDocProfileId(embeddingProfiles[0].id);
    }
  }, [open, docProfileId, embeddingProfiles]);

  React.useEffect(() => {
    if (!open || !isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<IngestScanProgressEvent>("ingest-scan-progress", (evt) => {
      if (!disposed) {
        setScanProgress(evt.payload);
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [open]);

  const handleCancelScan = React.useCallback(() => {
    previewReqIdRef.current += 1;
    setPreviewing(false);
    setScanProgress(null);
    if (isTauriRuntime()) {
      void cancelDocumentPreview().catch(() => {});
    }
  }, []);

  const handleDialogOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen && previewing) {
        handleCancelScan();
      }
      if (open && !nextOpen && useTransferStore.getState().activeJob) {
        toast.info(
          "Running in background",
          "Track live progress from the activity button in the top bar.",
        );
      }
      onOpenChange(nextOpen);
    },
    [open, onOpenChange, previewing, handleCancelScan],
  );

  const refreshChunkPreview = React.useCallback(
    async (
      paths: string[],
      strategy: ChunkStrategy,
      size: number,
      overlap: number,
      maxMb: number,
      excludeDirs: string[],
    ) => {
      if (paths.length === 0 || !isTauriRuntime()) {
        setChunkPreview(null);
        setScanProgress(null);
        return;
      }
      const reqId = ++previewReqIdRef.current;
      setPreviewing(true);
      setScanProgress(null);
      try {
        const res = await previewDocumentChunks(paths, {
          strategy,
          chunk_size: Math.max(64, size),
          chunk_overlap: Math.max(0, overlap),
          max_file_bytes: Math.max(0, Math.round(maxMb * 1024 * 1024)),
          exclude_dirs: excludeDirs,
        });
        if (reqId === previewReqIdRef.current) {
          setChunkPreview(res);
        }
      } catch (err: unknown) {
        if (reqId !== previewReqIdRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg !== "Scan cancelled") {
          debugLog.error("ingest", "Chunk preview failed", msg);
          toast.error("Chunk preview failed", msg);
        }
      } finally {
        if (reqId === previewReqIdRef.current) {
          setPreviewing(false);
          setScanProgress(null);
        }
      }
    },
    [],
  );

  React.useEffect(() => {
    if (mode !== "documents" || docPaths.length === 0) return;
    const t = window.setTimeout(() => {
      void refreshChunkPreview(
        docPaths,
        chunkStrategy,
        chunkSize,
        chunkOverlap,
        maxFileSizeMb,
        parsedExcludeDirs,
      );
    }, 400);
    return () => window.clearTimeout(t);
  }, [
    mode,
    docPaths,
    chunkStrategy,
    chunkSize,
    chunkOverlap,
    maxFileSizeMb,
    parsedExcludeDirs,
    refreshChunkPreview,
  ]);

  const handleBrowsePath = async () => {
    if (!isTauriRuntime()) return;
    try {
      if (mode === "import") {
        const picked = await openDialog({
          multiple: false,
          filters: [
            { name: "Data Files", extensions: ["jsonl", "ndjson", "json", "csv"] },
          ],
        });
        if (typeof picked === "string") {
          setFilePath(picked);
          if (picked.toLowerCase().endsWith(".csv")) setFormat("csv");
          else if (picked.toLowerCase().endsWith(".jsonl")) setFormat("jsonl");
        }
      } else {
        const picked = await saveDialog({
          defaultPath: `${collection ?? "records"}.${format}`,
          filters: [
            {
              name: format === "csv" ? "CSV File" : "JSONL File",
              extensions: [format],
            },
          ],
        });
        if (picked) setFilePath(picked);
      }
    } catch (err: unknown) {
      toast.error(
        "File picker failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const handlePickDocFiles = async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await openDialog({
        multiple: true,
        filters: [{ name: "Documents", extensions: ["md", "txt"] }],
      });
      if (Array.isArray(picked) && picked.length > 0) {
        setDocPaths((prev) => Array.from(new Set([...prev, ...picked])));
      } else if (typeof picked === "string") {
        setDocPaths((prev) => Array.from(new Set([...prev, picked])));
      }
    } catch (err: unknown) {
      toast.error(
        "File picker failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const handlePickDocFolder = async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await openDialog({ directory: true, multiple: false });
      if (typeof picked === "string") {
        setDocPaths((prev) => Array.from(new Set([...prev, picked])));
      }
    } catch (err: unknown) {
      toast.error(
        "Folder picker failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    if (mode === "documents") {
      if (!target || !collection || docPaths.length === 0 || !docProfileId) {
        toast.error("Select at least one file/folder and an embedding profile");
        return;
      }
      const jobConnKey = connectionKey;
      const jobTarget = target;
      const jobCollection = collection;
      const jobId = startJob({
        kind: "documents",
        connectionKey: jobConnKey,
        target: jobTarget,
        collection: jobCollection,
        readOnly,
      });
      setCancellingIngest(false);
      try {
        const res = await ingestDocuments(
          jobTarget,
          jobCollection,
          docPaths,
          {
            strategy: chunkStrategy,
            chunk_size: Math.max(64, chunkSize),
            chunk_overlap: Math.max(0, chunkOverlap),
            max_file_bytes: Math.max(0, Math.round(maxFileSizeMb * 1024 * 1024)),
            exclude_dirs: parsedExcludeDirs,
          },
          docProfileId,
        );
        if (res.cancelled) {
          toast.info(
            "Document ingestion cancelled",
            `Ingested ${res.chunks_ingested} chunk(s) from ${res.files_processed} file(s) before stopping.`,
          );
        } else {
          const notes: string[] = [];
          if (res.failed > 0) notes.push(`${res.failed} failed`);
          if (res.skipped_files && res.skipped_files > 0) {
            notes.push(`${res.skipped_files} skipped`);
          }
          toast.success(
            `Ingested ${res.chunks_ingested} chunk(s) from ${res.files_processed} file(s)`,
            notes.length > 0 ? notes.join(" · ") : undefined,
          );
        }
        onImported?.(jobConnKey, jobTarget, jobCollection);
        clearJob(jobId);
        onOpenChange(false);
      } catch (err: unknown) {
        clearJob(jobId);
        const msg = err instanceof Error ? err.message : String(err);
        debugLog.error("ingest", "Document ingestion failed", msg);
        toast.error("Document ingestion failed", msg);
      } finally {
        setCancellingIngest(false);
      }
      return;
    }

    if (!filePath.trim()) return;
    const jobConnKey = connectionKey;
    const jobTarget = target;
    const jobCollection = collection ?? "records";
    const jobId = startJob({
      kind: mode,
      connectionKey: jobConnKey,
      target: jobTarget,
      collection: jobCollection,
      readOnly,
    });
    try {
      if (mode === "import") {
        if (!jobTarget || !collection) return;
        const res = await importRecords(
          jobTarget,
          collection,
          filePath.trim(),
          format,
          {
            id_field: idField.trim() || null,
            vector_field: vectorField.trim() || null,
            text_field: textField.trim() || null,
            embedding_profile_id: embeddingProfileId || null,
          },
        );
        toast.success(
          `Imported ${res.imported} record(s)`,
          res.failed > 0 ? `${res.failed} failed` : undefined,
        );
        onImported?.(jobConnKey, jobTarget, collection);
        clearJob(jobId);
        onOpenChange(false);
      } else if (searchRecords) {
        const res = await exportSearchResults(
          searchRecords,
          filePath.trim(),
          format,
          includeVectors,
        );
        toast.success(`Exported ${res.exported} search results`);
        clearJob(jobId);
        onOpenChange(false);
      } else if (jobTarget && collection) {
        const res = await exportRecords(
          jobTarget,
          collection,
          filePath.trim(),
          format,
          includeVectors,
          exportLimit,
          null,
        );
        toast.success(`Exported ${res.exported} record(s) to ${res.dest_path}`);
        clearJob(jobId);
        onOpenChange(false);
      }
    } catch (err: unknown) {
      clearJob(jobId);
      toast.error(
        `${mode === "import" ? "Import" : "Export"} failed`,
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const targetColLabel = collection ?? activeJob?.collection ?? "";
  const dialogTitle = searchRecords
    ? "Export Search Results"
    : lockMode
      ? mode === "documents"
        ? `Ingest Documents · ${targetColLabel}`
        : mode === "export"
          ? `Export Records · ${targetColLabel}`
          : `Import Records · ${targetColLabel}`
      : `Import / Export · ${targetColLabel}`;

  const dialogDescription = searchRecords
    ? "Save the current search hits to a JSONL or CSV file."
    : lockMode
      ? mode === "documents"
        ? "Chunk and embed Markdown or plain-text files and folders directly into this collection."
        : mode === "export"
          ? "Export records from this collection as a JSONL or CSV snapshot."
          : "Batch import vector records from a JSONL or CSV file into this collection."
      : "Batch import JSONL/CSV records, chunk & embed Markdown/Text documents, or export snapshots.";

  return (
    <Dialog
      open={open}
      onOpenChange={handleDialogOpenChange}
      title={dialogTitle}
      description={dialogDescription}
      maxWidthClass={mode === "documents" ? "w-[min(92vw,680px)]" : "w-[540px]"}
    >
      <form onSubmit={(e) => void handleExecute(e)} className="space-y-4">
        {!searchRecords && !lockMode && (
          <div className="inline-flex flex-wrap rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5 text-xs">
            <button
              type="button"
              disabled={readOnly}
              title={readOnly ? "Disabled in Read-Only mode" : undefined}
              onClick={() => setMode("import")}
              className={cn(
                "flex items-center gap-1.5 rounded px-3 py-1 font-medium cursor-pointer disabled:pointer-events-none disabled:opacity-45",
                mode === "import"
                  ? "bg-[var(--accent-primary)] text-slate-950 font-semibold"
                  : "text-[var(--text-secondary)]",
              )}
            >
              <Upload className="h-3.5 w-3.5" />
              Import
            </button>
            <button
              type="button"
              onClick={() => setMode("export")}
              className={cn(
                "flex items-center gap-1.5 rounded px-3 py-1 font-medium cursor-pointer",
                mode === "export"
                  ? "bg-[var(--accent-primary)] text-slate-950 font-semibold"
                  : "text-[var(--text-secondary)]",
              )}
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </button>
            <button
              type="button"
              disabled={readOnly}
              title={readOnly ? "Disabled in Read-Only mode" : undefined}
              onClick={() => setMode("documents")}
              className={cn(
                "flex items-center gap-1.5 rounded px-3 py-1 font-medium cursor-pointer disabled:pointer-events-none disabled:opacity-45",
                mode === "documents"
                  ? "bg-[var(--accent-ai)] text-white font-semibold"
                  : "text-[var(--text-secondary)]",
              )}
            >
              <FileText className="h-3.5 w-3.5" />
              Documents (.md / .txt)
            </button>
          </div>
        )}

        {mode === "documents" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handlePickDocFiles()}
              >
                <FileText className="h-3.5 w-3.5" />
                Add .md / .txt Files
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handlePickDocFolder()}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Add Folder
              </Button>
              {docPaths.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    handleCancelScan();
                    setDocPaths([]);
                    setChunkPreview(null);
                  }}
                  className="text-[11px] text-[var(--status-error)] hover:underline cursor-pointer"
                >
                  Clear ({docPaths.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowScanFilters((v) => !v)}
                className="ml-auto inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Filter className="h-3 w-3" />
                Scan Filters
              </button>
            </div>

            {showScanFilters && (
              <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:grid-cols-[140px_1fr]">
                <div>
                  <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                    Max File Size (MB)
                  </label>
                  <input
                    type="number"
                    min={0.1}
                    max={100}
                    step={0.5}
                    value={maxFileSizeMb}
                    onChange={(e) =>
                      setMaxFileSizeMb(Math.max(0.1, Number(e.target.value) || 2))
                    }
                    className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                    Exclude Extra Folders (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={excludeDirsText}
                    onChange={(e) => setExcludeDirsText(e.target.value)}
                    placeholder="e.g. archive, fixtures, generated"
                    className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-xs text-[var(--text-primary)]"
                  />
                </div>
              </div>
            )}

            {docPaths.length > 0 && (
              <div className="flex flex-wrap gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                {docPaths.map((p) => (
                  <span
                    key={p}
                    className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                  >
                    <span className="truncate max-w-[260px]" title={p}>
                      {p}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDocPaths((prev) => prev.filter((item) => item !== p))
                      }
                      className="text-[var(--text-muted)] hover:text-[var(--status-error)] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                  Chunking Strategy
                </label>
                <select
                  value={chunkStrategy}
                  onChange={(e) =>
                    setChunkStrategy(e.target.value as ChunkStrategy)
                  }
                  className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="markdown_headers">Markdown Headers</option>
                  <option value="recursive">Recursive Character</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                  Chunk Size (chars)
                </label>
                <input
                  type="number"
                  min={64}
                  max={16000}
                  value={chunkSize}
                  onChange={(e) => setChunkSize(Number(e.target.value))}
                  className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                  Overlap (chars)
                </label>
                <input
                  type="number"
                  min={0}
                  max={4000}
                  value={chunkOverlap}
                  onChange={(e) => setChunkOverlap(Number(e.target.value))}
                  className="h-8 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Embedding Profile <span className="text-[var(--status-error)]">*</span>
              </label>
              <select
                value={docProfileId}
                onChange={(e) => setDocProfileId(e.target.value)}
                className="h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
              >
                {embeddingProfiles.length === 0 ? (
                  <option value="">No embedding profiles configured</option>
                ) : (
                  embeddingProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.model_name})
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Large Folder Advisory */}
            {chunkPreview &&
              !previewing &&
              (chunkPreview.total_files > 200 ||
                (chunkPreview.total_bytes ?? 0) > 10 * 1024 * 1024 ||
                chunkPreview.total_chunks > 2000 ||
                chunkPreview.scan_truncated) && (
                <div className="flex items-start gap-2.5 rounded-lg border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-3 text-[11px] text-[var(--text-primary)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-semibold">
                      Large directory detected ({chunkPreview.total_files.toLocaleString()} docs
                      {chunkPreview.total_bytes
                        ? ` · ${formatBytes(chunkPreview.total_bytes)}`
                        : ""}
                      )
                    </div>
                    <p className="text-[var(--text-secondary)]">
                      Estimated{" "}
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        {chunkPreview.is_estimated ? "~" : ""}
                        {chunkPreview.total_chunks.toLocaleString()} chunks
                      </span>{" "}
                      will be embedded. For faster results and lower API/CPU usage,
                      consider selecting a specific{" "}
                      <code className="font-mono">docs/</code> subfolder or adding
                      exclusions in Scan Filters.
                      {chunkPreview.scan_truncated
                        ? " (Preview scan capped at 50,000 files.)"
                        : ""}
                    </p>
                  </div>
                </div>
              )}

            {/* Live Chunk Preview */}
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  Chunk Preview
                </span>
                {previewing ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                      <Loader2 className="h-3 w-3 animate-spin text-[var(--accent-primary)]" />
                      {scanProgress
                        ? `${scanProgress.phase === "chunking" ? "Sampling" : "Scanning"}... ${scanProgress.dirs_scanned.toLocaleString()} dirs · ${scanProgress.files_found.toLocaleString()} docs (${formatBytes(scanProgress.total_bytes)})`
                        : "Scanning folders..."}
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelScan}
                      className="rounded border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2 py-0.5 text-[10px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/20 cursor-pointer"
                    >
                      Cancel Scan
                    </button>
                  </div>
                ) : chunkPreview ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="default" className="font-mono text-[10px]">
                      {chunkPreview.total_files.toLocaleString()} file(s)
                    </Badge>
                    <Badge variant="accent" className="font-mono text-[10px]">
                      {chunkPreview.is_estimated ? "~" : ""}
                      {chunkPreview.total_chunks.toLocaleString()} chunks
                    </Badge>
                    <Badge variant="ai" className="font-mono text-[10px]">
                      Avg {chunkPreview.avg_chunk_length} chars
                    </Badge>
                    {((chunkPreview.skipped_oversized ?? 0) > 0 ||
                      (chunkPreview.skipped_unreadable ?? 0) > 0) && (
                      <Badge variant="default" className="font-mono text-[10px]">
                        Skipped{" "}
                        {(chunkPreview.skipped_oversized ?? 0) +
                          (chunkPreview.skipped_unreadable ?? 0)}
                      </Badge>
                    )}
                  </div>
                ) : null}
              </div>

              <div className="max-h-48 space-y-2 overflow-y-auto">
                {!chunkPreview || chunkPreview.chunks.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-[var(--text-muted)]">
                    Select `.md` or `.txt` files or a directory to preview chunks.
                  </div>
                ) : (
                  chunkPreview.chunks.map((c, idx) => (
                    <div
                      key={`${c.source_file}:${c.chunk_index}:${idx}`}
                      className="space-y-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold text-[var(--accent-secondary)]">
                            {c.file_name} #{c.chunk_index + 1}
                          </span>
                          {c.heading && (
                            <Badge variant="ai" className="text-[9px]">
                              {c.heading}
                            </Badge>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          {c.char_count} chars
                        </span>
                      </div>
                      <p className="line-clamp-3 whitespace-pre-wrap text-[11px] text-[var(--text-secondary)]">
                        {c.text}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[120px_1fr]">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Format
                </label>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as TransferFormat)}
                  className="h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="jsonl">JSONL</option>
                  <option value="csv">CSV</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  {mode === "import" ? "Source File Path" : "Destination File Path"}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    placeholder={
                      typeof navigator !== "undefined" &&
                      !/Win/i.test(navigator.platform || navigator.userAgent)
                        ? `/path/to/records.${format}`
                        : `C:\\path\\to\\records.${format}`
                    }
                    className="h-8 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleBrowsePath()}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Browse
                  </Button>
                </div>
              </div>
            </div>

            {mode === "import" ? (
              <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                      ID Column
                    </label>
                    <input
                      type="text"
                      value={idField}
                      onChange={(e) => setIdField(e.target.value)}
                      className="h-7 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                      Vector Column
                    </label>
                    <input
                      type="text"
                      value={vectorField}
                      onChange={(e) => setVectorField(e.target.value)}
                      className="h-7 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--text-muted)]">
                      Text Column
                    </label>
                    <input
                      type="text"
                      value={textField}
                      onChange={(e) => setTextField(e.target.value)}
                      className="h-7 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-[11px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                    Auto-Embed Missing Vectors (Optional)
                  </label>
                  <select
                    value={embeddingProfileId}
                    onChange={(e) => setEmbeddingProfileId(e.target.value)}
                    className="h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
                  >
                    <option value="">None (use vector column in file)</option>
                    {embeddingProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.model_name})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeVectors}
                    onChange={(e) => setIncludeVectors(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--accent-primary)]"
                  />
                  <span>Include raw float vectors</span>
                </label>

                {!searchRecords && (
                  <label className="flex items-center gap-2">
                    <span className="text-[var(--text-secondary)]">Max rows:</span>
                    <input
                      type="number"
                      min={1}
                      max={50000}
                      value={exportLimit}
                      onChange={(e) => setExportLimit(Number(e.target.value))}
                      className="h-7 w-24 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-xs"
                    />
                  </label>
                )}
              </div>
            )}
          </>
        )}

        {busy && (
          <div className="space-y-1.5 rounded-lg border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-3 py-2.5 text-[11px] text-[var(--text-primary)]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-primary)]" />
                <span className="truncate">
                  {progress?.message ||
                    (activeJob?.kind === "documents"
                      ? `Chunking & embedding for ${activeJob.collection}...`
                      : activeJob?.kind === "import"
                        ? `Importing into ${activeJob.collection}...`
                        : `Exporting ${activeJob?.collection ?? "records"}...`)}
                </span>
              </span>
              {progress && progress.total > 0 && (
                <span className="shrink-0 font-mono text-[10px] text-[var(--accent-primary)]">
                  {progress.processed}/{progress.total}
                  {progressPercent != null
                    ? ` (${Math.round(progressPercent)}%)`
                    : ""}
                  {progressEta ? ` · ${progressEta}` : ""}
                </span>
              )}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
              <div
                className={cn(
                  "h-full rounded-full bg-[var(--accent-primary)] transition-all duration-150",
                  progressPercent == null && "w-1/3 animate-pulse",
                )}
                style={
                  progressPercent != null
                    ? { width: `${Math.max(4, progressPercent)}%` }
                    : undefined
                }
              />
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
          {busy && activeJob?.kind === "documents" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={cancellingIngest}
              onClick={() => {
                setCancellingIngest(true);
                void cancelDocumentIngest().catch(() => {});
              }}
              className="mr-auto border-[var(--status-error)]/40 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
            >
              <Square className="h-3 w-3" />
              {cancellingIngest ? "Stopping..." : "Stop Ingestion"}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => handleDialogOpenChange(false)}
          >
            {busy ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                Run in Background
              </>
            ) : (
              "Cancel"
            )}
          </Button>
          {mode === "documents" ? (
            <Button
              type="submit"
              size="sm"
              disabled={
                busy || readOnly || docPaths.length === 0 || !docProfileId
              }
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Embed &amp; Ingest
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={busy || !filePath.trim()}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {mode === "import" ? "Start Import" : "Export File"}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

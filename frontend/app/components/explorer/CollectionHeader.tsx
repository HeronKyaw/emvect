import * as React from "react";
import {
  ArrowLeft,
  ChevronDown,
  Code2,
  DatabaseZap,
  Download,
  FilePlus2,
  FileText,
  Layers,
  Lock,
  MoreHorizontal,
  Plus,
  Repeat2,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CollectionSchema } from "@/types/explorer";

export function CollectionHeader({
  connectionName,
  collectionName,
  schema,
  loading = false,
  readOnly = false,
  colSwitcherBtnRef,
  switcherOpen = false,
  onBackToDatabase,
  onToggleCollectionSwitcher,
  onAddRecord,
  onIngestDocuments,
  onImportFile,
  onExport,
  onOpenMigrate,
  onOpenIndexes,
  onOpenCode,
  onOpenLogs,
  onDeleteCollection,
}: {
  connectionName: string;
  collectionName: string;
  schema: CollectionSchema | null;
  loading?: boolean;
  readOnly?: boolean;
  colSwitcherBtnRef?: React.RefObject<HTMLButtonElement | null>;
  switcherOpen?: boolean;
  onBackToDatabase: () => void;
  onToggleCollectionSwitcher: () => void;
  onAddRecord: () => void;
  onIngestDocuments?: () => void;
  onImportFile?: () => void;
  onExport?: () => void;
  onOpenMigrate?: () => void;
  onOpenIndexes?: () => void;
  onOpenCode?: () => void;
  onOpenLogs?: () => void;
  onDeleteCollection: () => void;
}) {
  const [addMenuOpen, setAddMenuOpen] = React.useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = React.useState(false);

  React.useEffect(() => {
    if (!addMenuOpen && !moreMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-collection-header-menu]")) return;
      setAddMenuOpen(false);
      setMoreMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAddMenuOpen(false);
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [addMenuOpen, moreMenuOpen]);

  const displayName = schema?.name ?? collectionName;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {/* Left: Back to DB + Collection Switcher + Compact Schema Pills */}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 h-7 px-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          onClick={onBackToDatabase}
          title={`Back to ${connectionName}`}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span className="max-w-[180px] truncate">{connectionName}</span>
        </Button>

        <span className="text-xs text-[var(--border-strong)]">/</span>

        <button
          ref={colSwitcherBtnRef}
          type="button"
          onClick={onToggleCollectionSwitcher}
          aria-expanded={switcherOpen}
          title="Switch collection"
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer",
            switcherOpen && "explorer-switcher-trigger",
            switcherOpen
              ? "border-[var(--accent-primary)]/50 bg-[var(--bg-elevated)] text-[var(--accent-primary)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]",
          )}
        >
          <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
          <span className="max-w-[240px] truncate">{displayName}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        </button>

        {readOnly && (
          <Badge variant="warning" className="shrink-0 text-[10px]">
            <Lock className="h-2.5 w-2.5" />
            Read-Only
          </Badge>
        )}

        {schema ? (
          <div className="ml-1 hidden flex-wrap items-center gap-1.5 sm:flex">
            <Badge variant="accent" className="font-mono">
              {schema.vector_count.toLocaleString()} records
            </Badge>
            {schema.dimensions != null && (
              <Badge variant="default" className="font-mono">
                {schema.dimensions}d
              </Badge>
            )}
            {schema.distance_metric && (
              <Badge variant="default" className="uppercase">
                {schema.distance_metric}
              </Badge>
            )}
            {schema.index_type && (
              <Badge variant="default">{schema.index_type}</Badge>
            )}
            {schema.disk_bytes != null && schema.disk_bytes > 0 && (
              <Badge variant="default" className="font-mono">
                {formatBytes(schema.disk_bytes)}
              </Badge>
            )}
          </div>
        ) : loading ? (
          <div className="ml-1 hidden items-center gap-1.5 sm:flex">
            <span className="sr-only">Loading collection metadata</span>
            <span
              aria-hidden="true"
              className="inline-block h-[18px] w-20 animate-pulse rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
            />
            <span
              aria-hidden="true"
              className="inline-block h-[18px] w-12 animate-pulse rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
            />
          </div>
        ) : null}
      </div>

      {/* Right: + Add Data dropdown, Export, and More menu */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative" data-collection-header-menu>
          <Button
            type="button"
            size="sm"
            disabled={readOnly}
            aria-expanded={addMenuOpen}
            title={readOnly ? "Disabled in Read-Only mode" : "Add data to this collection"}
            onClick={() => {
              setAddMenuOpen((v) => !v);
              setMoreMenuOpen(false);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Data
            <ChevronDown className="h-3 w-3 opacity-80" />
          </Button>

          {addMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 z-30 mt-1.5 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 text-xs shadow-2xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAddMenuOpen(false);
                  onAddRecord();
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <FilePlus2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">
                    Add Single Record
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Insert or update one vector + metadata
                  </div>
                </div>
              </button>

              {onIngestDocuments && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onIngestDocuments();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-ai)]" />
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)]">
                      Ingest Documents
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Chunk & embed .md / .txt files or folders
                    </div>
                  </div>
                </button>
              )}

              {onImportFile && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onImportFile();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <Upload className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-secondary)]" />
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)]">
                      Import File
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Batch load JSONL or CSV records
                    </div>
                  </div>
                </button>
              )}
            </div>
          )}
        </div>

        {onExport && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onExport}
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </Button>
        )}

        <div className="relative" data-collection-header-menu>
          <Button
            type="button"
            variant={moreMenuOpen ? "secondary" : "ghost"}
            size="icon"
            title="Collection actions"
            aria-label="Collection actions"
            aria-expanded={moreMenuOpen}
            onClick={() => {
              setMoreMenuOpen((v) => !v);
              setAddMenuOpen(false);
            }}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>

          {moreMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 z-30 mt-1.5 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 text-xs shadow-2xl"
            >
              {onOpenMigrate && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenMigrate();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <Repeat2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  Migrate Collection
                </button>
              )}

              {onOpenIndexes && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenIndexes();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <DatabaseZap className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  Manage Indexes
                </button>
              )}

              {onOpenCode && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenCode();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <Code2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  Connection Code
                </button>
              )}

              {onOpenLogs && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenLogs();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <Terminal className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  View DB Logs
                </button>
              )}

              <div className="my-1 border-t border-[var(--border-subtle)]" />

              <button
                type="button"
                role="menuitem"
                disabled={readOnly}
                onClick={() => {
                  setMoreMenuOpen(false);
                  onDeleteCollection();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--status-error)] hover:bg-[var(--status-error)]/10 cursor-pointer disabled:pointer-events-none disabled:opacity-45"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Collection
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

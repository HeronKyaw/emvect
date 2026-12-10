import * as React from "react";
import { Code2, Filter, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FilterCondition, FilterSpec } from "@/types/explorer";

function parseConditionValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed !== "" && !Number.isNaN(Number(trimmed))) {
    return Number(trimmed);
  }
  return raw;
}

function toValueArray(val: unknown): unknown[] {
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    return val
      .split(",")
      .map((s) => parseConditionValue(s.trim()))
      .filter((s) => s !== "");
  }
  return val === "" || val == null ? [] : [val];
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function visualToRawJson(
  logic: "and" | "or",
  conditions: FilterCondition[],
  engineType?: string,
): unknown {
  const valid = conditions.filter((c) => c.field.trim() !== "");
  if (valid.length === 0) return {};

  const engine = (engineType ?? "").toLowerCase();

  if (engine === "qdrant") {
    const clauses = valid.map((c) => {
      const key = c.field.trim();
      switch (c.op) {
        case "neq":
          return { must_not: [{ key, match: { value: c.value } }] };
        case "in":
          return { key, match: { any: toValueArray(c.value) } };
        case "contains":
          return { key, match: { text: String(c.value ?? "") } };
        case "gt":
        case "gte":
        case "lt":
        case "lte":
          return { key, range: { [c.op]: Number(c.value) } };
        default:
          return { key, match: { value: c.value } };
      }
    });
    return { [logic === "or" ? "should" : "must"]: clauses };
  }

  if (engine === "elasticsearch" || engine === "opensearch") {
    const clauses = valid.map((c) => {
      const field = c.field.trim();
      switch (c.op) {
        case "neq":
          return { bool: { must_not: [{ term: { [field]: c.value } }] } };
        case "in":
          return { terms: { [field]: toValueArray(c.value) } };
        case "contains":
          return { match: { [field]: c.value } };
        case "gt":
        case "gte":
        case "lt":
        case "lte":
          return { range: { [field]: { [c.op]: c.value } } };
        default:
          return { term: { [field]: c.value } };
      }
    });
    return { bool: { [logic === "or" ? "should" : "must"]: clauses } };
  }

  if (
    engine === "lancedb" ||
    engine === "sqlite_vec" ||
    engine === "duckdb" ||
    engine === "pgvector" ||
    engine === "mariadb"
  ) {
    const flat: Record<string, unknown> = {};
    for (const c of valid) {
      flat[c.field.trim()] = c.value;
    }
    return flat;
  }

  // Default: Chroma / Pinecone MongoDB-style operators
  const clauses = valid.map((c) => {
    const field = c.field.trim();
    switch (c.op) {
      case "neq":
        return { [field]: { $ne: c.value } };
      case "in":
        return { [field]: { $in: toValueArray(c.value) } };
      case "gt":
        return { [field]: { $gt: c.value } };
      case "gte":
        return { [field]: { $gte: c.value } };
      case "lt":
        return { [field]: { $lt: c.value } };
      case "lte":
        return { [field]: { $lte: c.value } };
      default:
        return { [field]: { $eq: c.value } };
    }
  });
  if (clauses.length === 1) return clauses[0];
  return { [logic === "or" ? "$or" : "$and"]: clauses };
}

const MONGO_OP_MAP: Record<string, FilterCondition["op"]> = {
  $eq: "eq",
  $ne: "neq",
  $in: "in",
  $gt: "gt",
  $gte: "gte",
  $lt: "lt",
  $lte: "lte",
};

function parseMongoClause(clause: unknown): FilterCondition[] | null {
  if (!isPlainObject(clause)) return null;
  const entries = Object.entries(clause);
  if (entries.length === 0) return [];
  const out: FilterCondition[] = [];
  for (const [field, val] of entries) {
    if (field.startsWith("$")) return null;
    if (isPlainObject(val)) {
      const opEntries = Object.entries(val);
      if (opEntries.length === 0) return null;
      for (const [opKey, opVal] of opEntries) {
        const mapped = MONGO_OP_MAP[opKey];
        if (!mapped) return null;
        out.push({
          field,
          op: mapped,
          value: mapped === "in" && Array.isArray(opVal) ? opVal.join(", ") : opVal,
        });
      }
    } else if (
      typeof val === "string" ||
      typeof val === "number" ||
      typeof val === "boolean"
    ) {
      out.push({ field, op: "eq", value: val });
    } else {
      return null;
    }
  }
  return out;
}

function parseQdrantClause(clause: unknown): FilterCondition | null {
  if (!isPlainObject(clause)) return null;
  if (
    Array.isArray(clause.must_not) &&
    clause.must_not.length === 1 &&
    isPlainObject(clause.must_not[0])
  ) {
    const inner = clause.must_not[0];
    if (
      typeof inner.key === "string" &&
      isPlainObject(inner.match) &&
      "value" in inner.match
    ) {
      return { field: inner.key, op: "neq", value: inner.match.value };
    }
  }
  if (typeof clause.key !== "string") return null;
  if (isPlainObject(clause.match)) {
    if ("value" in clause.match) {
      return { field: clause.key, op: "eq", value: clause.match.value };
    }
    if (Array.isArray(clause.match.any)) {
      return {
        field: clause.key,
        op: "in",
        value: clause.match.any.join(", "),
      };
    }
    if (typeof clause.match.text === "string") {
      return { field: clause.key, op: "contains", value: clause.match.text };
    }
  }
  if (isPlainObject(clause.range)) {
    for (const op of ["gt", "gte", "lt", "lte"] as const) {
      if (op in clause.range) {
        return { field: clause.key, op, value: clause.range[op] };
      }
    }
  }
  return null;
}

function parseEsClause(clause: unknown): FilterCondition | null {
  if (!isPlainObject(clause)) return null;
  if (isPlainObject(clause.term)) {
    const [entry] = Object.entries(clause.term);
    if (entry) return { field: entry[0], op: "eq", value: entry[1] };
  }
  if (isPlainObject(clause.terms)) {
    const [entry] = Object.entries(clause.terms);
    if (entry && Array.isArray(entry[1])) {
      return { field: entry[0], op: "in", value: entry[1].join(", ") };
    }
  }
  if (isPlainObject(clause.match)) {
    const [entry] = Object.entries(clause.match);
    if (entry) return { field: entry[0], op: "contains", value: entry[1] };
  }
  if (isPlainObject(clause.range)) {
    const [entry] = Object.entries(clause.range);
    if (entry && isPlainObject(entry[1])) {
      for (const op of ["gt", "gte", "lt", "lte"] as const) {
        if (op in entry[1]) {
          return { field: entry[0], op, value: entry[1][op] };
        }
      }
    }
  }
  if (
    isPlainObject(clause.bool) &&
    Array.isArray(clause.bool.must_not) &&
    clause.bool.must_not.length === 1 &&
    isPlainObject(clause.bool.must_not[0]) &&
    isPlainObject(clause.bool.must_not[0].term)
  ) {
    const [entry] = Object.entries(clause.bool.must_not[0].term);
    if (entry) return { field: entry[0], op: "neq", value: entry[1] };
  }
  return null;
}

export function rawJsonToVisual(
  json: unknown,
): { logic: "and" | "or"; conditions: FilterCondition[] } | null {
  if (json == null) return { logic: "and", conditions: [] };
  if (!isPlainObject(json)) return null;
  const keys = Object.keys(json);
  if (keys.length === 0) return { logic: "and", conditions: [] };

  // Chroma / Pinecone $and / $or
  if (keys.length === 1 && (keys[0] === "$and" || keys[0] === "$or")) {
    const arr = json[keys[0]];
    if (!Array.isArray(arr)) return null;
    const conditions: FilterCondition[] = [];
    for (const item of arr) {
      const parsed = parseMongoClause(item);
      if (!parsed) return null;
      conditions.push(...parsed);
    }
    return { logic: keys[0] === "$or" ? "or" : "and", conditions };
  }

  // Qdrant must / should
  if (keys.length === 1 && (keys[0] === "must" || keys[0] === "should")) {
    const arr = json[keys[0]];
    if (!Array.isArray(arr)) return null;
    const conditions: FilterCondition[] = [];
    for (const item of arr) {
      const parsed = parseQdrantClause(item);
      if (!parsed) return null;
      conditions.push(parsed);
    }
    return { logic: keys[0] === "should" ? "or" : "and", conditions };
  }

  // Elasticsearch / OpenSearch bool.must / bool.should
  if (keys.length === 1 && keys[0] === "bool" && isPlainObject(json.bool)) {
    const boolKeys = Object.keys(json.bool);
    if (
      boolKeys.length === 1 &&
      (boolKeys[0] === "must" || boolKeys[0] === "should")
    ) {
      const arr = json.bool[boolKeys[0]];
      if (!Array.isArray(arr)) return null;
      const conditions: FilterCondition[] = [];
      for (const item of arr) {
        const parsed = parseEsClause(item);
        if (!parsed) return null;
        conditions.push(parsed);
      }
      return { logic: boolKeys[0] === "should" ? "or" : "and", conditions };
    }
    return null;
  }

  // Flat KV or single/multi-field Mongo operator object
  const parsed = parseMongoClause(json);
  if (parsed) {
    return { logic: "and", conditions: parsed };
  }
  return null;
}

export function FilterBuilder({
  value,
  onChange,
  onApply,
  engineType,
}: {
  value: FilterSpec | null;
  onChange: (next: FilterSpec | null) => void;
  onApply?: () => void;
  engineType?: string;
}) {
  const isRaw = value?.mode === "raw_json";
  const [rawText, setRawText] = React.useState(
    value?.mode === "raw_json" ? JSON.stringify(value.json, null, 2) : "{}",
  );
  const [rawError, setRawError] = React.useState<string | null>(null);
  const [modeNote, setModeNote] = React.useState<string | null>(null);
  const lastVisualRef = React.useRef<{
    logic: "and" | "or";
    conditions: FilterCondition[];
  }>({
    logic: value?.mode === "visual" ? value.logic : "and",
    conditions: value?.mode === "visual" ? value.conditions : [],
  });
  const lastRawTextRef = React.useRef<string>(
    value?.mode === "raw_json" ? JSON.stringify(value.json, null, 2) : "{}",
  );

  React.useEffect(() => {
    if (value?.mode === "visual") {
      lastVisualRef.current = {
        logic: value.logic,
        conditions: value.conditions,
      };
    }
    if (value?.mode === "raw_json") {
      const next = JSON.stringify(value.json ?? {}, null, 2);
      lastRawTextRef.current = next;
      setRawText((prev) => {
        try {
          if (JSON.stringify(JSON.parse(prev || "{}"), null, 2) === next) {
            return prev;
          }
        } catch {
          // Replace invalid local draft when restored externally
        }
        return next;
      });
      setRawError(null);
    }
  }, [value]);

  const visualLogic = value?.mode === "visual" ? value.logic : "and";
  const conditions: FilterCondition[] =
    value?.mode === "visual" ? value.conditions : [];

  const handleToggleMode = () => {
    setModeNote(null);
    if (isRaw) {
      lastRawTextRef.current = rawText;
      let parsedJson: unknown = value?.json ?? {};
      let jsonValid = true;
      try {
        parsedJson = JSON.parse(rawText || "{}");
      } catch {
        jsonValid = false;
      }

      const converted = jsonValid ? rawJsonToVisual(parsedJson) : null;
      setRawError(null);
      if (converted) {
        lastVisualRef.current = converted;
        onChange({
          mode: "visual",
          logic: converted.logic,
          conditions: converted.conditions,
        });
      } else {
        setModeNote(
          "Complex or invalid Raw JSON could not be mapped to Visual Mode — restored previous visual filters.",
        );
        onChange({
          mode: "visual",
          logic: lastVisualRef.current.logic,
          conditions: lastVisualRef.current.conditions,
        });
      }
    } else {
      lastVisualRef.current = { logic: visualLogic, conditions };
      const hasVisualConditions = conditions.some((c) => c.field.trim() !== "");
      if (hasVisualConditions) {
        const converted = visualToRawJson(visualLogic, conditions, engineType);
        const pretty = JSON.stringify(converted, null, 2);
        lastRawTextRef.current = pretty;
        setRawText(pretty);
        setRawError(null);
        onChange({ mode: "raw_json", json: converted });
      } else {
        const restoredText = lastRawTextRef.current || "{}";
        setRawText(restoredText);
        try {
          const parsed = JSON.parse(restoredText);
          setRawError(null);
          onChange({ mode: "raw_json", json: parsed });
        } catch (err: unknown) {
          setRawError(err instanceof Error ? err.message : "Invalid JSON");
          onChange({ mode: "raw_json", json: {} });
        }
      }
    }
  };

  const addCondition = () => {
    setModeNote(null);
    onChange({
      mode: "visual",
      logic: visualLogic,
      conditions: [
        ...conditions,
        { field: "", op: "eq", value: "" },
      ],
    });
  };

  const updateCondition = (idx: number, patch: Partial<FilterCondition>) => {
    setModeNote(null);
    const next = conditions.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    onChange({ mode: "visual", logic: visualLogic, conditions: next });
  };

  const removeCondition = (idx: number) => {
    setModeNote(null);
    const next = conditions.filter((_, i) => i !== idx);
    onChange(
      next.length > 0
        ? { mode: "visual", logic: visualLogic, conditions: next }
        : null,
    );
  };

  const handleRawChange = (text: string) => {
    setRawText(text);
    try {
      const parsed = JSON.parse(text || "{}");
      setRawError(null);
      onChange({ mode: "raw_json", json: parsed });
    } catch (err: unknown) {
      setRawError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--text-secondary)]">
          <Filter className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <span>Filters</span>
          {!isRaw && conditions.length > 0 && (
            <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-primary)]">
              {conditions.length}
            </span>
          )}
          {!isRaw && conditions.length > 1 && (
            <select
              value={visualLogic}
              onChange={(e) =>
                onChange({
                  mode: "visual",
                  logic: e.target.value as "and" | "or",
                  conditions,
                })
              }
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[var(--text-primary)]"
            >
              <option value="and">AND</option>
              <option value="or">OR</option>
            </select>
          )}
        </div>

        <div className="flex items-center gap-1">
          {!isRaw && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[10px]"
              onClick={addCondition}
            >
              <Plus className="h-3 w-3" />
              Condition
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={handleToggleMode}
          >
            <Code2 className="h-3 w-3" />
            {isRaw ? "Visual Mode" : "Raw JSON"}
          </Button>
          {onApply && (
            <Button
              type="button"
              size="sm"
              className="h-6 px-2.5 text-[10px]"
              disabled={Boolean(rawError)}
              onClick={onApply}
            >
              Apply
            </Button>
          )}
        </div>
      </div>

      {isRaw ? (
        <div className="mt-2 space-y-1">
          <textarea
            rows={2}
            value={rawText}
            onChange={(e) => handleRawChange(e.target.value)}
            placeholder='{"must":[{"key":"topic","match":{"value":"rust"}}]}'
            className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-2 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
          {rawError && (
            <p className="text-[10px] text-[var(--status-error)]">{rawError}</p>
          )}
        </div>
      ) : conditions.length > 0 ? (
        <div className="mt-2 space-y-1.5">
          {conditions.map((cond, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                value={cond.field}
                onChange={(e) =>
                  updateCondition(idx, { field: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && onApply && !rawError) {
                    e.preventDefault();
                    onApply();
                  }
                }}
                placeholder="field (e.g. category)"
                className="h-7 w-36 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none"
              />
              <select
                value={cond.op}
                onChange={(e) =>
                  updateCondition(idx, {
                    op: e.target.value as FilterCondition["op"],
                  })
                }
                className="h-7 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 text-[11px] text-[var(--text-primary)] focus:outline-none"
              >
                <option value="eq">equals</option>
                <option value="neq">not equals</option>
                <option value="in">in (comma list)</option>
                <option value="contains">contains</option>
                <option value="gt">&gt;</option>
                <option value="gte">&gt;=</option>
                <option value="lt">&lt;</option>
                <option value="lte">&lt;=</option>
              </select>
              <input
                type="text"
                value={
                  typeof cond.value === "string"
                    ? cond.value
                    : JSON.stringify(cond.value ?? "")
                }
                onChange={(e) =>
                  updateCondition(idx, {
                    value: parseConditionValue(e.target.value),
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && onApply && !rawError) {
                    e.preventDefault();
                    onApply();
                  }
                }}
                placeholder="value"
                className="h-7 flex-1 min-w-[120px] rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => removeCondition(idx)}
                className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--status-error)] cursor-pointer"
                aria-label="Remove condition"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {modeNote && (
        <p className="text-[10px] text-[var(--text-muted)]">{modeNote}</p>
      )}
    </div>
  );
}

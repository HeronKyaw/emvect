import { appendDebugLog } from "@/ipc/system";
import type { DebugLogEntry, DebugLogLevel } from "@/types/system";

const MAX_LOCAL_LOGS = 500;
const localBuffer: DebugLogEntry[] = [];
let globalHandlersInstalled = false;

function record(
  level: DebugLogLevel,
  source: string,
  message: string,
  details?: string,
) {
  const entry: DebugLogEntry = {
    timestamp_ms: Date.now(),
    level,
    source,
    message,
    details: details && details.trim().length > 0 ? details : null,
  };

  localBuffer.unshift(entry);
  if (localBuffer.length > MAX_LOCAL_LOGS) {
    localBuffer.length = MAX_LOCAL_LOGS;
  }

  void appendDebugLog(level, source, message, entry.details);
}

export const debugLog = {
  debug: (source: string, message: string, details?: string) =>
    record("debug", source, message, details),
  info: (source: string, message: string, details?: string) =>
    record("info", source, message, details),
  warn: (source: string, message: string, details?: string) =>
    record("warn", source, message, details),
  error: (source: string, message: string, details?: string) =>
    record("error", source, message, details),
  getLocalEntries: (): DebugLogEntry[] => [...localBuffer],
  clearLocalEntries: () => {
    localBuffer.length = 0;
  },
};

export function installGlobalErrorLogging(
  onFatalNotification?: (title: string, description: string) => void,
): void {
  if (typeof window === "undefined" || globalHandlersInstalled) return;
  globalHandlersInstalled = true;

  window.addEventListener("error", (evt) => {
    const msg = evt.message || "Unhandled runtime error";
    const stack =
      evt.error instanceof Error && evt.error.stack
        ? evt.error.stack
        : evt.filename
          ? `${evt.filename}:${evt.lineno}:${evt.colno}`
          : undefined;
    debugLog.error("window", msg, stack);
  });

  window.addEventListener("unhandledrejection", (evt) => {
    const reason = evt.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === "string"
          ? reason
          : "Unhandled promise rejection";
    const stack = reason instanceof Error ? reason.stack : undefined;
    debugLog.error("promise", msg, stack);
    onFatalNotification?.("Unexpected background error", msg);
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(1)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${bytes} B`;
}

export function formatRamMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

export function formatUptime(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "0s";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatLogTime(timestampMs: number): string {
  if (!timestampMs) return "--:--:--";
  const d = new Date(timestampMs);
  return d.toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatEta(remainingSeconds: number | null): string | null {
  if (
    remainingSeconds === null ||
    !Number.isFinite(remainingSeconds) ||
    remainingSeconds < 0
  ) {
    return null;
  }
  const secs = Math.max(1, Math.round(remainingSeconds));
  if (secs < 60) return `~${secs}s left`;
  const mins = Math.floor(secs / 60);
  const remS = secs % 60;
  if (mins < 60) {
    return remS > 0 ? `~${mins}m ${remS}s left` : `~${mins}m left`;
  }
  const hours = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM > 0 ? `~${hours}h ${remM}m left` : `~${hours}h left`;
}

export function estimateEtaSeconds(
  done: number,
  total: number,
  startedAtMs: number,
  startDone = 0,
  nowMs = Date.now(),
): number | null {
  if (total <= 0 || done >= total) return null;
  const progressed = done - startDone;
  const elapsedSec = (nowMs - startedAtMs) / 1000;
  if (progressed <= 0 || elapsedSec < 0.5) return null;
  const rate = progressed / elapsedSec;
  if (rate <= 0) return null;
  return (total - done) / rate;
}

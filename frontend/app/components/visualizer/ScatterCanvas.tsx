import * as React from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { VectorRecord } from "@/types/explorer";

export interface AxisBounds {
  midX: number;
  midY: number;
  midZ: number;
  halfSpan: number;
}

export interface PreparedScatterData {
  count: number;
  dims: 2 | 3;
  /** Normalized coordinates in [-1, 1], length = count */
  xs: Float32Array;
  ys: Float32Array;
  zs: Float32Array;
  /** Real projection bounds used to map [-1, 1] back to mathematical axis values */
  bounds: AxisBounds;
  /** Per-point hex/rgb color string */
  colors: string[];
  /** Per-point opacity */
  alphas: Float32Array;
  /** Optional numeric scale bounds for colorbar */
  numericScale: { field: string; min: number; max: number } | null;
}

interface CameraState {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
}

const DEFAULT_CAMERA_3D: CameraState = {
  yaw: 0.68,
  pitch: 0.44,
  zoom: 1,
  panX: 0,
  panY: 0,
};

const DEFAULT_CAMERA_2D: CameraState = {
  yaw: 0,
  pitch: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
};

/** Computes clean human-readable mathematical tick values for an axis range. */
function computeNiceTicks(min: number, max: number, targetCount = 5): number[] {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 1e-12) return [min];
  const rawStep = span / Math.max(2, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1.5 ? 1 : norm <= 3 ? 2 : norm <= 7 ? 5 : 10;
  const step = niceNorm * mag;
  const start = Math.ceil((min - 1e-9) / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-6; v += step) {
    ticks.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    if (ticks.length > 16) break;
  }
  return ticks;
}

function formatTick(val: number): string {
  if (Math.abs(val) < 1e-9) return "0";
  const abs = Math.abs(val);
  if (abs >= 1000 || abs < 0.01) return val.toExponential(1);
  if (Number.isInteger(val)) return String(val);
  if (abs >= 10) return val.toFixed(1).replace(/\.0$/, "");
  return val.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Lightweight, zero-dependency HTML5 Canvas 2D/3D scientific scatter renderer.
 * Recreates Plotly's mathematical 3D back-face grid walls, numeric tick labels,
 * hover spike drop-lines, and 2D pan/zoom coordinate grid without the ~4.5 MB
 * Plotly bundle or ~300 MB WebGL gl3d RAM overhead.
 */
export function ScatterCanvas({
  data,
  records,
  colorField,
  selectedIndex,
  resolvedTheme,
  onSelectIndex,
}: {
  data: PreparedScatterData | null;
  records: VectorRecord[];
  colorField: string;
  selectedIndex: number;
  resolvedTheme: "dark" | "light";
  onSelectIndex: (index: number) => void;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  const cameraRef = React.useRef<CameraState>(
    data?.dims === 2 ? { ...DEFAULT_CAMERA_2D } : { ...DEFAULT_CAMERA_3D },
  );
  const sizeRef = React.useRef({ width: 0, height: 0, dpr: 1 });
  const rafRef = React.useRef<number | null>(null);

  const projRef = React.useRef<{
    sx: Float32Array;
    sy: Float32Array;
    sr: Float32Array;
    depth: Float32Array;
    order: Int32Array;
  }>({
    sx: new Float32Array(0),
    sy: new Float32Array(0),
    sr: new Float32Array(0),
    depth: new Float32Array(0),
    order: new Int32Array(0),
  });

  const dragRef = React.useRef<{
    active: boolean;
    mode: "orbit" | "pan";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({
    active: false,
    mode: "orbit",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
  });

  const [hovered, setHovered] = React.useState<{
    index: number;
    x: number;
    y: number;
  } | null>(null);
  const hoveredIdxRef = React.useRef<number>(-1);

  const prevDimsRef = React.useRef<2 | 3 | null>(null);
  React.useEffect(() => {
    if (!data) return;
    if (prevDimsRef.current !== data.dims) {
      prevDimsRef.current = data.dims;
      cameraRef.current =
        data.dims === 2 ? { ...DEFAULT_CAMERA_2D } : { ...DEFAULT_CAMERA_3D };
    }
    if (projRef.current.sx.length !== data.count) {
      const order = new Int32Array(data.count);
      for (let i = 0; i < data.count; i++) order[i] = i;
      projRef.current = {
        sx: new Float32Array(data.count),
        sy: new Float32Array(data.count),
        sr: new Float32Array(data.count),
        depth: new Float32Array(data.count),
        order,
      };
    }
    hoveredIdxRef.current = -1;
    setHovered(null);
  }, [data]);

  const drawNow = React.useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { width, height, dpr } = sizeRef.current;
    if (width <= 0 || height <= 0) return;

    const isDark = resolvedTheme === "dark";
    const bgCanvas = isDark ? "#090C12" : "#F8FAFC";
    const wallFill = isDark
      ? "rgba(30, 41, 59, 0.24)"
      : "rgba(226, 232, 240, 0.45)";
    const gridColor = isDark ? "#1E293B" : "#CBD5E1";
    const zeroColor = isDark ? "#334155" : "#94A3B8";
    const borderEdge = isDark ? "#334155" : "#94A3B8";
    const textColor = isDark ? "#94A3B8" : "#475569";
    const titleColor = isDark ? "#CBD5E1" : "#334155";
    const spikeColor = isDark
      ? "rgba(226, 232, 240, 0.55)"
      : "rgba(15, 23, 42, 0.45)";
    const highlightRing = isDark ? "#F8FAFC" : "#0F172A";
    const dotStroke = isDark
      ? "rgba(9, 12, 18, 0.45)"
      : "rgba(255, 255, 255, 0.55)";

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = bgCanvas;
    ctx.fillRect(0, 0, width, height);

    if (!data || data.count === 0) {
      ctx.restore();
      return;
    }

    const cam = cameraRef.current;
    const { midX, midY, midZ, halfSpan } = data.bounds;
    const isDense = data.count > 1_500;
    const baseRadius =
      data.dims === 3 ? (isDense ? 2.5 : 3.6) : isDense ? 3.0 : 4.4;
    const { sx, sy, sr, depth, order } = projRef.current;
    const hIdx = hoveredIdxRef.current;

    if (data.dims === 2) {
      // Plotly-style 2D plot area with numeric ticks along left & bottom margins
      const padL = 56;
      const padR = 24;
      const padT = 20;
      const padB = 42;
      const plotW = Math.max(40, width - padL - padR);
      const plotH = Math.max(40, height - padT - padB);
      const cx = padL + plotW * 0.5 + cam.panX;
      const cy = padT + plotH * 0.5 + cam.panY;
      const scale = Math.min(plotW, plotH) * 0.44 * cam.zoom;

      // Visible real-world coordinate bounds
      const normMinX = (padL - cx) / scale;
      const normMaxX = (padL + plotW - cx) / scale;
      const normMaxY = (cy - padT) / scale;
      const normMinY = (cy - (padT + plotH)) / scale;

      const realMinX = midX + normMinX * halfSpan;
      const realMaxX = midX + normMaxX * halfSpan;
      const realMinY = midY + normMinY * halfSpan;
      const realMaxY = midY + normMaxY * halfSpan;

      const xTicks = computeNiceTicks(
        realMinX,
        realMaxX,
        Math.max(4, Math.floor(plotW / 100)),
      );
      const yTicks = computeNiceTicks(
        realMinY,
        realMaxY,
        Math.max(4, Math.floor(plotH / 75)),
      );

      // Clip inside plot area for gridlines + points
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, plotW, plotH);
      ctx.clip();

      // Gridlines
      ctx.lineWidth = 1;
      for (const tx of xTicks) {
        const px = cx + ((tx - midX) / halfSpan) * scale;
        ctx.strokeStyle = Math.abs(tx) < 1e-9 ? zeroColor : gridColor;
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, padT + plotH);
        ctx.stroke();
      }
      for (const ty of yTicks) {
        const py = cy - ((ty - midY) / halfSpan) * scale;
        ctx.strokeStyle = Math.abs(ty) < 1e-9 ? zeroColor : gridColor;
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();
      }

      // Project & draw 2D points
      for (let i = 0; i < data.count; i++) {
        const px = cx + data.xs[i] * scale;
        const py = cy - data.ys[i] * scale;
        sx[i] = px;
        sy[i] = py;
        sr[i] = baseRadius;
        if (
          px < padL - 10 ||
          px > padL + plotW + 10 ||
          py < padT - 10 ||
          py > padT + plotH + 10
        ) {
          continue;
        }
        ctx.globalAlpha = data.alphas[i];
        ctx.fillStyle = data.colors[i];
        ctx.beginPath();
        ctx.arc(px, py, baseRadius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Hover spike lines to X and Y axes
      if (hIdx >= 0 && hIdx < data.count) {
        const hx = sx[hIdx];
        const hy = sy[hIdx];
        ctx.save();
        ctx.strokeStyle = spikeColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(padL, hy);
        ctx.lineTo(hx, hy);
        ctx.moveTo(hx, padT + plotH);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.restore();
      }

      // Selected & hovered highlight rings
      if (selectedIndex >= 0 && selectedIndex < data.count) {
        ctx.strokeStyle = highlightRing;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(
          sx[selectedIndex],
          sy[selectedIndex],
          sr[selectedIndex] + 3.5,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
      if (hIdx >= 0 && hIdx < data.count && hIdx !== selectedIndex) {
        ctx.strokeStyle = highlightRing;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx[hIdx], sy[hIdx], sr[hIdx] + 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore(); // end plot clip

      // Plot frame border
      ctx.strokeStyle = borderEdge;
      ctx.lineWidth = 1;
      ctx.strokeRect(padL, padT, plotW, plotH);

      // Tick labels
      ctx.fillStyle = textColor;
      ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (const tx of xTicks) {
        const px = cx + ((tx - midX) / halfSpan) * scale;
        if (px < padL + 8 || px > padL + plotW - 8) continue;
        ctx.fillText(formatTick(tx), px, padT + plotH + 6);
      }

      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const ty of yTicks) {
        const py = cy - ((ty - midY) / halfSpan) * scale;
        if (py < padT + 6 || py > padT + plotH - 6) continue;
        ctx.fillText(formatTick(ty), padL - 8, py);
      }

      // Axis titles
      ctx.fillStyle = titleColor;
      ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText("Dim 1", padL + plotW * 0.5, height - 6);

      ctx.save();
      ctx.translate(14, padT + plotH * 0.5);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("Dim 2", 0, 0);
      ctx.restore();
    } else {
      // Plotly-style 3D Scene: adaptive 3 back-face grid planes + numeric ticks + hover spikes
      const cx = width * 0.5 + cam.panX;
      const cy = height * 0.5 + cam.panY;
      const scale = Math.min(width, height) * 0.34 * cam.zoom;

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);
      const fov = 4.2;

      const project3D = (x: number, y: number, z: number) => {
        const x1 = x * cosY - z * sinY;
        const z1 = x * sinY + z * cosY;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const persp = fov / (fov + z2 + 2.0);
        return {
          px: cx + x1 * scale * persp,
          py: cy - y2 * scale * persp,
          z: z2,
          persp,
        };
      };

      // Determine which 3 walls of [-1, 1]^3 are in the back (largest depth z2)
      const backX = project3D(1, 0, 0).z >= project3D(-1, 0, 0).z ? 1 : -1;
      const backY = project3D(0, 1, 0).z >= project3D(0, -1, 0).z ? 1 : -1;
      const backZ = project3D(0, 0, 1).z >= project3D(0, 0, -1).z ? 1 : -1;

      const xTicks = computeNiceTicks(midX - halfSpan, midX + halfSpan, 4);
      const yTicks = computeNiceTicks(midY - halfSpan, midY + halfSpan, 4);
      const zTicks = computeNiceTicks(midZ - halfSpan, midZ + halfSpan, 4);
      const normX = xTicks.map((v) => (v - midX) / halfSpan);
      const normY = yTicks.map((v) => (v - midY) / halfSpan);
      const normZ = zTicks.map((v) => (v - midZ) / halfSpan);

      const fillQuad = (
        p0: { px: number; py: number },
        p1: { px: number; py: number },
        p2: { px: number; py: number },
        p3: { px: number; py: number },
      ) => {
        ctx.fillStyle = wallFill;
        ctx.beginPath();
        ctx.moveTo(p0.px, p0.py);
        ctx.lineTo(p1.px, p1.py);
        ctx.lineTo(p2.px, p2.py);
        ctx.lineTo(p3.px, p3.py);
        ctx.closePath();
        ctx.fill();
      };

      const drawSeg = (
        a: { px: number; py: number },
        b: { px: number; py: number },
      ) => {
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
      };

      // 1) Draw subtle translucent back-face walls (forms the 3D coordinate room/box)
      // Back-Z wall (XY plane at z = backZ)
      fillQuad(
        project3D(-1, -1, backZ),
        project3D(1, -1, backZ),
        project3D(1, 1, backZ),
        project3D(-1, 1, backZ),
      );
      // Back-X wall (YZ plane at x = backX)
      fillQuad(
        project3D(backX, -1, -1),
        project3D(backX, 1, -1),
        project3D(backX, 1, 1),
        project3D(backX, -1, 1),
      );
      // Back-Y wall (XZ floor/ceiling at y = backY)
      fillQuad(
        project3D(-1, backY, -1),
        project3D(1, backY, -1),
        project3D(1, backY, 1),
        project3D(-1, backY, 1),
      );

      // 2) Draw mathematical gridlines across all 3 back walls
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const nx of normX) {
        drawSeg(project3D(nx, -1, backZ), project3D(nx, 1, backZ));
        drawSeg(project3D(nx, backY, -1), project3D(nx, backY, 1));
      }
      for (const ny of normY) {
        drawSeg(project3D(-1, ny, backZ), project3D(1, ny, backZ));
        drawSeg(project3D(backX, ny, -1), project3D(backX, ny, 1));
      }
      for (const nz of normZ) {
        drawSeg(project3D(backX, -1, nz), project3D(backX, 1, nz));
        drawSeg(project3D(-1, backY, nz), project3D(1, backY, nz));
      }
      ctx.stroke();

      // 3) Draw solid outer frame edges of the 3 back walls
      ctx.strokeStyle = borderEdge;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      // 3 inner corner axes meeting at (backX, backY, backZ)
      drawSeg(project3D(-backX, backY, backZ), project3D(backX, backY, backZ));
      drawSeg(project3D(backX, -backY, backZ), project3D(backX, backY, backZ));
      drawSeg(project3D(backX, backY, -backZ), project3D(backX, backY, backZ));
      // 6 outer rim edges of the 3 back walls
      drawSeg(project3D(-backX, backY, -backZ), project3D(backX, backY, -backZ));
      drawSeg(project3D(-backX, backY, -backZ), project3D(-backX, backY, backZ));
      drawSeg(project3D(-backX, -backY, backZ), project3D(backX, -backY, backZ));
      drawSeg(project3D(-backX, -backY, backZ), project3D(-backX, backY, backZ));
      drawSeg(project3D(backX, -backY, -backZ), project3D(backX, -backY, backZ));
      drawSeg(project3D(backX, -backY, -backZ), project3D(backX, backY, -backZ));
      ctx.stroke();

      // 4) Draw numeric tick labels & axis titles along the 3 front-facing outer edges
      ctx.fillStyle = textColor;
      ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Dim 1 (X) along y = backY, z = -backZ
      for (let idx = 0; idx < xTicks.length; idx++) {
        const p = project3D(normX[idx], backY, -backZ * 1.14);
        ctx.fillText(formatTick(xTicks[idx]), p.px, p.py);
      }
      const xTitle = project3D(0, backY * 1.06, -backZ * 1.32);

      // Dim 3 (Z) along x = -backX, y = backY
      for (let idx = 0; idx < zTicks.length; idx++) {
        const p = project3D(-backX * 1.14, backY, normZ[idx]);
        ctx.fillText(formatTick(zTicks[idx]), p.px, p.py);
      }
      const zTitle = project3D(-backX * 1.32, backY * 1.06, 0);

      // Dim 2 (Y) along x = -backX, z = backZ
      for (let idx = 0; idx < yTicks.length; idx++) {
        const p = project3D(-backX * 1.14, normY[idx], backZ * 1.06);
        ctx.fillText(formatTick(yTicks[idx]), p.px, p.py);
      }
      const yTitle = project3D(-backX * 1.32, 0, backZ * 1.12);

      ctx.fillStyle = titleColor;
      ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText("Dim 1", xTitle.px, xTitle.py);
      ctx.fillText("Dim 2", yTitle.px, yTitle.py);
      ctx.fillText("Dim 3", zTitle.px, zTitle.py);

      // 5) Project all 3D points
      for (let i = 0; i < data.count; i++) {
        const x = data.xs[i];
        const y = data.ys[i];
        const z = data.zs[i];
        const x1 = x * cosY - z * sinY;
        const z1 = x * sinY + z * cosY;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const persp = fov / (fov + z2 + 2.0);
        sx[i] = cx + x1 * scale * persp;
        sy[i] = cy - y2 * scale * persp;
        sr[i] = Math.max(1.6, baseRadius * persp * 1.2);
        depth[i] = z2;
        order[i] = i;
      }

      // Draw hover projection spikes (drop lines to the 3 back walls) behind points
      if (hIdx >= 0 && hIdx < data.count) {
        const hx = data.xs[hIdx];
        const hy = data.ys[hIdx];
        const hz = data.zs[hIdx];
        const pPt = { px: sx[hIdx], py: sy[hIdx] };
        const pWallX = project3D(backX, hy, hz);
        const pWallY = project3D(hx, backY, hz);
        const pWallZ = project3D(hx, hy, backZ);

        ctx.save();
        ctx.strokeStyle = spikeColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        drawSeg(pPt, pWallX);
        drawSeg(pPt, pWallY);
        drawSeg(pPt, pWallZ);
        ctx.stroke();
        ctx.restore();
      }

      // Painter's algorithm: farthest first
      order.sort((a, b) => depth[b] - depth[a]);

      for (let k = 0; k < data.count; k++) {
        const i = order[k];
        const px = sx[i];
        const py = sy[i];
        if (px < -12 || px > width + 12 || py < -12 || py > height + 12) {
          continue;
        }
        const depthFade = Math.max(0.38, Math.min(1, 0.88 - depth[i] * 0.2));
        ctx.globalAlpha = data.alphas[i] * depthFade;
        ctx.fillStyle = data.colors[i];
        ctx.beginPath();
        ctx.arc(px, py, sr[i], 0, Math.PI * 2);
        ctx.fill();
        if (!isDense) {
          ctx.strokeStyle = dotStroke;
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // Selected & hovered highlight rings
      if (selectedIndex >= 0 && selectedIndex < data.count) {
        ctx.strokeStyle = highlightRing;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(
          sx[selectedIndex],
          sy[selectedIndex],
          sr[selectedIndex] + 3.5,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
      if (hIdx >= 0 && hIdx < data.count && hIdx !== selectedIndex) {
        ctx.strokeStyle = highlightRing;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx[hIdx], sy[hIdx], sr[hIdx] + 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.restore();
  }, [data, resolvedTheme, selectedIndex]);

  const scheduleDraw = React.useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawNow();
    });
  }, [drawNow]);

  React.useEffect(() => {
    scheduleDraw();
  }, [scheduleDraw]);

  React.useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(0, Math.floor(rect.width));
      const h = Math.max(0, Math.floor(rect.height));
      sizeRef.current = { width: w, height: h, dpr };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      scheduleDraw();
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    return () => {
      ro.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [scheduleDraw]);

  const hitTest = React.useCallback(
    (localX: number, localY: number): number => {
      if (!data || data.count === 0) return -1;
      const { sx, sy, sr, order } = projRef.current;
      let bestIdx = -1;
      let bestDistSq = Infinity;
      const maxHitR = 12;

      for (let k = data.count - 1; k >= 0; k--) {
        const i = data.dims === 3 ? order[k] : k;
        const dx = localX - sx[i];
        const dy = localY - sy[i];
        const distSq = dx * dx + dy * dy;
        const thresh = Math.max(maxHitR, sr[i] + 5);
        if (distSq <= thresh * thresh && distSq < bestDistSq) {
          bestDistSq = distSq;
          bestIdx = i;
        }
      }
      return bestIdx;
    },
    [data],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!data) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const isPan =
      data.dims === 2 || e.button === 2 || e.shiftKey || e.metaKey || e.ctrlKey;
    dragRef.current = {
      active: true,
      mode: isPan ? "pan" : "orbit",
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const rect = canvas.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      if (
        Math.abs(e.clientX - dragRef.current.startX) > 3 ||
        Math.abs(e.clientY - dragRef.current.startY) > 3
      ) {
        dragRef.current.moved = true;
      }

      if (dragRef.current.mode === "orbit") {
        cameraRef.current.yaw += dx * 0.008;
        cameraRef.current.pitch = Math.max(
          -Math.PI / 2 + 0.05,
          Math.min(Math.PI / 2 - 0.05, cameraRef.current.pitch + dy * 0.008),
        );
      } else {
        cameraRef.current.panX += dx;
        cameraRef.current.panY += dy;
      }

      if (hoveredIdxRef.current !== -1) {
        hoveredIdxRef.current = -1;
        setHovered(null);
      }
      scheduleDraw();
      return;
    }

    const idx = hitTest(localX, localY);
    if (idx !== hoveredIdxRef.current) {
      hoveredIdxRef.current = idx;
      scheduleDraw();
    }
    if (idx >= 0) {
      setHovered({ index: idx, x: localX, y: localY });
    } else {
      setHovered(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasDragging = dragRef.current.active;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (wasDragging && !wasMoved && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const idx = hitTest(e.clientX - rect.left, e.clientY - rect.top);
      if (idx >= 0) {
        onSelectIndex(idx);
      }
    }
  };

  const adjustZoom = (factor: number) => {
    if (!data) return;
    cameraRef.current.zoom = Math.max(
      0.35,
      Math.min(12, cameraRef.current.zoom * factor),
    );
    scheduleDraw();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!data) return;
    e.preventDefault();
    adjustZoom(e.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  const handleResetView = () => {
    if (!data) return;
    cameraRef.current =
      data.dims === 2 ? { ...DEFAULT_CAMERA_2D } : { ...DEFAULT_CAMERA_3D };
    scheduleDraw();
  };

  const hoveredRecord =
    hovered && hovered.index >= 0 && hovered.index < records.length
      ? records[hovered.index]
      : null;

  const hoveredCoords =
    hovered && data && hovered.index >= 0 && hovered.index < data.count
      ? {
          x: data.bounds.midX + data.xs[hovered.index] * data.bounds.halfSpan,
          y: data.bounds.midY + data.ys[hovered.index] * data.bounds.halfSpan,
          z: data.bounds.midZ + data.zs[hovered.index] * data.bounds.halfSpan,
        }
      : null;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          dragRef.current.active = false;
          if (hoveredIdxRef.current !== -1) {
            hoveredIdxRef.current = -1;
            setHovered(null);
            scheduleDraw();
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleWheel}
        onDoubleClick={handleResetView}
        className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
      />

      {/* Compact Plotly-Style Floating Modebar */}
      {data && data.count > 0 && (
        <div className="absolute right-3 bottom-3 z-20 flex items-center gap-1.5">
          <span className="hidden sm:inline-block rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/85 px-2 py-1 text-[10px] text-[var(--text-muted)] backdrop-blur-sm">
            {data.dims === 3
              ? "Drag to orbit · Shift+drag to pan · Scroll to zoom"
              : "Drag to pan · Scroll to zoom"}
          </span>
          <div className="inline-flex items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)]/95 p-0.5 shadow-sm backdrop-blur-sm">
            <button
              type="button"
              onClick={() => adjustZoom(1.22)}
              title="Zoom in"
              aria-label="Zoom in"
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => adjustZoom(1 / 1.22)}
              title="Zoom out"
              aria-label="Zoom out"
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              title="Reset camera view (or double-click canvas)"
              aria-label="Reset view"
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Numeric Color Scale Bar */}
      {data?.numericScale && (
        <div className="pointer-events-none absolute top-3 right-3 z-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/90 px-2.5 py-1.5 text-[10px] shadow-md backdrop-blur-sm">
          <div className="mb-1 font-medium text-[var(--text-secondary)]">
            {data.numericScale.field}
          </div>
          <div className="h-2 w-28 rounded-full bg-gradient-to-r from-[#0F766E] via-[#14B8A6] to-[#99F6E4]" />
          <div className="mt-0.5 flex justify-between font-mono text-[9px] text-[var(--text-muted)]">
            <span>{data.numericScale.min.toFixed(2)}</span>
            <span>{data.numericScale.max.toFixed(2)}</span>
          </div>
        </div>
      )}

      {/* Hover Tooltip with Real Coordinates */}
      {hovered && hoveredRecord && (
        <div
          className="pointer-events-none absolute z-30 max-w-[260px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)]/95 px-2.5 py-1.5 text-[11px] shadow-xl backdrop-blur-sm"
          style={{
            left: Math.min(
              Math.max(8, hovered.x + 14),
              Math.max(8, sizeRef.current.width - 270),
            ),
            top: Math.min(
              Math.max(8, hovered.y + 14),
              Math.max(8, sizeRef.current.height - 110),
            ),
          }}
        >
          <div className="truncate font-mono font-semibold text-[var(--text-primary)]">
            {hoveredRecord.id}
          </div>
          {hoveredCoords && (
            <div className="font-mono text-[9px] text-[var(--text-muted)]">
              ({formatTick(hoveredCoords.x)}, {formatTick(hoveredCoords.y)}
              {data?.dims === 3 ? `, ${formatTick(hoveredCoords.z)}` : ""})
            </div>
          )}
          {colorField && hoveredRecord.payload?.[colorField] !== undefined && (
            <div className="truncate text-[10px] text-[var(--accent-primary)]">
              {colorField}: {String(hoveredRecord.payload[colorField])}
            </div>
          )}
          {hoveredRecord.document && (
            <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-[var(--text-secondary)]">
              {hoveredRecord.document.slice(0, 120)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

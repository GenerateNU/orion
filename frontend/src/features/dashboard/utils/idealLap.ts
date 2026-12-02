/**
 * Geometry for the track map while laps are picked: everything is placed along
 * the run's ideal lap (docs/lap_progress.md), by lap percent (0–100) instead of
 * time, so a window is a stretch of track, not a stretch of one lap.
 *
 * Drawn in the same SVG frame as the rest of the map (trackmap.ts's Track).
 */

import {
  metersToUnits,
  projectPoint,
  type Point,
  type Tick,
  type Track,
} from "@features/dashboard/utils/trackmap";
import type { PercentWindow } from "@features/dashboard/utils/search";

export interface IdealLoop {
  // Points in SVG units, evenly spaced around the loop from the start/finish line.
  // The loop closes from the last point back to the first.
  xs: Float32Array;
  ys: Float32Array;
  // Lap percent of each point, ascending from 0; the closing point is 100.
  percent: Float64Array;
  // Length of the loop on the ground.
  lengthM: number;
  // SVG units per meter, for drawing the band its real width.
  unitsPerM: number;
}

const fmt = (n: number) => n.toFixed(2);

export function makeIdealLoop(
  track: Track,
  positions: readonly (readonly [number, number])[],
  percent: readonly number[],
  lengthM: number,
): IdealLoop | null {
  const xs: number[] = [];
  const ys: number[] = [];
  const ps: number[] = [];
  positions.forEach(([lat, lon], i) => {
    const point = projectPoint(track, lat, lon);
    if (!point) return;
    xs.push(point.x);
    ys.push(point.y);
    ps.push(percent[i]);
  });
  if (xs.length < 3) return null;
  return {
    xs: Float32Array.from(xs),
    ys: Float32Array.from(ys),
    percent: Float64Array.from(ps),
    lengthM,
    unitsPerM: metersToUnits(track, 1),
  };
}

/** A lap percent as a share of the loop, given in meters. */
export const metersToPercent = (loop: IdealLoop, meters: number) => (100 * meters) / loop.lengthM;

/** The whole loop as a closed path. */
export function loopPath(loop: IdealLoop): string {
  let d = "";
  for (let i = 0; i < loop.xs.length; i++) {
    d += `${i === 0 ? "M" : "L"}${fmt(loop.xs[i])} ${fmt(loop.ys[i])}`;
  }
  return `${d}Z`;
}

// Index of the last point at or before `p`, by binary search.
function indexAt(loop: IdealLoop, p: number): number {
  let lo = 0;
  let hi = loop.percent.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (loop.percent[mid] <= p) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Point i, where i === length is the first point again, at 100%.
const pointAt = (loop: IdealLoop, i: number): Point => {
  const j = i % loop.xs.length;
  return { x: loop.xs[j], y: loop.ys[j] };
};
const percentAt = (loop: IdealLoop, i: number) =>
  i >= loop.percent.length ? 100 : loop.percent[i];

/** Where the loop is at lap percent `p` (clamped to 0–100), interpolated. */
export function positionAtPercent(loop: IdealLoop, p: number): Point {
  const at = Math.min(Math.max(p, 0), 100);
  const i = indexAt(loop, at);
  const a = pointAt(loop, i);
  const b = pointAt(loop, i + 1);
  const span = percentAt(loop, i + 1) - percentAt(loop, i);
  const f = span > 0 ? Math.min(1, Math.max(0, (at - percentAt(loop, i)) / span)) : 0;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** Unit direction of travel at lap percent `p`, from the points either side. */
function directionAtPercent(loop: IdealLoop, p: number): Point {
  const n = loop.xs.length;
  const i = indexAt(loop, Math.min(Math.max(p, 0), 100));
  const a = pointAt(loop, (i - 1 + n) % n);
  const b = pointAt(loop, i + 1);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return len > 0 ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : { x: 1, y: 0 };
}

/** The direction of travel at lap percent `p`, in degrees (SVG rotation). */
export function headingAtPercent(loop: IdealLoop, p: number): number {
  const dir = directionAtPercent(loop, p);
  return (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
}

/** The stretch of loop from lap percent `from` to `to` (from < to) as a path. */
export function loopSegmentPath(loop: IdealLoop, from: number, to: number): string {
  if (to <= from) return "";
  const start = positionAtPercent(loop, from);
  const end = positionAtPercent(loop, to);
  let d = `M${fmt(start.x)} ${fmt(start.y)}`;
  for (let i = indexAt(loop, from) + 1; i < loop.percent.length && loop.percent[i] < to; i++) {
    d += `L${fmt(loop.xs[i])} ${fmt(loop.ys[i])}`;
  }
  return `${d}L${fmt(end.x)} ${fmt(end.y)}`;
}

/** A line across the loop at lap percent `p`, `halfLength` SVG units each side. */
export function tickAtPercent(
  loop: IdealLoop,
  p: number,
  halfLength: number,
  viewSize: { width: number; height: number },
): Tick {
  const at = positionAtPercent(loop, p);
  const dir = directionAtPercent(loop, p);
  const p1 = { x: at.x - dir.y * halfLength, y: at.y + dir.x * halfLength };
  const p2 = { x: at.x + dir.y * halfLength, y: at.y - dir.x * halfLength };
  const cx = viewSize.width / 2;
  const cy = viewSize.height / 2;
  const outer = Math.hypot(p1.x - cx, p1.y - cy) > Math.hypot(p2.x - cx, p2.y - cy) ? p1 : p2;
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, outer };
}

// While dragging, being 1% of the lap away from the car costs as much as being
// this many SVG units further from the pointer, so a drag follows the stretch of
// track it's on instead of jumping to a parallel one.
const PERCENT_PENALTY = 0.05;

/**
 * The lap percent of the loop point nearest (x, y). With `near`, points far round
 * the loop from it are penalized; with `maxDist`, only points that close count.
 * Null if no point qualifies.
 */
export function nearestPercent(
  loop: IdealLoop,
  x: number,
  y: number,
  near?: number,
  maxDist = Infinity,
): number | null {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < loop.xs.length; i++) {
    const dist = Math.hypot(x - loop.xs[i], y - loop.ys[i]);
    if (dist > maxDist) continue;
    const score =
      near === undefined ? dist : dist + Math.abs(loop.percent[i] - near) * PERCENT_PENALTY;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best < 0 ? null : loop.percent[best];
}

// The map's percent selection: the car's lap percent and `half` percent either
// side of it. The window is that, cut off at 0% and 100%.
export type PercentSelection = { center: number; half: number };

export const selectionToPercentWindow = (s: PercentSelection): PercentWindow => [
  Math.max(0, s.center - s.half),
  Math.min(100, s.center + s.half),
];

export const percentWindowToSelection = (w: PercentWindow): PercentSelection => ({
  center: (w[0] + w[1]) / 2,
  half: (w[1] - w[0]) / 2,
});

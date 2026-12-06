/**
 * Geometry for the track map (SVG).
 *
 * Every time a helper takes or returns is RunTime (ms since the run's start),
 * like the rest of the dashboard. The cached `time` array is epoch ms, so the
 * helpers convert with `track.startMs`, and nothing outside this file has to.
 *
 * Positions are projected once per track into two Float32Arrays (SVG units), so
 * hit-testing on every pointer move reads numbers instead of allocating tuples.
 * The cached `time` array is read in place, never copied or mutated.
 */

import type { Lap } from "@features/dashboard/utils/laps";
import type { RunTime, TimeWindow } from "@features/dashboard/utils/time";

export type Point = { x: number; y: number };

export interface Track {
  // Epoch ms, ascending. The cached array: read only.
  time: Float64Array;
  // The run's start in epoch ms: RunTime = time[i] - startMs.
  startMs: number;
  // Projected positions in SVG units; NaN where the reading has no fix.
  xs: Float32Array;
  ys: Float32Array;
  // Metres driven up to each sample, non-decreasing; flat where there's no fix.
  dist: Float64Array;
  // Metres driven over the whole run.
  totalM: number;
  // RunTime of the first and last samples with a position.
  firstTime: RunTime;
  lastTime: RunTime;
  // The drawing's size in SVG units (the longer side is 100).
  viewSize: { width: number; height: number };
  // How lat/lon became SVG units, so other position sources (raw GPS) can be
  // drawn in the same frame: see projectX / projectY.
  projection: Projection;
}

// x = PAD + (lon - minLon) * lonScale * scale; y = PAD + (maxLat - lat) * scale.
export interface Projection {
  minLon: number;
  maxLat: number;
  lonScale: number;
  scale: number;
}

// Samples further apart than this are a dropout: the line breaks there instead of
// cutting straight across the track, and nothing is interpolated across it.
export const GAP_MS = 2000;

// Margin in SVG units around the track: room for the handles and the start label.
const PAD = 8;

// Metres in a degree of latitude (and in a degree of longitude times cos(latitude)).
const M_PER_DEG = (6_371_000 * Math.PI) / 180;

// Movement smaller than this, in metres, isn't counted as distance driven: it's
// GPS jitter, not driving.
const MIN_MOVE_M = 1;

// A GPS reading of [0, 0] (or NaN) means no fix, not a car in the Gulf of Guinea.
const hasFix = (lat: number, lon: number) =>
  Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0);

const projectX = (p: Projection, lon: number) => PAD + (lon - p.minLon) * p.lonScale * p.scale;
// SVG y grows downward: subtract from maxLat so north is up.
const projectY = (p: Projection, lat: number) => PAD + (p.maxLat - lat) * p.scale;

/**
 * Fit the track into a drawing whose longer side is 100 SVG units, north up,
 * with the track's real proportions. Null when no reading has a fix.
 */
export function makeTrack(
  latLon: readonly (readonly [number, number])[],
  time: Float64Array,
  startMs: number,
): Track | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let first = -1;
  let last = -1;
  // A loop, not Math.min(...array): spreading a whole run (100 Hz) overflows the stack.
  for (let i = 0; i < latLon.length; i++) {
    const [lat, lon] = latLon[i];
    if (!hasFix(lat, lon)) continue;
    if (first < 0) first = i;
    last = i;
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
  }
  if (first < 0) return null;

  // A degree of longitude is shorter than a degree of latitude away from the
  // equator, so scale it by cos(latitude) to keep the track's real proportions.
  const lonScale = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const width = (maxLon - minLon) * lonScale || 1e-9;
  const height = maxLat - minLat || 1e-9;
  // One scale for both axes, so the shape isn't stretched.
  const scale = (100 - 2 * PAD) / Math.max(width, height);
  const projection: Projection = { minLon, maxLat, lonScale, scale };

  const xs = new Float32Array(latLon.length);
  const ys = new Float32Array(latLon.length);
  for (let i = 0; i < latLon.length; i++) {
    const [lat, lon] = latLon[i];
    if (hasFix(lat, lon)) {
      xs[i] = projectX(projection, lon);
      ys[i] = projectY(projection, lat);
    } else {
      xs[i] = NaN;
      ys[i] = NaN;
    }
  }

  // Distance driven. It only grows once the car is MIN_MOVE_M from the point it
  // was last counted at, so GPS jitter while parked adds nothing and a stop stays
  // flat (timeAtDistance relies on that), whatever the sample rate. A per-step
  // threshold wouldn't work: at 100 Hz a moving car's steps are tiny too. Across
  // a dropout this counts the straight line between its ends, which undercounts
  // if the car took a corner unseen.
  const dist = new Float64Array(latLon.length);
  let counted = -1;
  for (let i = 0; i < latLon.length; i++) {
    dist[i] = i > 0 ? dist[i - 1] : 0;
    const [lat, lon] = latLon[i];
    if (!hasFix(lat, lon)) continue;
    if (counted < 0) {
      counted = i;
      continue;
    }
    const [fromLat, fromLon] = latLon[counted];
    const step = Math.hypot((lon - fromLon) * lonScale, lat - fromLat) * M_PER_DEG;
    if (step >= MIN_MOVE_M) {
      dist[i] += step;
      counted = i;
    }
  }

  return {
    time,
    startMs,
    xs,
    ys,
    dist,
    totalM: dist[latLon.length - 1],
    firstTime: time[first] - startMs,
    lastTime: time[last] - startMs,
    viewSize: { width: width * scale + 2 * PAD, height: height * scale + 2 * PAD },
    projection,
  };
}

const valid = (track: Track, i: number) => !Number.isNaN(track.xs[i]);
const fmt = (n: number) => n.toFixed(2);

// Index of the last sample at or before `at` (epoch ms), by binary search; 0 if none.
function indexAt(time: Float64Array, at: number): number {
  let lo = 0;
  let hi = time.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (time[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * An SVG path `d` through (t, x, y) entries in time order. The pen lifts at
 * readings without a fix and across dropouts, so gaps aren't drawn as chords.
 */
function pathThrough(entries: Iterable<readonly [number, number, number]>): string {
  let d = "";
  let prevT = NaN;
  for (const [t, x, y] of entries) {
    if (Number.isNaN(x)) {
      prevT = NaN;
      continue;
    }
    d += `${Number.isNaN(prevT) || t - prevT > GAP_MS ? "M" : "L"}${fmt(x)} ${fmt(y)}`;
    prevT = t;
  }
  return d;
}

function* samples(track: Track, from: number, to: number) {
  for (let i = from; i <= to; i++) yield [track.time[i], track.xs[i], track.ys[i]] as const;
}

/** The whole run's path, broken at dropouts. */
export function trackPath(track: Track): string {
  return pathThrough(samples(track, 0, track.time.length - 1));
}

/**
 * Raw [lat, lon] readings (e.g. TPU/GPS/Location) as one dot per reading, in the
 * track's SVG frame, so they overlay the road drawn from the state estimate.
 * Readings without a fix are skipped; points outside the road's bounds fall
 * outside the drawing and are clipped.
 *
 * One path of zero-length subpaths (`M x y h0`), not a circle per reading: with
 * round linecaps each draws as a dot whose diameter is the stroke width, so a
 * whole run is a single element and dots keep their screen size (non-scaling
 * stroke) whatever size the map is drawn at.
 */
export function readingsDots(
  track: Track,
  values: readonly (readonly (number | null)[])[],
): string {
  const p = track.projection;
  let d = "";
  for (const reading of values) {
    const lat = reading?.[0] ?? NaN;
    const lon = reading?.[1] ?? NaN;
    if (!hasFix(lat, lon)) continue;
    d += `M${fmt(projectX(p, lon))} ${fmt(projectY(p, lat))}h0`;
  }
  return d;
}

/** Short straight segments across each dropout, drawn faintly so gaps read as gaps. */
export function gapPath(track: Track): string {
  const { time, xs, ys } = track;
  let d = "";
  for (let i = 1; i < time.length; i++) {
    if (time[i] - time[i - 1] > GAP_MS && valid(track, i) && valid(track, i - 1)) {
      d += `M${fmt(xs[i - 1])} ${fmt(ys[i - 1])}L${fmt(xs[i])} ${fmt(ys[i])}`;
    }
  }
  return d;
}

/**
 * Where the car was at `runTime`, interpolated between samples. Null outside the
 * recorded range, inside a dropout, or next to a reading without a fix.
 */
export function positionAt(track: Track, runTime: RunTime | null): Point | null {
  const { time, xs, ys } = track;
  if (runTime === null || time.length === 0) return null;
  const at = runTime + track.startMs;
  if (at < time[0] || at > time[time.length - 1]) return null;
  const i = indexAt(time, at);
  if (!valid(track, i)) return null;
  if (at === time[i] || i === time.length - 1) return { x: xs[i], y: ys[i] };
  const j = i + 1;
  if (!valid(track, j) || time[j] - time[i] > GAP_MS) return null;
  const f = (at - time[i]) / (time[j] - time[i]);
  return { x: xs[i] + (xs[j] - xs[i]) * f, y: ys[i] + (ys[j] - ys[i]) * f };
}

/**
 * The part of the run between `from` and `to` (RunTime) as a path `d`, starting
 * and ending exactly at those times so the handles sit on its ends.
 */
export function windowPath(track: Track, from: RunTime, to: RunTime): string {
  const { time, startMs } = track;
  if (time.length === 0 || to <= from) return "";
  const a = positionAt(track, from);
  const b = positionAt(track, to);
  const fromMs = from + startMs;
  const toMs = to + startMs;
  // First sample after `from`, last at or before `to`.
  const i0 = time[0] > fromMs ? 0 : indexAt(time, fromMs) + 1;
  const i1 = indexAt(time, toMs);
  function* entries() {
    if (a) yield [fromMs, a.x, a.y] as const;
    if (time[i1] <= toMs) yield* samples(track, i0, i1);
    if (b) yield [toMs, b.x, b.y] as const;
  }
  return pathThrough(entries());
}

/** Metres driven by `runTime`, interpolated; clamped to the recorded range. */
export function distanceAt(track: Track, runTime: RunTime): number {
  const { time, dist } = track;
  const at = Math.min(Math.max(runTime, track.firstTime), track.lastTime) + track.startMs;
  const i = indexAt(time, at);
  const j = i + 1;
  if (j >= time.length || time[j] <= time[i]) return dist[i];
  const f = Math.min(1, Math.max(0, (at - time[i]) / (time[j] - time[i])));
  return dist[i] + (dist[j] - dist[i]) * f;
}

// First index whose distance is >= d (strict: > d), or the length if none.
function searchDist(dist: Float64Array, d: number, strict: boolean): number {
  let lo = 0;
  let hi = dist.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (strict ? dist[mid] > d : dist[mid] >= d) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * The RunTime at which the car had driven `d` metres, interpolated; clamped to
 * the recorded range. Where the car stood still (distance flat over a stretch of
 * time), "start" gives the end of the stop and "end" its beginning, so a window
 * edge never takes in time spent parked beyond it.
 */
export function timeAtDistance(track: Track, d: number, side: "start" | "end"): RunTime {
  const { time, dist, startMs } = track;
  const n = time.length;
  let i: number;
  let j: number;
  if (side === "start") {
    // The last sample at or before `d`, and the one after it.
    i = searchDist(dist, d, true) - 1;
    if (i < 0) return track.firstTime;
    if (i >= n - 1) return track.lastTime;
    j = i + 1;
  } else {
    // The first sample at or past `d`, and the one before it.
    j = searchDist(dist, d, false);
    if (j >= n) return track.lastTime;
    if (j === 0) return track.firstTime;
    i = j - 1;
  }
  const f = (d - dist[i]) / (dist[j] - dist[i]);
  const at = time[i] + (time[j] - time[i]) * f - startMs;
  return Math.min(Math.max(at, track.firstTime), track.lastTime);
}

/**
 * Where to draw a marker for `runTime`: on the path when possible, else at the
 * nearest recorded sample (before the first fix, after the last, or in a gap).
 */
export function anchorAt(track: Track, runTime: RunTime): Point & { index: number } {
  const clamped = Math.min(Math.max(runTime, track.firstTime), track.lastTime);
  let index = indexAt(track.time, clamped + track.startMs);
  while (index > 0 && !valid(track, index)) index--;
  while (index < track.time.length - 1 && !valid(track, index)) index++;
  const exact = positionAt(track, clamped);
  return { ...(exact ?? { x: track.xs[index], y: track.ys[index] }), index };
}

// Unit vector along the direction of travel at sample `i`. Looks past repeated
// readings (a stationary or slow GPS repeats positions) and never across a gap.
function directionAt(track: Track, i: number): Point {
  const { time, xs, ys } = track;
  const MIN_STEP = 0.3; // SVG units
  const reach = (step: 1 | -1) => {
    let k = i;
    for (let n = 0; n < 200; n++) {
      const next = k + step;
      if (next < 0 || next >= time.length || !valid(track, next)) break;
      if (Math.abs(time[next] - time[k]) > GAP_MS) break;
      k = next;
      if (Math.hypot(xs[k] - xs[i], ys[k] - ys[i]) >= MIN_STEP) break;
    }
    return k;
  };
  const a = reach(-1);
  const b = reach(1);
  const dx = xs[b] - xs[a];
  const dy = ys[b] - ys[a];
  const len = Math.hypot(dx, dy);
  return len > 0 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

/** The direction of travel at a marker, in degrees (0 = east, clockwise in SVG). */
export function headingAt(track: Track, at: { index: number }): number {
  const dir = directionAt(track, at.index);
  return (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
}

export interface Tick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  // The end on the outside of the track (away from the drawing's centre).
  outer: Point;
}

/** A short line across the track at `at`, `halfLength` SVG units each side. */
export function tickAt(track: Track, at: Point & { index: number }, halfLength: number): Tick {
  const dir = directionAt(track, at.index);
  const nx = -dir.y * halfLength;
  const ny = dir.x * halfLength;
  const p1 = { x: at.x + nx, y: at.y + ny };
  const p2 = { x: at.x - nx, y: at.y - ny };
  const cx = track.viewSize.width / 2;
  const cy = track.viewSize.height / 2;
  const outer = Math.hypot(p1.x - cx, p1.y - cy) > Math.hypot(p2.x - cx, p2.y - cy) ? p1 : p2;
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, outer };
}

// While dragging, moving 1 s along the run costs as much as being this many SVG
// units further from the pointer (the drawing's longer side is 100). Big enough
// that jumping to another lap (tens of seconds) never beats following the current
// one; small enough that following the pointer along the lap always wins.
const TIME_PENALTY_PER_S = 0.1;

/**
 * The recorded sample nearest the point (x, y), as a RunTime, and its plain
 * distance in SVG units. Laps overlap, so with `nearTime` samples far from it in
 * time are penalized: a drag follows the lap it's on. With `maxDist`, only
 * samples that close count, so the penalty just picks between the passes under
 * a click instead of preferring a far-off sample on the current lap. Null if no
 * sample qualifies.
 */
export function nearestSample(
  track: Track,
  x: number,
  y: number,
  nearTime?: RunTime,
  maxDist = Infinity,
): { time: RunTime; dist: number } | null {
  const { time, xs, ys, startMs } = track;
  const near = nearTime === undefined ? undefined : nearTime + startMs;
  let best = -1;
  let bestScore = Infinity;
  let bestDist = Infinity;
  for (let i = 0; i < time.length; i++) {
    const px = xs[i];
    if (Number.isNaN(px)) continue;
    const dist = Math.hypot(x - px, y - ys[i]);
    if (dist > maxDist) continue;
    const score =
      near === undefined ? dist : dist + (Math.abs(time[i] - near) / 1000) * TIME_PENALTY_PER_S;
    if (score < bestScore) {
      bestScore = score;
      best = i;
      bestDist = dist;
    }
  }
  return best < 0 ? null : { time: time[best] - startMs, dist: bestDist };
}

/** The part of the drawing on screen when the map is zoomed, in SVG units. */
export type View = { x: number; y: number; width: number; height: number };

/**
 * Scales the map's view by `factor` (< 1 zooms in) about `at` (its centre by
 * default), keeping it inside the drawing. Null when it would show the whole
 * drawing. At most 20× in.
 */
export function zoomView(
  view: View | null,
  size: Track["viewSize"],
  factor: number,
  at?: Point,
): View | null {
  const v = view ?? { x: 0, y: 0, ...size };
  const width = Math.min(Math.max(v.width * factor, size.width / 20), size.width);
  if (width >= size.width) return null;
  const s = width / v.width;
  const p = at ?? { x: v.x + v.width / 2, y: v.y + v.height / 2 };
  const zoomed = {
    x: p.x - (p.x - v.x) * s,
    y: p.y - (p.y - v.y) * s,
    width,
    height: v.height * s,
  };
  return panView(zoomed, size, 0, 0);
}

/** Moves the view by (dx, dy) SVG units, keeping it inside the drawing. */
export function panView(view: View, size: Track["viewSize"], dx: number, dy: number): View {
  const clampTo = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return {
    ...view,
    x: clampTo(view.x + dx, size.width - view.width),
    y: clampTo(view.y + dy, size.height - view.height),
  };
}

// ---- Lap mode: positions by lap percent (state `lap_percent`, same length as `time`)

// First index whose time is >= `at` (epoch ms), or the length if none.
function firstIndexAtOrAfter(time: Float64Array, at: number): number {
  let lo = 0;
  let hi = time.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (time[mid] < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The indexes [from, to) of the positions inside `lap`. */
export function lapIndexRange(track: Track, lap: Lap): readonly [from: number, to: number] {
  return [
    firstIndexAtOrAfter(track.time, lap.window[0] + track.startMs),
    firstIndexAtOrAfter(track.time, lap.window[1] + track.startMs),
  ];
}

/**
 * The RunTimes where `lap` was first and last inside the percent window, from
 * each position's `lapPercent`. Null if it never was.
 */
export function lapPercentSpan(
  track: Track,
  lap: Lap,
  [fromPercent, toPercent]: TimeWindow,
  lapPercent: readonly (number | null)[],
): TimeWindow | null {
  const { time, startMs } = track;
  let first: number | null = null;
  let last: number | null = null;
  const [from, to] = lapIndexRange(track, lap);
  for (let i = from; i < to; i++) {
    const percent = lapPercent[i];
    if (percent == null || percent < fromPercent || percent > toPercent) continue;
    first ??= time[i] - startMs;
    last = time[i] - startMs;
  }
  return first === null || last === null || last <= first ? null : [first, last];
}

/**
 * The lap percent at `runTime` within `lap`: the position nearest it in time that
 * has one. Null if no position of the lap has a percent.
 */
export function lapPercentAt(
  track: Track,
  lap: Lap,
  runTime: RunTime,
  lapPercent: readonly (number | null)[],
): number | null {
  const [from, to] = lapIndexRange(track, lap);
  if (from >= to) return null;
  const at = Math.min(Math.max(indexAt(track.time, runTime + track.startMs), from), to - 1);
  // Outward from `at`, nearest first.
  for (let step = 0; at - step >= from || at + step < to; step++) {
    const before = at - step >= from ? lapPercent[at - step] : null;
    if (before != null) return before;
    const after = at + step < to ? lapPercent[at + step] : null;
    if (after != null) return after;
  }
  return null;
}

// ---- Lap mode: the ideal lap (GET /runs/{id}/ideal-lap), the track drawn under the laps

/** The ideal lap in the track's SVG frame: `xs[i], ys[i]` at `percent[i]`. */
export interface IdealLapShape {
  xs: Float32Array;
  ys: Float32Array;
  percent: readonly number[];
}

/** The ideal lap's [lat, lon] points in the same projection as the road. */
export function projectIdealLap(
  track: Track,
  positions: readonly (readonly [number, number])[],
  percent: readonly number[],
): IdealLapShape {
  const p = track.projection;
  const xs = new Float32Array(positions.length);
  const ys = new Float32Array(positions.length);
  positions.forEach(([lat, lon], i) => {
    xs[i] = projectX(p, lon);
    ys[i] = projectY(p, lat);
  });
  return { xs, ys, percent };
}

/** The whole ideal lap as a closed path: after its last point it returns to the first. */
export function idealLapPath({ xs, ys }: IdealLapShape): string {
  if (xs.length === 0) return "";
  let d = `M${fmt(xs[0])} ${fmt(ys[0])}`;
  for (let i = 1; i < xs.length; i++) d += `L${fmt(xs[i])} ${fmt(ys[i])}`;
  return `${d}Z`;
}

// The index of the last point at or before `at` percent (binary search).
function idealIndexAt(percent: readonly number[], at: number): number {
  let lo = 0;
  let hi = percent.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (percent[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** `at` lap percent wrapped round the loop into [0, 100). */
export const wrapPercent = (at: number) => ((at % 100) + 100) % 100;

/**
 * The point at `at` percent, between the points either side of it. Round the
 * loop: 102% is 2% and -2% is 98% (a window through the start/finish line).
 */
export function idealPointAt({ xs, ys, percent }: IdealLapShape, lapAt: number): Point {
  const n = percent.length;
  const at = wrapPercent(lapAt);
  const i = idealIndexAt(percent, at);
  // Past the last point the loop closes back to the first, at 100%.
  const j = i + 1 < n ? i + 1 : 0;
  const to = i + 1 < n ? percent[j] : 100;
  const f = to > percent[i] ? Math.min(Math.max((at - percent[i]) / (to - percent[i]), 0), 1) : 0;
  return { x: xs[i] + (xs[j] - xs[i]) * f, y: ys[i] + (ys[j] - ys[i]) * f };
}

// Unit direction round the loop at `at` percent, from the points a few meters
// either side (wrapping round the line), so 1 m jitter doesn't swing it.
const IDEAL_DIRECTION_REACH = 3;

function idealDirectionAt({ xs, ys, percent }: IdealLapShape, at: number): Point {
  const n = percent.length;
  const i = idealIndexAt(percent, wrapPercent(at));
  const a = (i - IDEAL_DIRECTION_REACH + n) % n;
  const b = (i + IDEAL_DIRECTION_REACH + 1) % n;
  const dx = xs[b] - xs[a];
  const dy = ys[b] - ys[a];
  const len = Math.hypot(dx, dy);
  return len > 0 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

/** The direction round the ideal lap at `at` percent, in degrees (as headingAt). */
export function idealHeadingAt(shape: IdealLapShape, at: number): number {
  const dir = idealDirectionAt(shape, at);
  return (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
}

/** A short line across the ideal lap at `at` percent (as tickAt). */
export function idealTickAt(
  track: Track,
  shape: IdealLapShape,
  at: number,
  halfLength: number,
): Tick {
  const p = idealPointAt(shape, at);
  const dir = idealDirectionAt(shape, at);
  const nx = -dir.y * halfLength;
  const ny = dir.x * halfLength;
  const p1 = { x: p.x + nx, y: p.y + ny };
  const p2 = { x: p.x - nx, y: p.y - ny };
  const cx = track.viewSize.width / 2;
  const cy = track.viewSize.height / 2;
  const outer = Math.hypot(p1.x - cx, p1.y - cy) > Math.hypot(p2.x - cx, p2.y - cy) ? p1 : p2;
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, outer };
}

// While dragging, 1% round the lap costs as much as being this many SVG units
// further from the pointer, so where the loop passes close to itself a drag keeps
// following the stretch it's on instead of jumping across.
const PERCENT_PENALTY = 0.05;

/**
 * The lap percent of the spot on the ideal lap nearest (x, y), placed between
 * points (not snapped to them). With `near`, spots far round the lap from it are
 * penalized, and the result is the copy (± 100s) nearest `near`, so it can fall
 * outside 0-100; with `maxDist` (SVG units), only spots that close count. Null if
 * none qualifies.
 */
export function nearestIdealPercent(
  shape: IdealLapShape,
  x: number,
  y: number,
  near?: number,
  maxDist = Infinity,
): number | null {
  const { xs, ys, percent } = shape;
  const n = percent.length;
  let best: number | null = null;
  let bestScore = Infinity;
  // Each segment from point i to the next (the last one closes the loop at 100%).
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const to = j === 0 ? 100 : percent[j];
    const sx = xs[j] - xs[i];
    const sy = ys[j] - ys[i];
    const len2 = sx * sx + sy * sy;
    const f = len2 > 0 ? Math.min(Math.max(((x - xs[i]) * sx + (y - ys[i]) * sy) / len2, 0), 1) : 0;
    const dist = Math.hypot(x - (xs[i] + sx * f), y - (ys[i] + sy * f));
    if (dist > maxDist) continue;
    let at = percent[i] + (to - percent[i]) * f;
    // Round the loop: the copy of `at` nearest `near` (e.g. 100.4, not 0.4, just
    // past the line from 99.5), so a drag carries on through the start/finish line.
    if (near !== undefined) at += 100 * Math.round((near - at) / 100);
    const score = near === undefined ? dist : dist + Math.abs(at - near) * PERCENT_PENALTY;
    if (score < bestScore) {
      bestScore = score;
      best = at;
    }
  }
  return best;
}

// To 0.1%; "+ 0" turns -0 into 0.
const roundTenth = (v: number) => Math.round(v * 10) / 10 + 0;

/**
 * A lap percent window as it's stored (?p=): its centre on the picked lap
 * ([0, 100)), at most a lap wide, rounded to 0.1% and at least 0.1% wide. So it
 * always includes some of the picked lap, and runs at most half a lap into the
 * lap before or after it (from >= -50, to <= 150), through the start/finish line.
 * A window centred off the lap (e.g. a chart zoom on the previous lap's end,
 * -4 to -1) moves whole laps onto it: the same stretch of road, on the picked lap
 * (96 to 99).
 */
export function canonicalPercentWindow([start, end]: TimeWindow): TimeWindow {
  const center = (start + end) / 2;
  const half = Math.min((end - start) / 2, 50);
  let from = roundTenth(center - half);
  let to = Math.max(roundTenth(center + half), from + 0.1);
  // Whole laps, after rounding, so the centre can't round off the lap.
  const laps = Math.floor((from + to) / 2 / 100);
  from = roundTenth(from - laps * 100);
  to = roundTenth(to - laps * 100);
  return [from, to];
}

/** A piece of a lap percent window, inside 0-100 of the lap `lap` laps away. */
export type LapPercentPiece = { window: TimeWindow; lap: -1 | 0 | 1 };

/**
 * The pieces of a lap percent window (as canonicalPercentWindow keeps it), each
 * inside 0-100 of the lap it's on: through the start/finish line it's split
 * there, the piece before the line (the end of the previous lap, or of this
 * one) first.
 */
export function splitLapPercentWindow([from, to]: TimeWindow): LapPercentPiece[] {
  if (from < 0)
    return [
      { window: [from + 100, 100], lap: -1 },
      { window: [0, to], lap: 0 },
    ];
  if (to > 100)
    return [
      { window: [from, 100], lap: 0 },
      { window: [0, to - 100], lap: 1 },
    ];
  return [{ window: [from, to], lap: 0 }];
}

// The ideal lap from `from` to `to` percent (inside 0-100), starting and ending
// exactly there, as path segments ("L" each).
function sectionPoints(shape: IdealLapShape, from: number, to: number): string {
  const { xs, ys, percent } = shape;
  const start = idealPointAt(shape, from);
  let d = `L${fmt(start.x)} ${fmt(start.y)}`;
  for (let i = 0; i < xs.length; i++) {
    if (percent[i] > from && percent[i] < to) d += `L${fmt(xs[i])} ${fmt(ys[i])}`;
  }
  const end = idealPointAt(shape, to);
  return `${d}L${fmt(end.x)} ${fmt(end.y)}`;
}

/**
 * The stretch of the ideal lap from `from` to `to` percent, starting and ending
 * exactly there. It may run through the start/finish line (from < 0 or to > 100):
 * the piece before the line ends at 100%, where the loop closes back to the first
 * point, and the piece after it carries on from there, so the line is unbroken.
 * Empty when the window is empty.
 */
export function idealLapSection(shape: IdealLapShape, window: TimeWindow): string {
  if (shape.xs.length === 0 || window[1] <= window[0]) return "";
  const d = splitLapPercentWindow(window)
    .map(({ window: [from, to] }) => sectionPoints(shape, from, to))
    .join("");
  // The first segment starts the path.
  return `M${d.slice(1)}`;
}

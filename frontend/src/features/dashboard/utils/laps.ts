import type { MetricsResponse } from "@schemas/metrics.schema";
import type { Series } from "@components/charts/series";
import { toRunTime, type RunTimeline, type TimeWindow } from "@features/dashboard/utils/time";

// A lap as the dashboard uses it: its id and where it sits in the run.
export type Lap = {
  id: number;
  window: TimeWindow;
};

export function lapsFromMetrics(metrics: MetricsResponse, timeline: RunTimeline): Lap[] {
  return metrics.laps.map((lap) => ({
    id: lap.lap_id,
    window: [toRunTime(timeline, lap.start_time), toRunTime(timeline, lap.end_time)],
  }));
}

// The window spanning the given laps, or null when none of them are known.
export function lapsToWindow(laps: readonly Lap[], lapIds: readonly number[]): TimeWindow | null {
  const selected = laps.filter((lap) => lapIds.includes(lap.id));
  if (selected.length === 0) return null;
  return [
    Math.min(...selected.map((lap) => lap.window[0])),
    Math.max(...selected.map((lap) => lap.window[1])),
  ];
}

// How far apart (ms) two laps may be and still run on from one another.
const NEIGHBOUR_GAP_MS = 1000;

// The laps driven just before and after `lapId`, when they run straight on from
// it (no gap): across the start/finish line, a lap carries on into them.
export function lapNeighbours(
  laps: readonly Lap[],
  lapId: number,
): { prev: Lap | null; next: Lap | null } {
  const i = laps.findIndex((lap) => lap.id === lapId);
  if (i < 0) return { prev: null, next: null };
  const lap = laps[i];
  const before = laps[i - 1];
  const after = laps[i + 1];
  return {
    prev: before && Math.abs(lap.window[0] - before.window[1]) <= NEIGHBOUR_GAP_MS ? before : null,
    next: after && Math.abs(after.window[0] - lap.window[1]) <= NEIGHBOUR_GAP_MS ? after : null,
  };
}

// The picked laps and the laps either side of them, ascending: what a lap chart
// fetches so a window through the start/finish line has data on both sides.
export function withNeighbourIds(laps: readonly Lap[], lapIds: readonly number[]): number[] {
  const ids = new Set(lapIds);
  for (const id of lapIds) {
    const { prev, next } = lapNeighbours(laps, id);
    if (prev) ids.add(prev.id);
    if (next) ids.add(next.id);
  }
  return [...ids].sort((a, b) => a - b);
}

// A lap's readings by lap percent (ascending).
export type PercentTrace = { percent: number[]; values: number[] };

// A lap's readings continued round the loop, in three pieces so each can be drawn
// in its own lap's color: the previous lap's second half before 0% (at p - 100),
// the lap itself, and the next lap's first half after 100% (at p + 100). A window
// through the start/finish line shows what the car did there, and whose lap it was.
// The neighbour pieces end/start on the lap's first/last reading, so the line
// stays joined across the line. A piece is null without that neighbour's readings.
export type LoopSegments = {
  prev: PercentTrace | null;
  own: PercentTrace;
  next: PercentTrace | null;
};

export function loopSegments(
  own: PercentTrace,
  prev: PercentTrace | null,
  next: PercentTrace | null,
): LoopSegments {
  const piece = (trace: PercentTrace, keep: (p: number) => boolean, shift: number) => {
    const out: PercentTrace = { percent: [], values: [] };
    trace.percent.forEach((p, i) => {
      if (!keep(p)) return;
      out.percent.push(p + shift);
      out.values.push(trace.values[i]);
    });
    return out;
  };
  const first = own.percent.length > 0 ? 0 : -1;
  const last = own.percent.length - 1;

  let before: PercentTrace | null = null;
  if (prev) {
    before = piece(prev, (p) => p >= 50, -100);
    if (first >= 0) {
      before.percent.push(own.percent[first]);
      before.values.push(own.values[first]);
    }
  }
  let after: PercentTrace | null = null;
  if (next) {
    after = piece(next, (p) => p <= 50, 100);
    if (last >= 0) {
      after.percent.unshift(own.percent[last]);
      after.values.unshift(own.values[last]);
    }
  }
  return {
    prev: before && before.percent.length > 1 ? before : null,
    own,
    next: after && after.percent.length > 1 ? after : null,
  };
}

// Chart colors for picked laps: gold, blue, teal, purple, orange, pink. Skips
// series 2 (brand red, the track window) and 3 (too close to the background).
const LAP_SERIES: readonly Series[] = [1, 4, 5, 6, 7, 8];

// A lap's color comes from its own number (L1 gold, L2 blue… L7 gold again), so it
// keeps its color as other laps are picked or dropped. Only when two picked laps
// share a color (L1 and L7) does the higher one take the next free color.
export function lapSeries(selected: readonly number[], lapId: number): Series {
  const taken = new Set<number>();
  for (const id of [...selected].sort((a, b) => a - b)) {
    const preferred = (((id - 1) % LAP_SERIES.length) + LAP_SERIES.length) % LAP_SERIES.length;
    let slot = preferred;
    for (let i = 0; i < LAP_SERIES.length && taken.has(slot); i++) {
      slot = (preferred + i + 1) % LAP_SERIES.length;
    }
    if (id === lapId) return LAP_SERIES[slot];
    taken.add(slot);
  }
  // Not picked: its own color.
  return LAP_SERIES[(((lapId - 1) % LAP_SERIES.length) + LAP_SERIES.length) % LAP_SERIES.length];
}

// The lap the arrows move: the last one clicked while it's still picked, else the
// highest picked lap. Null when no lap is picked (the whole run).
export const activeLapOf = (selected: readonly number[], active: number | null): number | null =>
  active !== null && selected.includes(active) ? active : (selected.at(-1) ?? null);

// One arrow press (‹ = -1, › = +1): the active lap moves to the nearest lap that
// isn't already picked, and the other picked laps stay. With nothing picked, ›
// starts at the first lap. Null when there's nowhere to go (the arrow is disabled).
export function stepLaps(
  lapIds: readonly number[],
  selected: readonly number[],
  active: number | null,
  direction: 1 | -1,
): { laps: number[]; active: number } | null {
  const from = activeLapOf(selected, active);
  if (from === null) {
    const first = lapIds[0];
    return direction === 1 && first !== undefined ? { laps: [first], active: first } : null;
  }
  const free = lapIds.filter((id) => !selected.includes(id));
  const target =
    direction === 1 ? free.find((id) => id > from) : [...free].reverse().find((id) => id < from);
  if (target === undefined) return null;
  return { laps: [...selected.filter((id) => id !== from), target], active: target };
}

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

// Chart colors for picked laps, in lap order: gold, blue, teal, purple, orange, pink.
// Skips series 2 (brand red, the track window) and 3 (too close to the background).
const LAP_SERIES: readonly Series[] = [1, 4, 5, 6, 7, 8];

export const lapSeries = (selected: readonly number[], lapId: number): Series =>
  LAP_SERIES[Math.max(0, selected.indexOf(lapId)) % LAP_SERIES.length];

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

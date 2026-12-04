import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useCommittedWindow,
  useDashboardActions,
  useDashboardRun,
  usePercentWindow,
} from "@features/dashboard/state/useDashboard";
import type { Lap } from "@features/dashboard/utils/laps";
import {
  distanceAt,
  lapPercentAt,
  lapPercentSpan,
  timeAtDistance,
  type Track,
} from "@features/dashboard/utils/trackmap";
import { clampWindow, type RunTime, type TimeWindow } from "@features/dashboard/utils/time";

// The track map's selection: the car's time and `halfM` metres of road either
// side of it, so the window looks symmetric around the car on the map. Its time
// span usually isn't: the car covers the road faster on one side than the other.
export type TrackSelection = { center: RunTime; halfM: number };

// With no window in the URL, the window is the run's first 200 m, car in the middle.
const DEFAULT_HALF_M = 100;
const MIN_HALF_M = 5;

// A half-length that fits the run: at most half the distance driven.
export const clampHalf = (track: Track, halfM: number) =>
  Math.min(Math.max(halfM, MIN_HALF_M), Math.max(MIN_HALF_M, track.totalM / 2));

// The selection as the time window other panels use.
export const selectionWindow = (track: Track, s: TrackSelection): TimeWindow => {
  const at = distanceAt(track, s.center);
  return [timeAtDistance(track, at - s.halfM, "start"), timeAtDistance(track, at + s.halfM, "end")];
};

// The selection for a time window: its middle in distance, and half its length.
const selectionFor = (track: Track, range: TimeWindow): TrackSelection => {
  const from = distanceAt(track, range[0]);
  const to = distanceAt(track, range[1]);
  return {
    center: timeAtDistance(track, (from + to) / 2, "end"),
    halfM: clampHalf(track, (to - from) / 2),
  };
};

// The default selection: the run's first stretch of road, car in the middle, so
// the window starts at the first fix instead of half of it hanging before the data.
const defaultSelection = (track: Track): TrackSelection => {
  const halfM = clampHalf(track, DEFAULT_HALF_M);
  return { center: timeAtDistance(track, halfM, "end"), halfM };
};

const sameWindow = (a: TimeWindow | null, b: TimeWindow | null) =>
  a === b || (!!a && !!b && Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1);

// Lap mode: the slider moves along one lap (`lap`), and its window is a stretch
// of the lap in lap percent (?p=) rather than a time window (?t=).
export type LapScope = {
  lap: Lap;
  // Each position's lap percent (RunPositions.lapPercent).
  lapPercent: readonly (number | null)[];
};

// The lap as [start, end] metres along the run.
const lapBounds = (track: Track, lap: Lap) =>
  [distanceAt(track, lap.window[0]), distanceAt(track, lap.window[1])] as const;

// The selection kept inside the lap: no longer than the lap, car far enough from
// either end of it that the window fits.
const withinLap = (track: Track, lap: Lap, s: TrackSelection): TrackSelection => {
  const [startM, endM] = lapBounds(track, lap);
  const halfM = Math.max(Math.min(s.halfM, (endM - startM) / 2), 0);
  const at = distanceAt(track, s.center);
  const clamped = Math.min(Math.max(at, startM + halfM), endM - halfM);
  return clamped === at
    ? { ...s, halfM }
    : { center: timeAtDistance(track, clamped, "end"), halfM };
};

// The whole lap, car in the middle: shown while no percent window is set.
const wholeLap = (track: Track, lap: Lap): TrackSelection => {
  const [startM, endM] = lapBounds(track, lap);
  return {
    center: timeAtDistance(track, (startM + endM) / 2, "end"),
    halfM: (endM - startM) / 2,
  };
};

// What setPercentWindow stores: rounded to 0.1% and clamped to 0-100.
export const roundPercentWindow = ([from, to]: TimeWindow): TimeWindow => [
  Math.max(0, Math.round(from * 10) / 10),
  Math.min(100, Math.round(to * 10) / 10),
];

export const samePercentWindow = (a: TimeWindow | null, b: TimeWindow | null) =>
  a === b || (!!a && !!b && Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05);

// A selection the user moved on the map, and the URL windows it belongs to.
type Moved = {
  // "run" (time window), or "lap:<id>" (percent window of that lap): a move only
  // counts on the lap it was made on.
  scope: string;
  selection: TrackSelection;
  // The committed window when the move started.
  base: TimeWindow | null;
  // Once committed: the clamped window written to the URL.
  sent?: TimeWindow | null;
};

/**
 * Holds the selection locally while it's dragged, and commits it to the URL on
 * release. Other panels only read the committed window, so nothing is broadcast
 * mid-drag: no draft to clamp, cancel or clean up.
 *
 * Otherwise the selection is worked out from the URL during render, so it's
 * there on the first frame the track is. The URL holds the committed window
 * clamped to the run (an edge past the start or end is cut off), so it can't
 * always give back the car time: the map keeps the exact selection it moved
 * while the URL still holds the window that move produced, and goes back to the
 * URL's when it changes for another reason (lap selection, a reset, Back, a
 * pasted link).
 */
export function useTrackSelection(track: Track | null, lapScope: LapScope | null = null) {
  const { timeline } = useDashboardRun();
  const timeWindow = useCommittedWindow();
  const percentWindow = usePercentWindow();
  const { commitWindow, commitPercentWindow } = useDashboardActions();

  // Everything below works the same in both modes, on the mode's own window.
  const lap = lapScope?.lap ?? null;
  const lapPercent = lapScope?.lapPercent;
  const scope = lap ? `lap:${lap.id}` : "run";
  const committed = lap ? percentWindow : timeWindow;
  const same = lap ? samePercentWindow : sameWindow;

  const [moved, setMoved] = useState<Moved | null>(null);

  const fromUrl = useMemo(() => {
    if (!track) return null;
    if (lap && lapPercent) {
      // The percent window where this lap is inside it; the whole lap without one
      // (or if the lap never reaches it, e.g. a partial first lap).
      const span = committed ? lapPercentSpan(track, lap, committed, lapPercent) : null;
      return span ? withinLap(track, lap, selectionFor(track, span)) : wholeLap(track, lap);
    }
    return committed ? selectionFor(track, committed) : defaultSelection(track);
  }, [track, lap, lapPercent, committed]);
  // Before a commit, the move belongs to the window it started from; after, to
  // the one it wrote (and not the old one, so Back to it shows that window).
  const ownsUrl =
    moved !== null &&
    moved.scope === scope &&
    (moved.sent !== undefined ? same(moved.sent, committed) : same(moved.base, committed));
  const selection = track && ownsUrl ? moved.selection : fromUrl;

  // Mirrors `selection` for pointer handlers, which run between renders.
  const selectionRef = useRef<TrackSelection | null>(selection);
  useLayoutEffect(() => {
    selectionRef.current = selection;
  });

  const update = useCallback(
    (next: TrackSelection) => {
      // Lap mode: the slider can't leave the lap.
      const kept = track && lap ? withinLap(track, lap, next) : next;
      selectionRef.current = kept;
      setMoved({ scope, selection: kept, base: committed });
    },
    [track, lap, scope, committed],
  );

  const commit = useCallback(() => {
    const current = selectionRef.current;
    if (!current || !track) return;
    const range = selectionWindow(track, current);

    if (lap && lapPercent) {
      // The lap percent at each end of the window.
      const a = lapPercentAt(track, lap, range[0], lapPercent);
      const b = lapPercentAt(track, lap, range[1], lapPercent);
      if (a === null || b === null || a === b) return;
      const target = roundPercentWindow([Math.min(a, b), Math.max(a, b)]);
      setMoved({ scope, selection: current, base: committed, sent: target });
      if (!same(target, committed)) commitPercentWindow(target);
      return;
    }

    // commitWindow clamps the same way; remember the result to recognise it above.
    const target = timeline ? clampWindow(range, timeline.durationMs) : range;
    setMoved({ scope, selection: current, base: committed, sent: target });
    // Unchanged (a click on the car without moving it): don't write the same URL.
    if (!same(target, committed)) commitWindow(range);
  }, [track, lap, lapPercent, scope, timeline, committed, same, commitWindow, commitPercentWindow]);

  return {
    // Null only while there's no track.
    selection,
    selectionRef,
    // Moves the selection on the map only. Other panels see it once committed.
    update,
    commit,
    // False until a window is in the URL: the default (±100 m, or the whole lap in
    // lap mode) is only a suggestion.
    applied: committed !== null,
  };
}

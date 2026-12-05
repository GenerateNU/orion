import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDashboardActions, usePercentWindow } from "@features/dashboard/state/useDashboard";
import type { TimeWindow } from "@features/dashboard/utils/time";
import { wrapPercent } from "@features/dashboard/utils/trackmap";
import { roundPercentWindow, samePercentWindow } from "./useTrackSelection";

// Lap mode's slider on the ideal lap: the arrow at `center` percent and `half`
// percent of the lap either side of it, so the window is [center - half,
// center + half]. It works in lap percent throughout, the same units as ?p= and
// the lap charts, so it moves smoothly along the line with no recorded points to
// snap to.
export type PercentSelection = { center: number; half: number };

// The shortest window, in lap percent each side of the arrow.
const MIN_HALF = 0.25;
// No window yet: the whole lap, arrow halfway round.
const WHOLE_LAP: PercentSelection = { center: 50, half: 50 };

export const percentSelectionWindow = ({ center, half }: PercentSelection): TimeWindow => [
  center - half,
  center + half,
];

// The lap is a loop: the arrow wraps round into [0, 100), and the window may run
// through the start/finish line (from < 0 or to > 100). At least MIN_HALF each
// side, and at most the whole lap.
export function clampPercentSelection({ center, half }: PercentSelection): PercentSelection {
  const h = Math.min(Math.max(half, MIN_HALF), 50);
  return { center: wrapPercent(center), half: h };
}

const selectionFor = ([from, to]: TimeWindow): PercentSelection =>
  clampPercentSelection({ center: (from + to) / 2, half: (to - from) / 2 });

// A selection moved on the map, and the ?p= it belongs to: the window when the
// move started, then the one it wrote. Another change to ?p= (a graph zoom, Back)
// replaces it.
type Moved = { selection: PercentSelection; base: TimeWindow | null };

/**
 * Holds the slider while it's dragged and writes ?p= on release, like
 * useTrackSelection does for the time window. It keeps the exact selection it
 * moved while ?p= holds the rounded window that move wrote.
 */
export function useIdealSlider() {
  const committed = usePercentWindow();
  const { commitPercentWindow } = useDashboardActions();
  const [moved, setMoved] = useState<Moved | null>(null);

  const fromUrl = useMemo(() => (committed ? selectionFor(committed) : WHOLE_LAP), [committed]);
  const selection = moved && samePercentWindow(moved.base, committed) ? moved.selection : fromUrl;

  // Mirrors `selection` for pointer handlers, which run between renders.
  const selectionRef = useRef(selection);
  useLayoutEffect(() => {
    selectionRef.current = selection;
  });

  const update = useCallback(
    (next: PercentSelection) => {
      const kept = clampPercentSelection(next);
      selectionRef.current = kept;
      setMoved({ selection: kept, base: committed });
    },
    [committed],
  );

  const commit = useCallback(() => {
    const current = selectionRef.current;
    const target = roundPercentWindow(percentSelectionWindow(current));
    setMoved({ selection: current, base: target });
    // Unchanged (a click on the arrow without moving it): don't write the same URL.
    if (!samePercentWindow(target, committed)) commitPercentWindow(target);
  }, [committed, commitPercentWindow]);

  return {
    selection,
    selectionRef,
    update,
    commit,
    // False until a window is in ?p=: the whole lap is only a starting point.
    applied: committed !== null,
  };
}

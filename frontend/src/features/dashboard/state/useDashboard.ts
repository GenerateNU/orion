import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useStore } from "zustand";
import type { LapResponse } from "@schemas/lap.schema";
import type { RunResponse } from "@schemas/run.schema";
import { runDataKeys, runKeys } from "@api/queryKeys";
import { useRun } from "@hooks/useRuns";
import { useRunLaps } from "@hooks/useRunLaps";
import { useDashboardStoreApi } from "@features/dashboard/state/dashboardStore";
import type { DashboardSearch, PercentWindow } from "@features/dashboard/utils/search";
import {
  clampWindow,
  runTimeline,
  type RunTime,
  type TimeWindow,
} from "@features/dashboard/utils/time";

// The dashboard's state API. Panels read and change shared state only through
// these hooks, so a field can move between the URL and the store without
// touching any panel:
//   URL search params  laps, committed window  (durable, shareable, back/forward)
//   dashboardStore     hover, draft window, active lap  (transient)
// Every lap is picked by default. With laps picked the window is a percent of the
// lap (?p=); with none picked (?laps=none) it's a time window (?t=)
// (utils/search.ts).

const dashboardRoute = getRouteApi("/runs/$runId/dashboard");

const NO_LAPS: readonly number[] = [];

const toLapIds = (laps: LapResponse[]): number[] => laps.map((lap) => lap.lap_id);

// The opened run and its timeline (the reference for every RunTime).
export const useDashboardRun = () => {
  const { runId } = dashboardRoute.useParams();
  const { run, runIsLoading, runError } = useRun(runId);
  const timeline = useMemo(() => (run ? runTimeline(run) : null), [run]);
  return { runId, run, timeline, runIsLoading, runError };
};

// The picked laps, ascending. With no ?laps= that's every lap of the run (empty
// until the laps load, or if the run has none); ?laps=none picks none.
export const useSelectedLaps = (): readonly number[] => {
  const { runId } = dashboardRoute.useParams();
  const laps = dashboardRoute.useSearch({ select: (search) => search.laps });
  const { runLaps: allLapIds } = useRunLaps(runId, { select: toLapIds });
  if (laps === "none") return NO_LAPS;
  return laps ?? allLapIds ?? NO_LAPS;
};

// The percent window set by commitPercentWindow while laps are picked; null is
// the whole lap. Null too, and unused, while no lap is picked.
export const usePercentWindow = (): PercentWindow | null => {
  const lapMode = useSelectedLaps().length > 0;
  const p = dashboardRoute.useSearch({ select: (search) => search.p ?? null });
  return lapMode ? p : null;
};

// The picked lap the lap stepper moves: the last one picked, else the highest
// picked. Null when no lap is picked.
export const useActiveLap = (): number | null => {
  const laps = useSelectedLaps();
  const active = useStore(useDashboardStoreApi(), (state) => state.activeLap);
  if (laps.length === 0) return null;
  return active !== null && laps.includes(active) ? active : laps[laps.length - 1];
};

// The time window set by commitWindow; null is the whole run. Unused while laps
// are picked. The data
// hooks fetch it themselves (data/useDashboardData.ts, scope "detail").
export const useCommittedWindow = (): TimeWindow | null =>
  dashboardRoute.useSearch({ select: (search) => search.t ?? null });

// The window to draw: the brush being dragged if any, else the committed one.
// For drawing and zooming only: draw it from data already loaded. Nothing takes
// it to fetch, so a drag never sends requests; commitWindow on release does.
export const useVisibleWindow = (): TimeWindow | null => {
  const draft = useStore(useDashboardStoreApi(), (state) => state.draftWindow);
  const committed = useCommittedWindow();
  return draft ?? committed;
};

// The graph tab named in ?view=, if any. It may not exist (a stale link): callers
// fall back to the saved active tab.
export const useGraphView = (): string | undefined =>
  dashboardRoute.useSearch({ select: (search) => search.view });

// For React-rendered highlights (lap list rows). Fast-moving hover time has no
// hook like this on purpose: use useHoverTimeSubscription.
export const useHoverLap = (): number | null =>
  useStore(useDashboardStoreApi(), (state) => state.hoverLap);

// Calls `onChange` whenever the hovered run time changes, outside React rendering,
// so charts and the map can move a crosshair or marker imperatively without
// re-rendering on every pointer move.
export const useHoverTimeSubscription = (onChange: (time: RunTime | null) => void) => {
  const store = useDashboardStoreApi();
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(
    () =>
      store.subscribe((state, previous) => {
        if (state.hoverTime !== previous.hoverTime) onChangeRef.current(state.hoverTime);
      }),
    [store],
  );
};

// Like useHoverTimeSubscription, for the lap percent under the pointer in a %
// chart (while laps are picked).
export const useHoverPercentSubscription = (onChange: (percent: number | null) => void) => {
  const store = useDashboardStoreApi();
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(
    () =>
      store.subscribe((state, previous) => {
        if (state.hoverPercent !== previous.hoverPercent) onChangeRef.current(state.hoverPercent);
      }),
    [store],
  );
};

// For the GPS switch itself. The map layer it controls uses
// useShowGpsSubscription instead, so toggling never re-renders the map.
export const useShowGps = (): boolean => useStore(useDashboardStoreApi(), (state) => state.showGps);

// Calls `onChange` when the GPS switch is toggled, without re-rendering. Read
// the current value with the returned getter (e.g. for the first render).
export const useShowGpsSubscription = (onChange: (show: boolean) => void) => {
  const store = useDashboardStoreApi();
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(
    () =>
      store.subscribe((state, previous) => {
        if (state.showGps !== previous.showGps) onChangeRef.current(state.showGps);
      }),
    [store],
  );
  return useCallback(() => store.getState().showGps, [store]);
};

// Stable callbacks that change the shared state. They read run and lap data from
// the query cache when called, so using them doesn't subscribe a panel to it.
export const useDashboardActions = () => {
  const { runId } = dashboardRoute.useParams();
  const navigate = dashboardRoute.useNavigate();
  const store = useDashboardStoreApi();
  const queryClient = useQueryClient();

  return useMemo(() => {
    const timeline = () => {
      const run = queryClient.getQueryData<RunResponse>(runKeys.detail(runId));
      return run ? runTimeline(run) : null;
    };

    // Every lap id of the run, in lap order; empty until the laps are loaded.
    const allLapIds = () =>
      (queryClient.getQueryData<LapResponse[]>(runDataKeys.laps(runId)) ?? []).map(
        (lap) => lap.lap_id,
      );

    // The picked laps as ?laps= says (see useSelectedLaps).
    const pickedLaps = (laps: DashboardSearch["laps"]): readonly number[] =>
      laps === "none" ? NO_LAPS : (laps ?? allLapIds());

    // Lap changes add a history entry, so Back undoes them. Picking laps switches
    // to the percent window (the time window is dropped); picking none switches
    // back to the whole run over time. Every lap picked is written as no ?laps=,
    // the default.
    const setLaps = (update: (laps: readonly number[]) => readonly number[]) => {
      store.getState().setDraftWindow(null);
      navigate({
        search: (prev: DashboardSearch): DashboardSearch => {
          const laps = [...new Set(update(pickedLaps(prev.laps)))].sort((a, b) => a - b);
          const picked = laps.length > 0;
          const all = allLapIds();
          const isAll = laps.length === all.length && all.every((id) => laps.includes(id));
          return {
            ...prev,
            laps: !picked ? "none" : isAll ? undefined : laps,
            t: undefined,
            p: picked ? prev.p : undefined,
          };
        },
        resetScroll: false,
      });
    };

    // Percent window changes replace the history entry, like time window changes.
    const setPercentWindow = (window: PercentWindow | null) => {
      const p = window && clampPercent(window);
      navigate({
        search: (prev: DashboardSearch): DashboardSearch => ({ ...prev, p: p ?? undefined }),
        replace: true,
        resetScroll: false,
      });
    };

    // Window changes replace the history entry, so a drag doesn't fill history.
    const setWindow = (window: TimeWindow | null) => {
      store.getState().setDraftWindow(null);
      const runTimes = timeline();
      // Stored exactly (clamped, whole ms). Fetches snap it themselves
      // (useDashboardData), so this doesn't cost cache hits.
      const t = window && runTimes ? clampWindow(window, runTimes.durationMs) : window;
      navigate({
        search: (prev: DashboardSearch): DashboardSearch => ({ ...prev, t: t ?? undefined }),
        replace: true,
        resetScroll: false,
      });
    };

    return {
      // Picking laps compares them over % of the lap; an empty list shows the whole run.
      selectLaps: (lapIds: readonly number[]) => setLaps(() => lapIds),
      // Back to the default: every lap.
      selectAllLaps: () => setLaps(() => allLapIds()),
      // A lap picked here becomes the active lap (the one the stepper moves).
      // Unpicking it leaves it set, which useActiveLap then ignores.
      toggleLap: (lapId: number) => {
        store.getState().setActiveLap(lapId);
        setLaps((laps) =>
          laps.includes(lapId) ? laps.filter((id) => id !== lapId) : [...laps, lapId],
        );
      },
      // Swaps the picked lap `active` for the nearest unpicked lap before (-1) or
      // after (+1) it, which becomes the active lap. False (and nothing changes)
      // at either end of the run.
      moveLap: (picked: readonly number[], active: number, step: -1 | 1): boolean => {
        const target = nextUnpickedLap(allLapIds(), picked, active, step);
        if (target === null) return false;
        store.getState().setActiveLap(target);
        setLaps((laps) => [...laps.filter((id) => id !== active), target]);
        return true;
      },
      // On release of a % drag (charts or map): written to the URL.
      commitPercentWindow: (window: PercentWindow) => setPercentWindow(window),
      resetPercentWindow: () => setPercentWindow(null),
      // While a brush is dragged: panels redraw from loaded data, nothing is fetched.
      previewWindow: (window: TimeWindow) => store.getState().setDraftWindow(window),
      // On release: clamped, written to the URL, and the detail data fetched.
      commitWindow: (window: TimeWindow) => setWindow(window),
      resetWindow: () => setWindow(null),
      // Switching graph tabs replaces the history entry, like a window change.
      setGraphView: (view: string) =>
        navigate({
          search: (prev: DashboardSearch): DashboardSearch => ({ ...prev, view }),
          replace: true,
          resetScroll: false,
        }),
      setHoverTime: (time: RunTime | null) => store.getState().setHoverTime(time),
      setHoverPercent: (percent: number | null) => store.getState().setHoverPercent(percent),
      setHoverLap: (lap: number | null) => store.getState().setHoverLap(lap),
      setShowGps: (show: boolean) => store.getState().setShowGps(show),
    };
  }, [runId, navigate, store, queryClient]);
};

// The nearest lap before (-1) or after (+1) `active` that isn't picked, or null.
export function nextUnpickedLap(
  lapIds: readonly number[],
  picked: readonly number[],
  active: number,
  step: -1 | 1,
): number | null {
  let i = lapIds.indexOf(active);
  if (i < 0) return null;
  for (i += step; i >= 0 && i < lapIds.length; i += step) {
    if (!picked.includes(lapIds[i])) return lapIds[i];
  }
  return null;
}

// Ordered, clamped to 0–100 and rounded to 0.01%. Null for the whole lap, or a
// window too thin to keep.
function clampPercent(window: PercentWindow): PercentWindow | null {
  const round = (v: number) => Math.round(Math.min(Math.max(v, 0), 100) * 100) / 100;
  const start = round(Math.min(window[0], window[1]));
  const end = round(Math.max(window[0], window[1]));
  if (end <= start || (start === 0 && end === 100)) return null;
  return [start, end];
}

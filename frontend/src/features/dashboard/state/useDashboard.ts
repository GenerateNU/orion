import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useStore } from "zustand";
import type { MetricsResponse } from "@schemas/metrics.schema";
import type { RunResponse } from "@schemas/run.schema";
import { runDataKeys, runKeys } from "@api/queryKeys";
import { useRun } from "@hooks/useRuns";
import {
  useDashboardStoreApi,
  type DashboardInteraction,
} from "@features/dashboard/state/dashboardStore";
import { activeLapOf, lapsFromMetrics, lapsToWindow } from "@features/dashboard/utils/laps";
import type { DashboardSearch } from "@features/dashboard/utils/search";
import { canonicalPercentWindow } from "@features/dashboard/utils/trackmap";
import {
  clampWindow,
  sameWindow,
  zoomWindow,
  runTimeline,
  type RunTime,
  type TimeWindow,
} from "@features/dashboard/utils/time";

// The dashboard's state API. Panels read and change shared state only through
// these hooks, so a field can move between the URL and the store without
// touching any panel:
//   URL search params  laps, active lap, committed windows, graph tab
//                      (durable, shareable, back/forward)
//   dashboardStore     hover, draft window     (transient, up to once a frame)

const dashboardRoute = getRouteApi("/runs/$runId/dashboard");

const NO_LAPS: readonly number[] = [];

// The opened run and its timeline (the reference for every RunTime).
export const useDashboardRun = () => {
  const { runId } = dashboardRoute.useParams();
  const { run, runIsLoading, runError } = useRun(runId);
  const timeline = useMemo(() => (run ? runTimeline(run) : null), [run]);
  return { runId, run, timeline, runIsLoading, runError };
};

export const useSelectedLaps = (): readonly number[] =>
  dashboardRoute.useSearch({ select: (search) => search.laps ?? NO_LAPS });

// The picked lap the lap strip's arrows move; null on the whole run.
export const useActiveLap = (): number | null => {
  const selected = useSelectedLaps();
  const active = dashboardRoute.useSearch({ select: (search) => search.lap ?? null });
  return activeLapOf(selected, active);
};

// The window set by commitWindow / selectLaps; null is the whole run. The data
// hooks fetch it themselves (data/useDashboardData.ts, scope "detail").
export const useCommittedWindow = (): TimeWindow | null =>
  dashboardRoute.useSearch({ select: (search) => search.t ?? null });

// The lap percent window (0-100) while laps are picked (lap mode): what the track
// map's slider sets and the lap charts zoom to. Null is the whole lap.
export const usePercentWindow = (): TimeWindow | null =>
  dashboardRoute.useSearch({ select: (search) => search.p ?? null });

// The window to draw: the brush being dragged if any, else the committed one.
// For drawing and zooming only: draw it from data already loaded. Nothing takes
// it to fetch, so a drag never sends requests; commitWindow on release does.
export const useVisibleWindow = (): TimeWindow | null => {
  const draft = useStore(useDashboardStoreApi(), (state) => state.draftWindow);
  const committed = useCommittedWindow();
  return draft ?? committed;
};

// How far zooming out may go: the window set when the zoom started (null: the whole
// run). Any other window change (brush, laps, track map, reset) starts a new zoom.
const zoomLimit = (zoom: DashboardInteraction["zoom"], committed: TimeWindow | null) =>
  zoom && sameWindow(zoom.at, committed) ? zoom.base : committed;

export const useZoomLimit = (): TimeWindow | null => {
  const zoom = useStore(useDashboardStoreApi(), (state) => state.zoom);
  return zoomLimit(zoom, useCommittedWindow());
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

// Subscribes a chart to the dragged car's position (carCursor), for its
// `subscribeMarker`: stable per run, called outside React rendering.
export const useCarCursorSubscribe = () => {
  const store = useDashboardStoreApi();
  return useCallback(
    (onChange: (x: number | null) => void) =>
      store.subscribe((state, previous) => {
        if (state.carCursor !== previous.carCursor) onChange(state.carCursor);
      }),
    [store],
  );
};

// Lap mode's useHoverTimeSubscription: the hovered lap percent.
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

    // The span of the laps; the current window when lap times aren't loaded.
    const windowForLaps = (lapIds: readonly number[], current: TimeWindow | undefined) => {
      if (lapIds.length === 0) return undefined;
      const metrics = queryClient.getQueryData<MetricsResponse>(runDataKeys.metrics(runId));
      const runTimes = timeline();
      if (!metrics || !runTimes) return current;
      return lapsToWindow(lapsFromMetrics(metrics, runTimes), lapIds) ?? current;
    };

    // Lap changes add a history entry, so Back undoes them.
    // At least one lap always stays picked, so an empty list is ignored. The
    // active lap is written in the same navigation, kept only among 2+ picked laps.
    const setLaps = (lapIds: readonly number[], active?: number, replace = false) => {
      const laps = [...new Set(lapIds)].sort((a, b) => a - b);
      if (laps.length === 0) return;
      store.getState().setDraftWindow(null);
      const lap =
        laps.length > 1 && active !== undefined && laps.includes(active) ? active : undefined;
      navigate({
        search: (prev: DashboardSearch): DashboardSearch => ({
          ...prev,
          laps,
          lap,
          t: windowForLaps(laps, prev.t),
        }),
        replace,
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

    // One zoom step. `step` gets the window shown, the limit and the run length, and
    // returns the new window, null for back at the limit; the limit is kept for the next step.
    const zoom = (
      step: (
        current: TimeWindow | null,
        limit: TimeWindow | null,
        durationMs: number,
      ) => TimeWindow | null,
    ) => {
      const runTimes = timeline();
      if (!runTimes) return;
      const { draftWindow, zoom: last, setDraftWindow, setZoom } = store.getState();
      setDraftWindow(null);
      navigate({
        search: (prev: DashboardSearch): DashboardSearch => {
          const base = zoomLimit(last, prev.t ?? null);
          const next = step(draftWindow ?? prev.t ?? null, base, runTimes.durationMs);
          const t = next ? clampWindow(next, runTimes.durationMs) : base;
          setZoom({ base, at: t });
          return { ...prev, t: t ?? undefined };
        },
        replace: true,
        resetScroll: false,
      });
    };
    // Percent window changes replace the history entry too, like setWindow.
    const setPercentWindow = (window: TimeWindow | null) =>
      navigate({
        search: (prev: DashboardSearch): DashboardSearch => ({
          ...prev,
          // Centred on the picked lap and rounded to 0.1% (canonicalPercentWindow):
          // it may run up to half a lap past 0% or 100%, through the start/finish line.
          p: window ? canonicalPercentWindow(window) : undefined,
        }),
        replace: true,
        resetScroll: false,
      });

    return {
      // Selecting laps also zooms to their span. An empty list is ignored: at
      // least one lap stays picked. `active` is the lap the arrows move next.
      selectLaps: (lapIds: readonly number[], active?: number) => setLaps(lapIds, active),
      // The lap picked when the dashboard opens with none in the URL. Replaces the
      // history entry, so Back doesn't return to "no lap".
      selectDefaultLap: (lapId: number) => setLaps([lapId], lapId, true),
      // While a brush is dragged: panels redraw from loaded data, nothing is fetched.
      previewWindow: (window: TimeWindow) => store.getState().setDraftWindow(window),
      // On release: clamped, written to the URL, and the detail data fetched.
      commitWindow: (window: TimeWindow) => setWindow(window),
      resetWindow: () => setWindow(null),
      // Wheel zoom, once scrolling stops: `next` from inside useZoomLimit, null back at it.
      zoomTo: (next: TimeWindow | null) => zoom(() => next),
      // Zoom buttons: scale the window about its centre (factor < 1 zooms in).
      zoomBy: (factor: number) =>
        zoom((current, limit, durationMs) => zoomWindow(current, limit ?? [0, durationMs], factor)),
      // Lap mode: the window is a stretch of the lap, in lap percent.
      commitPercentWindow: (window: TimeWindow) => setPercentWindow(window),
      resetPercentWindow: () => setPercentWindow(null),
      // Lap mode's zoom buttons: scale the percent window about its centre, zooming out no
      // further than `limit` (null: the whole lap).
      zoomPercentBy: (factor: number, limit: TimeWindow | null) =>
        navigate({
          search: (prev: DashboardSearch): DashboardSearch => {
            const current = prev.p ?? [0, 100];
            const center = (current[0] + current[1]) / 2;
            // No limit: a whole lap round the window's centre, so a window through the
            // start/finish line isn't pushed back inside 0-100%.
            const next = zoomWindow(current, limit ?? [center - 50, center + 50], factor) ?? limit;
            return { ...prev, p: next ? canonicalPercentWindow(next) : undefined };
          },
          replace: true,
          resetScroll: false,
        }),
      // Switching graph tabs replaces the history entry, like a window change.
      setGraphView: (view: string) =>
        navigate({
          search: (prev: DashboardSearch): DashboardSearch => ({ ...prev, view }),
          replace: true,
          resetScroll: false,
        }),
      setHoverTime: (time: RunTime | null) => store.getState().setHoverTime(time),
      setHoverPercent: (percent: number | null) => store.getState().setHoverPercent(percent),
      setCarCursor: (x: number | null) => store.getState().setCarCursor(x),
      setHoverLap: (lap: number | null) => store.getState().setHoverLap(lap),
      setShowGps: (show: boolean) => store.getState().setShowGps(show),
    };
  }, [runId, navigate, store, queryClient]);
};

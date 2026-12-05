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
import { lapsFromMetrics, lapsToWindow } from "@features/dashboard/utils/laps";
import type { DashboardSearch } from "@features/dashboard/utils/search";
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
//   URL search params  laps, committed window  (durable, shareable, back/forward)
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

// The window set by commitWindow / selectLaps; null is the whole run. The data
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
    const setLaps = (update: (laps: readonly number[]) => readonly number[]) => {
      store.getState().setDraftWindow(null);
      navigate({
        search: (prev: DashboardSearch): DashboardSearch => {
          const laps = [...new Set(update(prev.laps ?? NO_LAPS))].sort((a, b) => a - b);
          return {
            ...prev,
            laps: laps.length > 0 ? laps : undefined,
            t: windowForLaps(laps, prev.t),
          };
        },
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

    return {
      // Selecting laps also zooms to their span; an empty list shows the whole run.
      selectLaps: (lapIds: readonly number[]) => setLaps(() => lapIds),
      toggleLap: (lapId: number) =>
        setLaps((laps) =>
          laps.includes(lapId) ? laps.filter((id) => id !== lapId) : [...laps, lapId],
        ),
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
      // Switching graph tabs replaces the history entry, like a window change.
      setGraphView: (view: string) =>
        navigate({
          search: (prev: DashboardSearch): DashboardSearch => ({ ...prev, view }),
          replace: true,
          resetScroll: false,
        }),
      setHoverTime: (time: RunTime | null) => store.getState().setHoverTime(time),
      setHoverLap: (lap: number | null) => store.getState().setHoverLap(lap),
      setShowGps: (show: boolean) => store.getState().setShowGps(show),
    };
  }, [runId, navigate, store, queryClient]);
};

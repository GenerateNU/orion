import { useCallback, useMemo } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import type { MetricsResponse } from "@schemas/metrics.schema";
import type {
  LapSensorDataResponse,
  SensorDataResponse,
  SensorSeries,
} from "@schemas/sensor.schema";
import type { StateDataResponse } from "@schemas/state.schema";
import { useMetrics } from "@hooks/useMetrics";
import { useIdealLap } from "@hooks/useIdealLap";
import { useLapSensorData, useSensorData } from "@hooks/useSensors";
import { useStateEstimation } from "@hooks/useStateEstimation";
import {
  useCommittedWindow,
  useDashboardRun,
  useSelectedLaps,
} from "@features/dashboard/state/useDashboard";
import { lapsFromMetrics, type Lap } from "@features/dashboard/utils/laps";
import { snapWindow, toIsoRange, type TimeWindow } from "@features/dashboard/utils/time";

// The data panels draw, for the opened run. Each hook wraps an API hook from
// hooks/ (one per backend route): windows go out as ISO ranges, and panels asking
// for the same scope share one request and one cache entry.
//
// Trace data is held once, in the query cache. The schemas parse each time axis
// into a Float64Array of epoch ms as the response arrives, and `select` hands
// panels those cached arrays by reference, never a copy, with the run's `startMs`:
//   RunTime of point i = time[i] - startMs
// Apply it where it's needed (axis labels, hover: setHoverTime(epochX - startMs))
// rather than mapping the array.
//
// Panels never pass a window: they pick a DataScope and the hook reads the
// committed window from the URL itself. Time bounds change only through
// useDashboardActions (commitWindow, selectLaps), and a brush drag
// (useVisibleWindow) can't trigger fetches. While a new window loads, the previous
// one's data stays (`isPlaceholderData`).
//
// TODO(backend): /state and /sensors/data don't downsample yet (no `max_points`),
// so a whole-run request returns every row (100 Hz for state). Add max_points
// before panels fetch the overview.

// "overview": the whole run, e.g. under a brush; one cache entry per run.
// "detail":   the committed window; the whole run (same entry) when none is set.
export type DataScope = "overview" | "detail";

// The window a scope fetches. Snapped and clamped here, so a hand-edited URL
// shares cache entries with windows set through commitWindow.
const useFetchWindow = (scope: DataScope): TimeWindow | null => {
  const { timeline } = useDashboardRun();
  const committed = useCommittedWindow();
  const durationMs = timeline?.durationMs;
  return useMemo(() => {
    if (scope === "overview" || !committed) return null;
    return durationMs === undefined ? committed : snapWindow(committed, durationMs);
  }, [scope, committed, durationMs]);
};

export const useLaps = () => {
  const { runId, timeline } = useDashboardRun();
  const select = useCallback(
    (metrics: MetricsResponse): Lap[] => (timeline ? lapsFromMetrics(metrics, timeline) : []),
    [timeline],
  );
  const { metrics, metricsIsLoading, metricsError } = useMetrics(runId, {
    select,
    enabled: !!timeline,
  });
  return { laps: metrics, lapsIsLoading: metricsIsLoading, lapsError: metricsError };
};

// Lap mode: the run has laps and its positions have lap percents (the pipeline's
// lap progress step). The track map then draws only the picked laps, its slider
// sets a lap percent window (?p=), and the charts plot each picked lap against lap
// percent. A run without lap percents shows the run over time instead: one with no
// laps, or (until the pipeline handles them) fewer than 3. Once a run gets lap
// percents, it switches over by itself.
//
// Undefined until that's known (laps and positions loading): show a loading state
// rather than starting in the wrong mode.
export const useLapMode = (): boolean | undefined => {
  const { laps, lapsError } = useLaps();
  const selectedLaps = useSelectedLaps();
  const hasLapPercents = useRunHasLapPercents();
  if (lapsError) return false;
  if (laps === undefined) return undefined;
  if (laps.length === 0) return false;
  if (hasLapPercents === undefined) return undefined;
  if (!hasLapPercents) return false;
  // A lap is always picked: until the lap strip picks lap 1, not known yet.
  return selectedLaps.length > 0 ? true : undefined;
};

// A fact about the run's whole-run positions; undefined while loading. Reads the
// positions the track map loads (the same request and cache entry as
// useRunPositions("overview")), so it costs no extra request.
const useRunPositionsFact = (select: (data: StateDataResponse) => boolean) => {
  const { runId, timeline } = useDashboardRun();
  const range = useMemo(
    () => (timeline ? toIsoRange(timeline, null, "naive") : undefined),
    [timeline],
  );
  return useStateEstimation(runId, range, { select });
};

const hasAnyLapPercent = (data: StateDataResponse) =>
  data.lap_percent.some((percent) => percent !== null);

// Whether any of the run's positions has a lap percent; undefined while loading.
const useRunHasLapPercents = (): boolean | undefined => {
  const { stateData, stateDataError } = useRunPositionsFact(hasAnyLapPercent);
  return stateDataError ? false : stateData;
};

const hasAnyPosition = (data: StateDataResponse) => data.time.length > 0;

// Whether the pipeline estimated any of the run's positions; undefined while
// loading. False for a run with sensor data only (its state step failed, e.g. the
// GPS never found its location): the dashboard then has no track map or lap strip. True on
// an error, so the track map stays to show it.
export const useRunHasPositions = (): boolean | undefined => {
  const { stateData, stateDataError } = useRunPositionsFact(hasAnyPosition);
  return stateDataError ? true : stateData;
};

// Lap mode's track: the run's ideal lap, the line lap percents are measured along.
// Undefined until loaded, and for runs without one (fewer than 3 laps).
export const useRunIdealLap = () => {
  const { runId } = useDashboardRun();
  const lapMode = useLapMode();
  const { idealLap } = useIdealLap(runId, { enabled: lapMode === true });
  return idealLap;
};

export type RunPositions = {
  // The run's start in epoch ms: RunTime = time[i] - startMs.
  startMs: number;
  // Epoch ms, ascending. The cached array: read it, don't mutate it.
  time: Float64Array;
  // [latitude, longitude], same length as `time`.
  positions: [number, number][];
  // Lap percent (0-100) of each position, same length as `time`; null off track
  // or when the run has no lap percents.
  lapPercent: (number | null)[];
};

export const useRunPositions = (scope: DataScope) => {
  const { runId, timeline } = useDashboardRun();
  // Queries only run once the timeline is known, so `select` never sees the 0.
  const startMs = timeline?.startMs ?? 0;
  const window = useFetchWindow(scope);
  const range = useMemo(
    () => (timeline ? toIsoRange(timeline, window, "naive") : undefined),
    [timeline, window],
  );
  const select = useCallback(
    (data: StateDataResponse): RunPositions => ({
      startMs,
      time: data.time,
      positions: data.positions,
      lapPercent: data.lap_percent,
    }),
    [startMs],
  );
  const { stateData, stateDataIsLoading, stateDataIsPlaceholderData, stateDataError } =
    useStateEstimation(runId, range, { select, placeholderData: keepPreviousData });
  return {
    positions: stateData,
    positionsIsLoading: stateDataIsLoading,
    positionsIsPlaceholderData: stateDataIsPlaceholderData,
    positionsError: stateDataError,
  };
};

export type SensorTraces = {
  // The run's start in epoch ms: RunTime = series[name].time[i] - startMs.
  startMs: number;
  // Keyed by `dataTypeName`. Each series' `time` is epoch ms (the cached
  // Float64Array) and `values[i]` is Penelope's unnamed `values[]` per reading,
  // e.g. [lat, lon] for TPU/GPS/Location.
  series: Record<string, SensorSeries>;
};

// Raw readings straight from Penelope, keyed by `dataTypeName` (list them with
// useSensors). Keep `sensors` stable (a constant or memo). Needs Penelope
// reachable (VPN), unlike the pipeline outputs above.
export const useSensorTrace = (sensors: readonly string[], scope: DataScope) => {
  const { runId, timeline } = useDashboardRun();
  // Queries only run once the timeline is known, so `select` never sees the 0.
  const startMs = timeline?.startMs ?? 0;
  const window = useFetchWindow(scope);
  const range = useMemo(
    () =>
      timeline
        ? { sensors: [...sensors].sort(), ...toIsoRange(timeline, window, "utc") }
        : undefined,
    [timeline, window, sensors],
  );
  const select = useCallback(
    (data: SensorDataResponse): SensorTraces => ({ startMs, series: data.series }),
    [startMs],
  );
  const { sensorData, sensorDataIsLoading, sensorDataIsPlaceholderData, sensorDataError } =
    useSensorData(runId, range, { select, placeholderData: keepPreviousData });
  return {
    trace: sensorData,
    traceIsLoading: sensorDataIsLoading,
    traceIsPlaceholderData: sensorDataIsPlaceholderData,
    traceError: sensorDataError,
  };
};

// One lap's readings of a sensor by lap percent: `values[i]` at `percent[i]`,
// ascending. Readings with no value are left out.
export type LapTrace = {
  lapId: number;
  percent: number[];
  values: number[];
};

// Each of `lapIds`' readings of `sensor` (its first value) by lap percent, for
// comparing laps. Keep `lapIds` stable (the URL's list, or a memo).
export const useLapSensorTraces = (sensor: string, lapIds: readonly number[]) => {
  const { runId } = useDashboardRun();
  const range = useMemo(() => ({ sensors: [sensor], lap_ids: [...lapIds] }), [sensor, lapIds]);
  const select = useCallback(
    (data: LapSensorDataResponse): LapTrace[] =>
      data.flatMap((response): LapTrace[] => {
        const series = response.series[sensor];
        if (!series) return [];
        const points = series.values
          .map((value, i) => [series.lap_percent[i], value[0]] as const)
          .filter(
            (point): point is readonly [number, number] => point[0] != null && point[1] != null,
          )
          .sort((a, b) => a[0] - b[0]);
        return [
          {
            lapId: response.lap_id,
            percent: points.map((p) => p[0]),
            values: points.map((p) => p[1]),
          },
        ];
      }),
    [sensor],
  );
  const {
    lapSensorData,
    lapSensorDataIsLoading,
    lapSensorDataIsPlaceholderData,
    lapSensorDataError,
  } = useLapSensorData(runId, range, { select, placeholderData: keepPreviousData });
  return {
    traces: lapSensorData,
    tracesIsLoading: lapSensorDataIsLoading,
    tracesIsPlaceholderData: lapSensorDataIsPlaceholderData,
    tracesError: lapSensorDataError,
  };
};

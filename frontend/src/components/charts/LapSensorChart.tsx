import { useMemo } from "react";
import { useLapSensorTraces, useLaps } from "@features/dashboard/data/useDashboardData";
import {
  useCarCursorSubscribe,
  useDashboardActions,
  usePercentWindow,
} from "@features/dashboard/state/useDashboard";
import {
  lapNeighbours,
  lapSeries,
  loopSegments,
  withNeighbourIds,
  type PercentTrace,
} from "@features/dashboard/utils/laps";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import type { TimeWindow } from "@features/dashboard/utils/time";
import { TimeSeriesChart, type ChartSeries } from "./TimeSeriesChart";

type LapSensorChartProps = {
  name: string;
  unit: string;
  height: number | "fill";
  wheelZoom?: boolean;
  // How far wheel zoom may zoom out, in lap percent (null: the whole lap).
  zoomLimit?: TimeWindow | null;
  // The picked laps (the URL's list): one line each, in the lap strip's colors.
  lapIds: readonly number[];
};

// Lap mode's chart: one sensor for each picked lap, overlaid by lap percent
// (0-100%), each line in its lap's color. Zooming (drag, double-click to reset)
// sets the lap percent window, the same one the track map's slider sets.
//
// The lap is a loop: a window through the start/finish line (e.g. -5% to 5%) shows
// each lap carrying on from the lap before it (before 0%) and into the lap after
// it (past 100%), the line switching to that lap's color at the line. Those
// neighbours are always fetched, so moving the window across the line never waits
// on a request.
export default function LapSensorChart({
  name,
  unit,
  height,
  wheelZoom,
  zoomLimit = null,
  lapIds,
}: LapSensorChartProps) {
  const { laps } = useLaps();
  const fetchIds = useMemo(() => (laps ? withNeighbourIds(laps, lapIds) : lapIds), [laps, lapIds]);
  const { traces, tracesIsLoading, tracesIsPlaceholderData, tracesError } = useLapSensorTraces(
    name,
    fetchIds,
  );
  const percentWindow = usePercentWindow();
  const { commitPercentWindow, resetPercentWindow, setHoverPercent } = useDashboardActions();
  const subscribeCarCursor = useCarCursorSubscribe();

  const series = useMemo<ChartSeries[]>(() => {
    const byId = new Map((traces ?? []).map((trace) => [trace.lapId, trace]));
    return lapIds.flatMap((lapId): ChartSeries[] => {
      const own = byId.get(lapId);
      if (!own || own.percent.length === 0) return [];
      const { prev, next } = laps ? lapNeighbours(laps, lapId) : { prev: null, next: null };
      const segments = loopSegments(
        own,
        (prev && byId.get(prev.id)) ?? null,
        (next && byId.get(next.id)) ?? null,
      );
      // Each piece in the color of the lap it came from, not the picked lap's:
      // past 100% it's the next lap, so it must not read as this one.
      const piece = (
        suffix: string,
        pieceLapId: number,
        trace: PercentTrace | null,
      ): ChartSeries[] =>
        trace
          ? [
              {
                id: `${name}-lap-${lapId}${suffix}`,
                label: `Lap ${pieceLapId}`,
                unit,
                time: trace.percent,
                values: trace.values,
                series: lapSeries(lapIds, pieceLapId),
              },
            ]
          : [];
      return [
        ...(prev ? piece("-prev", prev.id, segments.prev) : []),
        ...piece("", lapId, segments.own),
        ...(next ? piece("-next", next.id, segments.next) : []),
      ];
    });
  }, [traces, laps, name, unit, lapIds]);

  if (tracesError) return <ErrorState error={tracesError} />;
  if (tracesIsLoading || tracesIsPlaceholderData || !traces) {
    return <LoadingState message="Loading sensor data…" />;
  }
  if (series.length === 0) {
    return <EmptyState message="The picked laps have no readings for this sensor." />;
  }

  return (
    <TimeSeriesChart
      series={series}
      height={height}
      xAxis="track"
      visibleWindow={percentWindow}
      wheelZoom={wheelZoom}
      zoomLimit={zoomLimit}
      // Null is back out at the limit.
      onZoomWindow={(window) => {
        const next = window ?? zoomLimit;
        if (next) commitPercentWindow(next);
        else resetPercentWindow();
      }}
      onCommitWindow={commitPercentWindow}
      onResetWindow={resetPercentWindow}
      onHoverTime={setHoverPercent}
      subscribeMarker={subscribeCarCursor}
    />
  );
}

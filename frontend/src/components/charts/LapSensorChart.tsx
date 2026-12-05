import { useMemo } from "react";
import { useLapSensorTraces, useLaps } from "@features/dashboard/data/useDashboardData";
import { useDashboardActions, usePercentWindow } from "@features/dashboard/state/useDashboard";
import {
  lapNeighbours,
  lapSeries,
  loopTrace,
  withNeighbourIds,
} from "@features/dashboard/utils/laps";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import { TimeSeriesChart, type ChartSeries } from "./TimeSeriesChart";

type LapSensorChartProps = {
  name: string;
  unit: string;
  height: number;
  // The picked laps (the URL's list): one line each, in the lap strip's colors.
  lapIds: readonly number[];
};

// Lap mode's chart: one sensor for each picked lap, overlaid by lap percent
// (0-100%), each line in its lap's color. Zooming (drag, double-click to reset)
// sets the lap percent window, the same one the track map's slider sets.
//
// The lap is a loop: a window through the start/finish line (e.g. -5% to 5%) shows
// each lap carrying on from the lap before it (before 0%) and into the lap after
// it (past 100%). Those neighbours are always fetched, so moving the window across
// the line never waits on a request.
export default function LapSensorChart({ name, unit, height, lapIds }: LapSensorChartProps) {
  const { laps } = useLaps();
  const fetchIds = useMemo(() => (laps ? withNeighbourIds(laps, lapIds) : lapIds), [laps, lapIds]);
  const { traces, tracesIsLoading, tracesIsPlaceholderData, tracesError } = useLapSensorTraces(
    name,
    fetchIds,
  );
  const percentWindow = usePercentWindow();
  const { commitPercentWindow, resetPercentWindow } = useDashboardActions();

  const series = useMemo<ChartSeries[]>(() => {
    const byId = new Map((traces ?? []).map((trace) => [trace.lapId, trace]));
    return lapIds.flatMap((lapId): ChartSeries[] => {
      const own = byId.get(lapId);
      if (!own || own.percent.length === 0) return [];
      const { prev, next } = laps ? lapNeighbours(laps, lapId) : { prev: null, next: null };
      const looped = loopTrace(
        own,
        (prev && byId.get(prev.id)) ?? null,
        (next && byId.get(next.id)) ?? null,
      );
      return [
        {
          id: `${name}-lap-${lapId}`,
          label: `Lap ${lapId}`,
          unit,
          time: looped.percent,
          values: looped.values,
          series: lapSeries(lapIds, lapId),
        },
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
      onCommitWindow={commitPercentWindow}
      onResetWindow={resetPercentWindow}
    />
  );
}

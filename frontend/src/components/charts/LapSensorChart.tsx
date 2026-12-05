import { useMemo } from "react";
import { useLapSensorTraces } from "@features/dashboard/data/useDashboardData";
import { useDashboardActions, usePercentWindow } from "@features/dashboard/state/useDashboard";
import { lapSeries } from "@features/dashboard/utils/laps";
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
export default function LapSensorChart({ name, unit, height, lapIds }: LapSensorChartProps) {
  const { traces, tracesIsLoading, tracesIsPlaceholderData, tracesError } = useLapSensorTraces(
    name,
    lapIds,
  );
  const percentWindow = usePercentWindow();
  const { commitPercentWindow, resetPercentWindow } = useDashboardActions();

  const series = useMemo<ChartSeries[]>(
    () =>
      (traces ?? [])
        .filter((trace) => trace.percent.length > 0)
        .map((trace) => ({
          id: `${name}-lap-${trace.lapId}`,
          label: `Lap ${trace.lapId}`,
          unit,
          time: trace.percent,
          values: trace.values,
          series: lapSeries(lapIds, trace.lapId),
        })),
    [traces, name, unit, lapIds],
  );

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

import { useMemo } from "react";
import { type RunTime } from "@features/dashboard/utils/time";
import { useLapSensorTraces, useSensorTrace } from "@features/dashboard/data/useDashboardData";
import { useSelectedLaps } from "@features/dashboard/state/useDashboard";
import { lapSeries } from "@features/dashboard/utils/laps";
import type { ChartSeries } from "./TimeSeriesChart";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import EmptyState from "@components/ui/EmptyState";
import TimeSeriesChartFunctionality from "./TimeSeriesChartFunctionality";

type SensorChartProps = {
  name: string;
  unit: string;
  height: number;
};

// One sensor: over time for the whole run, or, while laps are picked, one line per
// picked lap over % of the lap, in the lap's color.
export default function SensorChart(props: SensorChartProps) {
  const laps = useSelectedLaps();
  return laps.length > 0 ? <LapSensorChart {...props} /> : <RunSensorChart {...props} />;
}

function RunSensorChart({ name, unit, height }: SensorChartProps) {
  const sensorNames = useMemo(() => [name], [name]);
  const { trace, traceIsLoading, traceIsPlaceholderData, traceError } = useSensorTrace(
    sensorNames,
    "overview",
  );

  const series = useMemo<ChartSeries[] | undefined>(() => {
    const sensor = trace?.series[name];
    if (!trace || !sensor) return undefined;
    const time: RunTime[] = [];
    const values: number[] = [];
    sensor.time.forEach((t, i) => {
      const value = sensor.values[i]?.[0];
      if (value == null) return;
      time.push((t - trace.startMs) as RunTime);
      values.push(value);
    });
    // The series can be listed with no readings in it: that's the empty state too.
    if (time.length === 0) return undefined;
    return [{ id: name, label: name, unit, time, values }];
  }, [trace, name, unit]);

  if (traceError) return <ErrorState error={traceError} />;
  if (traceIsLoading || traceIsPlaceholderData || !trace) {
    return <LoadingState message="Loading sensor data…" />;
  }
  if (!series) return <EmptyState message="This run has no readings for this sensor." />;

  // The unit is in the card title, so the axis needs no label.
  return <TimeSeriesChartFunctionality series={series} height={height} />;
}

function LapSensorChart({ name, unit, height }: SensorChartProps) {
  const sensorNames = useMemo(() => [name], [name]);
  const picked = useSelectedLaps();
  const { traces, isLoading, error } = useLapSensorTraces(sensorNames);

  const series = useMemo<ChartSeries[]>(
    () =>
      traces.flatMap(({ lapId, series: bySensor }) => {
        const sensor = bySensor[name];
        if (!sensor) return [];
        const percent: number[] = [];
        const values: number[] = [];
        sensor.lap_percent.forEach((x, i) => {
          const value = sensor.values[i]?.[0];
          if (value == null) return;
          percent.push(x);
          values.push(value);
        });
        if (percent.length === 0) return [];
        const slot = lapSeries(picked, lapId) ?? 1;
        return [
          { id: `${name}#${lapId}`, label: `L${lapId}`, unit, time: percent, values, series: slot },
        ];
      }),
    [traces, name, unit, picked],
  );

  if (error) return <ErrorState error={error} />;
  if (isLoading && series.length === 0) return <LoadingState message="Loading laps…" />;
  if (series.length === 0) {
    return <EmptyState message="The picked laps have no readings for this sensor." />;
  }

  return <TimeSeriesChartFunctionality series={series} height={height} xAxis="track" />;
}

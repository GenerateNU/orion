import { TimeSeriesChart, type TimeSeriesChartProps } from "@components/charts/TimeSeriesChart";
import {
  useDashboardActions,
  usePercentWindow,
  useVisibleWindow,
} from "@features/dashboard/state/useDashboard";

type DashboardTimeSeriesChartProps = Pick<TimeSeriesChartProps, "series" | "height" | "xAxis">;

// A chart wired to the dashboard's window and hover. Over time ("time") it uses
// the time window; over % of the lap ("track", while laps are picked) the percent
// window. A drag sets the window, a double-click resets it.
export default function DashboardTimeSeriesChart({
  xAxis = "time",
  ...props
}: DashboardTimeSeriesChartProps) {
  const visibleWindow = useVisibleWindow();
  const percentWindow = usePercentWindow();
  const {
    commitWindow,
    resetWindow,
    setHoverTime,
    commitPercentWindow,
    resetPercentWindow,
    setHoverPercent,
  } = useDashboardActions();

  if (xAxis === "track") {
    return (
      <TimeSeriesChart
        {...props}
        xAxis="track"
        visibleWindow={percentWindow}
        onCommitWindow={commitPercentWindow}
        onResetWindow={resetPercentWindow}
        onHoverTime={setHoverPercent}
      />
    );
  }
  return (
    <TimeSeriesChart
      {...props}
      visibleWindow={visibleWindow}
      onCommitWindow={commitWindow}
      onResetWindow={resetWindow}
      onHoverTime={setHoverTime}
    />
  );
}

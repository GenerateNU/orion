import { TimeSeriesChart, type TimeSeriesChartProps } from "@components/charts/TimeSeriesChart";
import {
  useCarCursorSubscribe,
  useDashboardActions,
  useVisibleWindow,
} from "@features/dashboard/state/useDashboard";

type DashboardTimeSeriesChartProps = Pick<TimeSeriesChartProps, "series" | "height">;

export default function DashboardTimeSeriesChart(props: DashboardTimeSeriesChartProps) {
  const visibleWindow = useVisibleWindow();
  const { commitWindow, resetWindow, setHoverTime } = useDashboardActions();
  const subscribeCarCursor = useCarCursorSubscribe();

  return (
    <TimeSeriesChart
      {...props}
      visibleWindow={visibleWindow}
      onCommitWindow={commitWindow}
      onResetWindow={resetWindow}
      onHoverTime={setHoverTime}
      subscribeMarker={subscribeCarCursor}
    />
  );
}

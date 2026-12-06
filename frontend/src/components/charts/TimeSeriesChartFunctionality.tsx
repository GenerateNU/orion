import { TimeSeriesChart, type TimeSeriesChartProps } from "@components/charts/TimeSeriesChart";
import {
  useCarCursorSubscribe,
  useDashboardActions,
  useVisibleWindow,
  useZoomLimit,
} from "@features/dashboard/state/useDashboard";

type DashboardTimeSeriesChartProps = Pick<TimeSeriesChartProps, "series" | "height" | "wheelZoom">;

export default function DashboardTimeSeriesChart(props: DashboardTimeSeriesChartProps) {
  const visibleWindow = useVisibleWindow();
  const zoomLimit = useZoomLimit();
  const { previewWindow, zoomTo, commitWindow, resetWindow, setHoverTime } = useDashboardActions();
  const subscribeCarCursor = useCarCursorSubscribe();

  return (
    <TimeSeriesChart
      {...props}
      visibleWindow={visibleWindow}
      zoomLimit={zoomLimit}
      onPreviewWindow={previewWindow}
      onZoomWindow={zoomTo}
      onCommitWindow={commitWindow}
      onResetWindow={resetWindow}
      onHoverTime={setHoverTime}
      subscribeMarker={subscribeCarCursor}
    />
  );
}

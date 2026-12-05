import { useEffect, useMemo, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { zoomWindow, type RunTime, type TimeWindow } from "@features/dashboard/utils/time";
import { cx } from "@utils/classNames";
import { formatDuration } from "@utils/format";
import type { Series } from "./series";
import styles from "./TimeSeriesChart.module.css";

const MIN_DRAG_PX = 4;

// The whole lap when xAxis is "track".
const TRACK_RANGE: TimeWindow = [0, 100];

export type ChartSeries = {
  id: string;
  label: string;
  unit: string;
  // The x of each value: RunTime, or track % (0–100) when xAxis is "track".
  time: RunTime[];
  values: number[];
  // Line color, the --data-series-N slot; 1 by default. Give compared laps different ones.
  series?: Series;
};

export type TimeSeriesChartProps = {
  series: ChartSeries[];
  // Pixels, or "fill" to take the container's height (e.g. in an expanded Modal).
  height?: number | "fill";
  // Figma "Plot Line": "track" plots x as the lap's track percentage (0%–100%).
  xAxis?: "time" | "track";
  visibleWindow?: TimeWindow | null;
  // Scroll to zoom about the cursor, scroll sideways to pan. For charts that don't sit
  // in a scrolling page, e.g. in an expanded Modal.
  wheelZoom?: boolean;
  // How far the wheel zooms out: the whole data range when null.
  zoomLimit?: TimeWindow | null;
  // Each wheel step, to redraw at once; onZoomWindow once scrolling stops.
  onPreviewWindow?: (window: TimeWindow) => void;
  // Null when zoomed back out to zoomLimit.
  onZoomWindow?: (window: TimeWindow | null) => void;
  onCommitWindow?: (window: TimeWindow) => void;
  onResetWindow?: () => void;
  // The x under the cursor (RunTime, or track %), null when it leaves the chart.
  onHoverTime?: (time: RunTime | null) => void;
};

type ChartCallbacks = Pick<
  TimeSeriesChartProps,
  "onPreviewWindow" | "onZoomWindow" | "onCommitWindow" | "onResetWindow" | "onHoverTime"
>;

const cssStyle = (chart: uPlot, name: string) =>
  getComputedStyle(chart.root).getPropertyValue(name).trim();

const formatX = {
  time: (ms: number) => formatDuration(ms / 1000),
  track: (percent: number) => `${Math.round(percent)}%`,
};

const formatTicks = (ticks: number[], increment: number) => {
  const largest = Math.max(...ticks.map(Math.abs));
  const digits = largest > 0 && increment > 0 ? Math.ceil(Math.log10(largest / increment)) + 1 : 1;
  const format = new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumSignificantDigits: Math.min(Math.max(digits, 1), 21),
  });
  return ticks.map((tick) => format.format(tick));
};

const selectionToWindow = (chart: uPlot): TimeWindow | null => {
  const { left, width } = chart.select;
  if (width < MIN_DRAG_PX) return null;
  const start = chart.posToVal(left, "x");
  const end = chart.posToVal(left + width, "x");
  return [start, end];
};

const clearSelection = (chart: uPlot) => {
  chart.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
};

const applyWindow = (chart: uPlot, timeWindow: TimeWindow | null) => {
  const times = chart.data[0];
  if (times.length === 0) return;
  const [min, max] = timeWindow ?? [times[0], times[times.length - 1]];
  chart.setScale("x", { min, max });
};

export const TimeSeriesChart = ({
  series,
  height = 600,
  xAxis = "time",
  visibleWindow = null,
  wheelZoom = false,
  zoomLimit = null,
  onPreviewWindow,
  onZoomWindow,
  onCommitWindow,
  onResetWindow,
  onHoverTime,
}: TimeSeriesChartProps) => {
  // A track chart always spans 0–100% unless zoomed, wherever the data starts and ends.
  const shownWindow = visibleWindow ?? (xAxis === "track" ? TRACK_RANGE : null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);
  const draggingRef = useRef(false);
  const windowRef = useRef(shownWindow);

  const callbacksRef = useRef<ChartCallbacks>({});
  const zoomLimitRef = useRef(zoomLimit);
  useEffect(() => {
    callbacksRef.current = {
      onPreviewWindow,
      onZoomWindow,
      onCommitWindow,
      onResetWindow,
      onHoverTime,
    };
    zoomLimitRef.current = zoomLimit;
  });

  const data = useMemo(
    () => uPlot.join(series.map((sensor): uPlot.AlignedData => [sensor.time, sensor.values])),
    [series],
  );
  const dataRef = useRef(data);

  const opts = useMemo((): uPlot.Options => {
    // Figma "Data/Axis" (400 11px mono); a canvas font can't read the CSS token itself.
    const axisFont = `11px ${getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim()}`;
    return {
      width: 0,
      height: height === "fill" ? 0 : height,
      legend: { show: false },
      scales: {
        x: { time: false },
        y: {
          range: (_chart, min, max) => {
            const pad = (max - min) * 0.1 || 1;
            return [min - pad, max + pad];
          },
        },
      },
      // Figma "Plot Line": horizontal grid lines only, no tick marks.
      axes: [
        {
          values: (_chart, ticks) => ticks.map(formatX[xAxis]),
          // Track ticks every 25% (0, 25, 50…) when there's room, finer when zoomed in.
          ...(xAxis === "track" ? { incrs: [1, 5, 25], space: 100 } : {}),
          font: axisFont,
          stroke: (chart) => cssStyle(chart, "--data-axis"),
          grid: { show: false },
          ticks: { show: false },
        },
        {
          // No label, no space reserved for one: callers show the unit themselves.
          size: 48,
          values: (_chart, ticks, _axisIdx, _space, increment) => formatTicks(ticks, increment),
          font: axisFont,
          stroke: (chart) => cssStyle(chart, "--data-axis"),
          grid: { stroke: (chart) => cssStyle(chart, "--data-grid") },
          ticks: { show: false },
        },
      ],
      cursor: {
        y: false,
        // Time and track charts sync only with their own kind: their x values differ.
        sync: { key: `dashboard-${xAxis}` },
        drag: { x: true, y: false, setScale: false },
        bind: { dblclick: () => null },
      },
      series: [
        {},
        ...series.map(({ label, series: slot = 1 }) => ({
          label,
          stroke: (chart: uPlot) => cssStyle(chart, `--data-series-${slot}`),
          width: 1.5,
        })),
      ],
      hooks: {
        setSelect: [
          (chart) => {
            if (draggingRef.current) {
              draggingRef.current = false;
              const selected = selectionToWindow(chart);
              if (selected) callbacksRef.current.onCommitWindow?.(selected);
            }
            clearSelection(chart);
          },
        ],
        setCursor: [
          (chart) => {
            const idx = chart.cursor.idx;
            callbacksRef.current.onHoverTime?.(
              idx == null ? null : (chart.data[0][idx] as RunTime),
            );
          },
        ],
      },
    };
  }, [height, series, xAxis]);

  useEffect(() => {
    dataRef.current = data;
    const chart = chartRef.current;
    if (!chart || chart.data === data) return;
    chart.setData(data);
    applyWindow(chart, windowRef.current);
  }, [data]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const size = (box: { width: number; height: number }) => ({
      width: box.width,
      height: height === "fill" ? box.height : height,
    });
    const chart = new uPlot(
      { ...opts, ...size({ width: el.clientWidth, height: el.clientHeight }) },
      dataRef.current,
      el,
    );
    chartRef.current = chart;
    applyWindow(chart, windowRef.current);

    const onDown = () => {
      draggingRef.current = true;
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    const onDoubleClick = () => callbacksRef.current.onResetWindow?.();

    chart.over.addEventListener("mousedown", onDown);
    chart.over.addEventListener("dblclick", onDoubleClick);
    window.addEventListener("mouseup", onUp);

    let commitTimer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      const times = chart.data[0];
      const { min, max } = chart.scales.x;
      if (times.length === 0 || min == null || max == null) return;
      e.preventDefault();
      const full: TimeWindow =
        zoomLimitRef.current ??
        (xAxis === "track" ? TRACK_RANGE : [times[0], times[times.length - 1]]);
      const next =
        Math.abs(e.deltaX) > Math.abs(e.deltaY)
          ? zoomWindow(
              [min, max],
              full,
              1,
              undefined,
              (e.deltaX / chart.over.clientWidth) * (max - min),
            )
          : // Pinch arrives as ctrl+wheel with small deltas: scale those up.
            zoomWindow(
              [min, max],
              full,
              Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.002)),
              chart.posToVal(e.offsetX, "x"),
            );
      const { onPreviewWindow: preview, onZoomWindow: settle } = callbacksRef.current;
      preview?.(next ?? full);
      clearTimeout(commitTimer);
      commitTimer = setTimeout(() => settle?.(next), 300);
    };
    if (wheelZoom) chart.over.addEventListener("wheel", onWheel, { passive: false });

    const observer = new ResizeObserver(([entry]) => {
      if (entry) chart.setSize(size(entry.contentRect));
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      clearTimeout(commitTimer);
      window.removeEventListener("mouseup", onUp);
      chart.destroy();
      chartRef.current = null;
    };
  }, [opts, height, wheelZoom, xAxis]);

  useEffect(() => {
    windowRef.current = shownWindow;
    if (draggingRef.current) return;
    const chart = chartRef.current;
    if (chart) applyWindow(chart, shownWindow);
  }, [shownWindow]);

  return <div ref={containerRef} className={cx(styles.chart, height === "fill" && styles.fill)} />;
};

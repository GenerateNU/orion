import { useEffect, useMemo, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { zoomWindow, type RunTime, type TimeWindow } from "@features/dashboard/utils/time";
import { wrapPercent } from "@features/dashboard/utils/trackmap";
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
  // A second dashed line at an x set from outside (the car dragged on the track
  // map), shown only inside the visible window. Called with a listener; returns
  // the unsubscribe. Keep it stable: the line moves without re-rendering.
  subscribeMarker?: (onChange: (x: number | null) => void) => () => void;
};

type ChartCallbacks = Pick<
  TimeSeriesChartProps,
  "onPreviewWindow" | "onZoomWindow" | "onCommitWindow" | "onResetWindow" | "onHoverTime"
>;

const cssStyle = (chart: uPlot, name: string) =>
  getComputedStyle(chart.root).getPropertyValue(name).trim();

const formatX = {
  time: (ms: number) => formatDuration(ms / 1000),
  // Round the loop: a window through the start/finish line reads 95%…0%…5%.
  track: (percent: number) => `${wrapPercent(Math.round(percent))}%`,
};

// Y labels round to 2 decimals. Ticks closer together than 0.01 (e.g. GPS
// latitude/longitude across one track) get only the extra decimals that keep them
// apart, or every label would read the same. Large values go compact (12K).
const MAX_DECIMALS = 2;
const COMPACT_FROM = 10_000;

const formatTicks = (ticks: number[], increment: number) => {
  const largest = Math.max(...ticks.map(Math.abs));
  if (largest >= COMPACT_FROM) {
    const digits = increment > 0 ? Math.ceil(Math.log10(largest / increment)) + 1 : 1;
    const compact = new Intl.NumberFormat(undefined, {
      notation: "compact",
      maximumSignificantDigits: Math.min(Math.max(digits, 1), 21),
    });
    return ticks.map((tick) => compact.format(tick));
  }
  // The decimals of the step between ticks (5 → 0, 2.5 → 1, 0.25 → 2, 0.0005 → 4),
  // capped at MAX_DECIMALS while that still tells ticks apart (a step of 0.01 or
  // more); closer ticks keep what they need.
  const stepDecimals = (String(Number(increment.toPrecision(12))).split(".")[1] ?? "").length;
  const decimals =
    stepDecimals > MAX_DECIMALS && increment >= 10 ** -MAX_DECIMALS ? MAX_DECIMALS : stepDecimals;
  const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals });
  return ticks.map((tick) => format.format(tick));
};

// The y axis is as wide as its widest label (at least MIN_Y_AXIS_PX), so labels
// like GPS longitudes are never cut off. Measured on a canvas in the axis font.
const MIN_Y_AXIS_PX = 48;
// uPlot's gap between the labels and the plot, plus a little room on the left.
const Y_AXIS_PADDING_PX = 10;
let measureContext: CanvasRenderingContext2D | null = null;

const yAxisSize = (font: string) => (_chart: uPlot, values: string[] | null) => {
  if (!values || values.length === 0) return MIN_Y_AXIS_PX;
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return MIN_Y_AXIS_PX;
  measureContext.font = font;
  const widest = Math.max(...values.map((value) => measureContext!.measureText(value).width));
  return Math.max(MIN_Y_AXIS_PX, Math.ceil(widest) + Y_AXIS_PADDING_PX);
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

// The marker at `x`, or hidden when `x` is null or outside the visible window.
// On a track chart the lap is a loop: a window through the start/finish line
// (e.g. -5% to 5%) shows 98% at -2%.
const placeMarker = (
  chart: uPlot,
  el: HTMLElement | null,
  x: number | null,
  xAxis: "time" | "track",
) => {
  if (!el) return;
  const { min, max } = chart.scales.x;
  const candidates = x === null ? [] : xAxis === "track" ? [x, x - 100, x + 100] : [x];
  const shown =
    min == null || max == null ? undefined : candidates.find((c) => c >= min && c <= max);
  el.hidden = shown === undefined;
  if (shown !== undefined) el.style.left = `${chart.valToPos(shown, "x")}px`;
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
  subscribeMarker,
}: TimeSeriesChartProps) => {
  // A track chart always spans 0–100% unless zoomed, wherever the data starts and ends.
  const shownWindow = visibleWindow ?? (xAxis === "track" ? TRACK_RANGE : null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);
  const draggingRef = useRef(false);
  const windowRef = useRef(shownWindow);
  const markerRef = useRef<HTMLDivElement | null>(null);
  const markerXRef = useRef<number | null>(null);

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
          // As wide as the widest tick label, so none is cut off.
          size: yAxisSize(axisFont),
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
          // uPlot dots each reading when they're spread out (e.g. GPS, a few a
          // second) and fills the dots white by default: fill them in the line's color.
          points: { fill: (chart: uPlot) => cssStyle(chart, `--data-series-${slot}`) },
          // Joined series (e.g. compared laps) leave gaps at each other's x values;
          // draw through them.
          spanGaps: true,
        })),
      ],
      hooks: {
        // Zooming or resizing moves the marker with the plot.
        setScale: [
          (chart, key) => {
            if (key === "x") placeMarker(chart, markerRef.current, markerXRef.current, xAxis);
          },
        ],
        setSize: [(chart) => placeMarker(chart, markerRef.current, markerXRef.current, xAxis)],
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
    const marker = document.createElement("div");
    marker.className = styles.marker;
    marker.hidden = true;
    chart.over.appendChild(marker);
    markerRef.current = marker;
    applyWindow(chart, windowRef.current);
    placeMarker(chart, marker, markerXRef.current, xAxis);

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
      // No preview handler (lap mode): redraw here, so the next wheel step builds on this one.
      if (preview) preview(next ?? full);
      else applyWindow(chart, next ?? full);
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
      markerRef.current = null;
    };
  }, [opts, height, wheelZoom, xAxis]);

  useEffect(
    () =>
      subscribeMarker?.((x) => {
        markerXRef.current = x;
        const chart = chartRef.current;
        if (chart) placeMarker(chart, markerRef.current, x, xAxis);
      }),
    [subscribeMarker, xAxis],
  );

  useEffect(() => {
    windowRef.current = shownWindow;
    if (draggingRef.current) return;
    const chart = chartRef.current;
    if (chart) applyWindow(chart, shownWindow);
  }, [shownWindow]);

  return <div ref={containerRef} className={cx(styles.chart, height === "fill" && styles.fill)} />;
};

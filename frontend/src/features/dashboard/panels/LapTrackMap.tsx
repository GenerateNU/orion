import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ApiError } from "@api/client";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import { seriesColor } from "@components/charts/series";
import { useIdealLap } from "@hooks/useRunLaps";
import { useLaps } from "@features/dashboard/data/useDashboardData";
import {
  useDashboardActions,
  useDashboardRun,
  useHoverPercentSubscription,
  usePercentWindow,
  useSelectedLaps,
} from "@features/dashboard/state/useDashboard";
import {
  headingAtPercent,
  loopPath,
  loopSegmentPath,
  makeIdealLoop,
  metersToPercent,
  nearestPercent,
  percentWindowToSelection,
  positionAtPercent,
  selectionToPercentWindow,
  tickAtPercent,
  type PercentSelection,
} from "@features/dashboard/utils/idealLap";
import { lapSeries } from "@features/dashboard/utils/laps";
import { windowPath, type Track } from "@features/dashboard/utils/trackmap";
import { cx } from "@utils/classNames";
import { GpsTraceLayer } from "./GpsTraceLayer";
import { CAR_ARROW, EdgeHandle, LABEL_GAP, type DragMode } from "./TrackVisualization";
import styles from "./TrackMap.module.css";

// The grey band is this many meters either side of the ideal lap.
const BAND_HALF_M = 8;
// With no window in the URL, the suggested window is the lap's first 200 m.
const DEFAULT_HALF_M = 100;
const MIN_HALF_M = 5;
// How close (screen px) a press must be to the ideal lap, if it misses the band.
const ROAD_HIT_PX = 14;
// The car's grab circle, in SVG units (see TrackMap).
const CAR_HIT_RADIUS = 4.5;
const CAR_HIT_MIN_RADIUS = 0.8;
// The start line and handles reach this far past the band's edges, in SVG units.
const TICK_OVERHANG = 0.6;
const HANDLE_OVERHANG = 1.4;

type Drag = {
  mode: DragMode;
  pointerId: number;
  // Which edge is held: -1 the start, +1 the end (flips when dragged past the car).
  side: -1 | 1;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

function toSvgPoint(svg: SVGSVGElement, e: ReactPointerEvent) {
  const ctm = svg.getScreenCTM();
  if (!ctm) return null;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y, unitsPerPx: 1 / ctm.a };
}

/**
 * The track map while laps are picked: a grey band a fixed width either side of
 * the run's ideal lap (dotted), the picked laps' lines in their chart colors, and
 * the window as an area of track, by lap percent. The car sits at the window's
 * centre: drag it to slide the window round the lap, drag a handle to resize it
 * evenly either side of the car, or press the band to move the car there. A drag
 * only redraws the map; the percent window is committed (and the charts zoom) on
 * release.
 */
export function LapTrackMap({ track }: { track: Track }) {
  const { runId } = useDashboardRun();
  const { idealLap, idealLapIsLoading, idealLapError } = useIdealLap(runId);
  const { laps } = useLaps();
  const picked = useSelectedLaps();
  const committed = usePercentWindow();
  const { commitPercentWindow } = useDashboardActions();

  const svgRef = useRef<SVGSVGElement | null>(null);
  const ghostRef = useRef<SVGCircleElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [dragMode, setDragMode] = useState<DragMode | null>(null);
  // The selection while it's dragged; the URL's once released.
  const [live, setLive] = useState<PercentSelection | null>(null);

  const loop = useMemo(
    () =>
      idealLap
        ? makeIdealLoop(track, idealLap.positions, idealLap.lap_percent, idealLap.length_m)
        : null,
    [track, idealLap],
  );

  const selection = useMemo((): PercentSelection | null => {
    if (live) return live;
    if (committed) return percentWindowToSelection(committed);
    if (!loop) return null;
    const half = metersToPercent(loop, DEFAULT_HALF_M);
    return { center: half, half };
  }, [live, committed, loop]);
  const selectionRef = useRef(selection);
  useLayoutEffect(() => {
    selectionRef.current = selection;
  });

  const clampHalf = useCallback(
    (half: number) => (loop ? clamp(half, metersToPercent(loop, MIN_HALF_M), 50) : half),
    [loop],
  );

  // Static layers, once per loop.
  const base = useMemo(() => {
    if (!loop) return null;
    const bandHalf = BAND_HALF_M * loop.unitsPerM;
    return {
      loop: loopPath(loop),
      bandHalf,
      start: tickAtPercent(loop, 0, bandHalf + TICK_OVERHANG, track.viewSize),
    };
  }, [loop, track]);

  // Only the picked laps are drawn, each in its chart color, and only their GPS
  // readings.
  const pickedLaps = useMemo(
    () => (laps ?? []).filter((lap) => picked.includes(lap.id)),
    [laps, picked],
  );
  const lapLines = useMemo(
    () =>
      pickedLaps.map((lap) => ({
        id: lap.id,
        d: windowPath(track, lap.window[0], lap.window[1]),
        color: seriesColor(lapSeries(picked, lap.id) ?? 1),
      })),
    [pickedLaps, picked, track],
  );
  const lapWindows = useMemo(() => pickedLaps.map((lap) => lap.window), [pickedLaps]);
  const gpsLayer = useMemo(
    () => <GpsTraceLayer track={track} windows={lapWindows} />,
    [track, lapWindows],
  );

  // The selection's layers, on every drag move.
  const shape = useMemo(() => {
    if (!loop || !base || !selection) return null;
    const [from, to] = selectionToPercentWindow(selection);
    const car = positionAtPercent(loop, selection.center);
    const ends = [positionAtPercent(loop, from), positionAtPercent(loop, to)];
    const nearest = Math.min(...ends.map((end) => Math.hypot(end.x - car.x, end.y - car.y)));
    const handleHalf = base.bandHalf + HANDLE_OVERHANG;
    return {
      window: loopSegmentPath(loop, from, to),
      car: {
        ...car,
        heading: headingAtPercent(loop, selection.center),
        hitRadius: clamp(nearest / 2, CAR_HIT_MIN_RADIUS, CAR_HIT_RADIUS),
      },
      edges: [
        tickAtPercent(loop, from, handleHalf, track.viewSize),
        tickAtPercent(loop, to, handleHalf, track.viewSize),
      ] as const,
    };
  }, [loop, base, selection, track]);

  // Hover from the % charts: a ghost marker on the ideal lap, moved directly.
  useHoverPercentSubscription((percent) => {
    const ghost = ghostRef.current;
    if (!ghost || !loop) return;
    ghost.setAttribute("visibility", percent === null ? "hidden" : "visible");
    if (percent === null) return;
    const at = positionAtPercent(loop, percent);
    ghost.setAttribute("cx", String(at.x));
    ghost.setAttribute("cy", String(at.y));
  });

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setDragMode(null);
  }, []);

  const cancelDrag = useCallback(() => {
    if (!dragRef.current) return;
    endDrag();
    setLive(null);
  }, [endDrag]);

  const finishDrag = useCallback(() => {
    if (!dragRef.current) return;
    endDrag();
    const current = selectionRef.current;
    if (current) commitPercentWindow(selectionToPercentWindow(current));
    setLive(null);
  }, [endDrag, commitPercentWindow]);

  useEffect(() => {
    if (!dragMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelDrag();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragMode, cancelDrag]);

  const update = (next: PercentSelection) => {
    selectionRef.current = next;
    setLive(next);
  };

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    const current = selectionRef.current;
    if (!svg || !loop || !base || !current || dragRef.current) return;
    if (!e.isPrimary || e.button !== 0) return;
    const p = toSvgPoint(svg, e);
    if (!p) return;

    const role = (e.target as Element).closest("[data-handle]")?.getAttribute("data-handle");
    let drag: Drag;
    if (role === "car") {
      drag = { mode: "car", pointerId: e.pointerId, side: 1 };
    } else if (role === "start" || role === "end") {
      drag = { mode: "edge", pointerId: e.pointerId, side: role === "start" ? -1 : 1 };
    } else {
      // A press on the band (or near the ideal lap) moves the car there.
      const reach = Math.max(base.bandHalf, ROAD_HIT_PX * p.unitsPerPx);
      const hit = nearestPercent(loop, p.x, p.y, current.center, reach);
      if (hit === null) return;
      drag = { mode: "car", pointerId: e.pointerId, side: 1 };
      update({ ...current, center: hit });
    }

    e.preventDefault();
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; the drag still works while it's over the map.
    }
    dragRef.current = drag;
    setDragMode(drag.mode);
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    const svg = svgRef.current;
    const current = selectionRef.current;
    if (!drag || !svg || !loop || !current || e.pointerId !== drag.pointerId) return;
    if (e.buttons === 0) {
      finishDrag();
      return;
    }
    const p = toSvgPoint(svg, e);
    if (!p) return;

    if (drag.mode === "car") {
      const hit = nearestPercent(loop, p.x, p.y, current.center);
      if (hit !== null && hit !== current.center) update({ ...current, center: hit });
      return;
    }
    const edge = selectionToPercentWindow(current)[drag.side < 0 ? 0 : 1];
    const hit = nearestPercent(loop, p.x, p.y, edge);
    if (hit === null) return;
    const offset = hit - current.center;
    if (offset !== 0) drag.side = offset < 0 ? -1 : 1;
    const half = clampHalf(Math.abs(offset));
    if (half !== current.half) update({ ...current, half });
  };

  const isDragPointer = (e: ReactPointerEvent) => dragRef.current?.pointerId === e.pointerId;

  if (idealLapIsLoading) return <LoadingState message="Loading ideal lap…" />;
  if (idealLapError) {
    return idealLapError instanceof ApiError && idealLapError.status === 404 ? (
      <EmptyState message="No ideal lap: the run needs at least 3 laps, processed by the pipeline." />
    ) : (
      <ErrorState error={idealLapError} />
    );
  }
  if (!loop || !base || !shape) return <EmptyState message="No ideal lap for this run." />;

  const bandWidth = 2 * base.bandHalf;
  const { start } = base;
  const labelBelow = start.outer.y > track.viewSize.height / 2;
  const { car } = shape;

  return (
    <div className={styles.container}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${track.viewSize.width} ${track.viewSize.height}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ aspectRatio: track.viewSize.width / track.viewSize.height }}
        className={cx(styles.stage, dragMode && styles.dragging)}
        role="group"
        aria-label="Track map of the picked laps. Drag the car to move the window round the lap, or a handle to resize it."
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => isDragPointer(e) && finishDrag()}
        onPointerCancel={(e) => isDragPointer(e) && cancelDrag()}
        onLostPointerCapture={(e) => isDragPointer(e) && finishDrag()}
      >
        <path className={styles.bandHalo} d={base.loop} style={{ strokeWidth: bandWidth * 1.8 }} />
        <path className={styles.bandEdge} d={base.loop} style={{ strokeWidth: bandWidth }} />
        <path
          className={styles.bandFill}
          d={base.loop}
          style={{ strokeWidth: bandWidth - 2 * loop.unitsPerM * 0.6 }}
        />

        <g className={cx(styles.windowArea, !committed && !dragMode && styles.pending)}>
          <path d={shape.window} style={{ strokeWidth: bandWidth }} />
        </g>

        <path className={styles.ideal} d={base.loop} />

        {lapLines.map((lap) => (
          <path key={lap.id} className={styles.lapLine} d={lap.d} style={{ stroke: lap.color }} />
        ))}

        {gpsLayer}

        <g className={styles.start}>
          <line x1={start.x1} y1={start.y1} x2={start.x2} y2={start.y2} />
          <text
            x={start.outer.x}
            y={labelBelow ? start.outer.y + LABEL_GAP : start.outer.y - LABEL_GAP}
          >
            START
          </text>
        </g>

        <EdgeHandle tick={shape.edges[0]} role="start" />
        <EdgeHandle tick={shape.edges[1]} role="end" />

        <circle ref={ghostRef} className={styles.ghost} r={1.3} visibility="hidden" />

        <g
          className={styles.car}
          data-handle="car"
          transform={`translate(${car.x} ${car.y}) rotate(${car.heading})`}
        >
          <title>Drag to move the window round the lap</title>
          <circle className={styles.carHalo} r={3.8} />
          <path className={styles.carBody} d={CAR_ARROW} />
          <circle className={styles.hitArea} r={car.hitRadius} />
        </g>
      </svg>

      <p className={styles.hint}>
        Showing the picked laps · "whole run" above shows the run over time
      </p>
    </div>
  );
}

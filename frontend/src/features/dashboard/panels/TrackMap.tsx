import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import { seriesColor } from "@components/charts/series";
import { useLapMode, useLaps, useRunPositions } from "@features/dashboard/data/useDashboardData";
import {
  useActiveLap,
  useHoverTimeSubscription,
  usePercentWindow,
  useSelectedLaps,
} from "@features/dashboard/state/useDashboard";
import { lapSeries } from "@features/dashboard/utils/laps";
import {
  anchorAt,
  distanceAt,
  gapPath,
  headingAt,
  lapPercentAt,
  lapPercentSpan,
  makeTrack,
  nearestSample,
  positionAt,
  tickAt,
  trackPath,
  windowPath,
} from "@features/dashboard/utils/trackmap";
import { cx } from "@utils/classNames";
import { GpsTraceLayer } from "./GpsTraceLayer";
import { TrackVisualization, type DragMode, type LapPath } from "./TrackVisualization";
import {
  clampHalf,
  selectionWindow,
  useTrackSelection,
  type LapScope,
  type TrackSelection,
} from "./useTrackSelection";
import styles from "./TrackMap.module.css";

// Half the length of the lines across the track, in SVG units (longer side 100):
// the chequered start line (its squares scale with it, so it's also taller), and
// the window's resize handles.
const START_HALF_LENGTH = 4.2;
const HANDLE_HALF_LENGTH = 3.4;
// How close (screen px) a press must be to the road to move the car there.
const ROAD_HIT_PX = 14;
// The car's grab circle, in SVG units: this big when the handles are far away,
// shrinking with a short window so it never covers them, but never below the min.
const CAR_HIT_RADIUS = 4.5;
const CAR_HIT_MIN_RADIUS = 0.8;

type Drag = {
  mode: DragMode;
  // The pointer that started the drag; other pointers (a second finger) are ignored.
  pointerId: number;
  // Which edge is held: -1 the start, +1 the end. Mutated in place by the move
  // handler when the edge is dragged past the car and becomes the other one.
  side: -1 | 1;
  // The selection before the drag, restored on Esc.
  before: TrackSelection;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// The pointer in SVG units: track points are in viewBox units, not screen pixels.
function toSvgPoint(svg: SVGSVGElement, e: ReactPointerEvent) {
  const ctm = svg.getScreenCTM();
  if (!ctm) return null;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y, unitsPerPx: 1 / ctm.a };
}

// The car sits at the window's centre: drag it to slide the window along the run;
// drag either white handle to resize the window, by the same distance of road on
// both sides of the car.
// A drag only redraws the map; the window is committed (and other panels update)
// on release.
//
// Lap mode (laps picked, see useLapMode): only the picked laps are drawn, each in
// its lap strip color. The car and handles ride the active lap (the strip's
// outlined one), and the window they set is a stretch of the lap in lap percent:
// every picked lap highlights the same stretch, and the charts zoom to it.
export function TrackMap() {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const ghostRef = useRef<SVGCircleElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [dragMode, setDragMode] = useState<DragMode | null>(null);

  const {
    positions,
    positionsIsLoading: isLoading,
    positionsIsPlaceholderData: isPlaceholderData,
    positionsError: error,
  } = useRunPositions("overview");

  const track = useMemo(
    () =>
      positions && positions.time.length > 0
        ? makeTrack(positions.positions, positions.time, positions.startMs)
        : null,
    [positions],
  );
  // Lap mode: the slider rides the active lap.
  const lapMode = useLapMode();
  const { laps } = useLaps();
  const selectedLaps = useSelectedLaps();
  const activeLap = useActiveLap();
  const lapScope = useMemo((): LapScope | null => {
    const lap = lapMode ? laps?.find((l) => l.id === activeLap) : undefined;
    return lap && positions ? { lap, lapPercent: positions.lapPercent } : null;
  }, [lapMode, laps, activeLap, positions]);

  const { selection, selectionRef, update, commit, applied } = useTrackSelection(track, lapScope);

  // Static layers, once per track.
  const base = useMemo(() => {
    if (!track) return null;
    return {
      road: trackPath(track),
      gaps: gapPath(track),
      start: tickAt(track, anchorAt(track, track.firstTime), START_HALF_LENGTH),
    };
  }, [track]);

  // Lap mode: START marks the start/finish line, where every lap is 0%: the start
  // of lap 2 (lap 1 starts with the recording, before the first crossing).
  const finishLine = useMemo(() => {
    const secondLap = laps?.[1];
    return track && lapScope && secondLap
      ? tickAt(track, anchorAt(track, secondLap.window[0]), START_HALF_LENGTH)
      : null;
  }, [track, lapScope, laps]);

  // Lap mode: GPS readings only for the picked laps, like the laps drawn.
  const gpsWindows = useMemo(
    () =>
      lapScope && laps
        ? laps.filter((lap) => selectedLaps.includes(lap.id)).map((lap) => lap.window)
        : null,
    [lapScope, laps, selectedLaps],
  );
  // Memoised per track (and picked laps), so drags (which re-render this component) don't
  // re-render it, and the GPS switch never re-renders this component at all.
  const gpsLayer = useMemo(
    () => (track ? <GpsTraceLayer track={track} windows={gpsWindows} /> : null),
    [track, gpsWindows],
  );

  // The selection's layers, on every drag move.
  const shape = useMemo(() => {
    if (!track || !selection) return null;
    const [from, to] = selectionWindow(track, selection);
    const ends = [anchorAt(track, from), anchorAt(track, to)] as const;
    const car = anchorAt(track, selection.center);
    // At most half the way to the nearer handle, so a press between them goes to
    // whichever is closer and a short window can still be resized.
    const nearest = Math.min(...ends.map((end) => Math.hypot(end.x - car.x, end.y - car.y)));
    return {
      window: windowPath(track, from, to),
      car: {
        x: car.x,
        y: car.y,
        heading: headingAt(track, car),
        hitRadius: clamp(nearest / 2, CAR_HIT_MIN_RADIUS, CAR_HIT_RADIUS),
      },
      edges: [
        tickAt(track, ends[0], HANDLE_HALF_LENGTH),
        tickAt(track, ends[1], HANDLE_HALF_LENGTH),
      ] as const,
    };
  }, [track, selection]);

  // Lap mode: the window to highlight, as lap percent. While the slider is dragged,
  // where it is now; otherwise the committed window (?p=, set by the slider or by
  // zooming a graph), never re-derived from the slider: the slider falls back to
  // the whole lap when the window has no positions, and that mustn't light the
  // whole lap up. Each lap then highlights only its own readings inside the
  // window, so a stretch with no data has no highlight. Null (no window yet):
  // each lap is drawn whole, at full strength.
  const committedPercent = usePercentWindow();
  const percentWindow = useMemo((): readonly [number, number] | null => {
    if (!lapScope) return null;
    if (!dragMode) return committedPercent;
    if (!track || !selection) return null;
    const [from, to] = selectionWindow(track, selection);
    const a = lapPercentAt(track, lapScope.lap, from, lapScope.lapPercent);
    const b = lapPercentAt(track, lapScope.lap, to, lapScope.lapPercent);
    return a === null || b === null ? null : [Math.min(a, b), Math.max(a, b)];
  }, [track, selection, lapScope, dragMode, committedPercent]);

  // Lap mode: each picked lap whole, and its stretch inside the window.
  const lapPaths = useMemo((): LapPath[] => {
    if (!track || !lapScope || !laps) return [];
    const { lapPercent } = lapScope;
    return laps
      .filter((lap) => selectedLaps.includes(lap.id))
      .flatMap((lap): LapPath[] => {
        const whole = lapPercentSpan(track, lap, [0, 100], lapPercent) ?? lap.window;
        const part = percentWindow ? lapPercentSpan(track, lap, percentWindow, lapPercent) : null;
        return [
          {
            lapId: lap.id,
            color: seriesColor(lapSeries(selectedLaps, lap.id)),
            whole: windowPath(track, whole[0], whole[1]),
            part: percentWindow ? (part ? windowPath(track, part[0], part[1]) : "") : null,
          },
        ];
      });
  }, [track, lapScope, laps, selectedLaps, percentWindow]);

  // Hover from other panels (charts) shows as a faint ghost marker. Moved
  // directly, not through React state, so the map doesn't re-render per frame.
  useHoverTimeSubscription((t) => {
    const ghost = ghostRef.current;
    if (!ghost || !track) return;
    const pos = positionAt(track, t);
    ghost.setAttribute("visibility", pos ? "visible" : "hidden");
    if (pos) {
      ghost.setAttribute("cx", String(pos.x));
      ghost.setAttribute("cy", String(pos.y));
    }
  });

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setDragMode(null);
  }, []);

  const cancelDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    endDrag();
    update(drag.before);
  }, [update, endDrag]);

  // Release: commit the window. Also reached if the pointer is lost or released
  // without a pointerup, so a drag can never get stuck following the pointer.
  const finishDrag = useCallback(() => {
    if (!dragRef.current) return;
    endDrag();
    commit();
  }, [commit, endDrag]);

  // Pointer events end or cancel the drag only for the pointer that started it.
  const isDragPointer = (e: ReactPointerEvent) => dragRef.current?.pointerId === e.pointerId;
  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (isDragPointer(e)) finishDrag();
  };
  const handlePointerCancel = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (isDragPointer(e)) cancelDrag();
  };

  // Esc abandons the drag and puts the window back where it was.
  useEffect(() => {
    if (!dragMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelDrag();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragMode, cancelDrag]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      const current = selectionRef.current;
      if (!svg || !track || !current || dragRef.current) return;
      if (!e.isPrimary || e.button !== 0) return;
      const p = toSvgPoint(svg, e);
      if (!p) return;

      const role = (e.target as Element).closest("[data-handle]")?.getAttribute("data-handle");
      const start = { pointerId: e.pointerId, before: current };
      let drag: Drag;
      if (role === "car") {
        drag = { ...start, mode: "car", side: 1 };
      } else if (role === "start" || role === "end") {
        drag = { ...start, mode: "edge", side: role === "start" ? -1 : 1 };
      } else {
        // A press on the road moves the car there; a press on empty space does
        // nothing. Only passes under the pointer count, and of those the one
        // nearest in time to the car wins, so any pass of the road can be picked
        // (an out-lap or the pit lane too, however long ago it was driven).
        const hit = nearestSample(track, p.x, p.y, current.center, ROAD_HIT_PX * p.unitsPerPx);
        if (!hit) return;
        // Lap mode: only the active lap's own road counts.
        const lap = lapScope?.lap;
        if (lap && (hit.time < lap.window[0] || hit.time > lap.window[1])) return;
        drag = { ...start, mode: "car", side: 1 };
        update({ ...current, center: hit.time });
      }

      e.preventDefault();
      try {
        // Keep receiving moves when the pointer leaves the map mid-drag.
        svg.setPointerCapture(e.pointerId);
      } catch {
        // The pointer is already gone; the drag still works while it's over the map.
      }
      dragRef.current = drag;
      setDragMode(drag.mode);
    },
    [track, selectionRef, update, lapScope],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      const svg = svgRef.current;
      const current = selectionRef.current;
      if (!drag || !svg || !track || !current || e.pointerId !== drag.pointerId) return;
      // The button came up without a pointerup reaching us: treat it as release.
      if (e.buttons === 0) {
        finishDrag();
        return;
      }
      const p = toSvgPoint(svg, e);
      if (!p) return;

      if (drag.mode === "car") {
        const hit = nearestSample(track, p.x, p.y, current.center);
        if (hit && hit.time !== current.center) update({ ...current, center: hit.time });
        return;
      }
      // Edge: the held edge follows the pointer; the other mirrors it around the
      // car by the same distance of road.
      const edge = selectionWindow(track, current)[drag.side < 0 ? 0 : 1];
      const hit = nearestSample(track, p.x, p.y, edge);
      if (!hit) return;
      const offset = distanceAt(track, hit.time) - distanceAt(track, current.center);
      if (offset !== 0) drag.side = offset < 0 ? -1 : 1;
      const halfM = clampHalf(track, Math.abs(offset));
      if (halfM !== current.halfM) update({ ...current, halfM });
    },
    [track, selectionRef, update, finishDrag],
  );

  if (isLoading) return <LoadingState message="Loading track…" />;
  if (error) return <ErrorState error={error} />;
  if (!track || !base || !shape || !selection) {
    return <EmptyState message="No position data for this run." />;
  }

  return (
    // Placeholder data is the previous request's, shown while new data loads: dim
    // it so it reads as out of date. (The "overview" scope never changes request
    // within a run, so this only matters if the map moves to "detail".)
    <div className={cx(styles.container, isPlaceholderData && styles.stale)}>
      <TrackVisualization
        svgRef={svgRef}
        ghostRef={ghostRef}
        viewSize={track.viewSize}
        road={base.road}
        gaps={base.gaps}
        start={finishLine ?? base.start}
        lapMode={lapScope !== null}
        lapPaths={lapPaths}
        overlay={gpsLayer}
        window={shape.window}
        car={shape.car}
        edges={shape.edges}
        pending={!applied && !dragMode}
        dragMode={dragMode}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerUp}
      />

      <p className={styles.hint}>
        {applied
          ? "Drag the arrow to move the window. Drag a handle to resize"
          : "Drag the car or click the track to select a window"}
      </p>
    </div>
  );
}

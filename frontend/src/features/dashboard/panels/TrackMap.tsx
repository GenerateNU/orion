import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Scan, ZoomIn, ZoomOut } from "lucide-react";
import IconButton from "@components/ui/IconButton";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import { seriesColor } from "@components/charts/series";
import {
  useLapMode,
  useLaps,
  useRunIdealLap,
  useRunPositions,
} from "@features/dashboard/data/useDashboardData";
import {
  useActiveLap,
  useDashboardActions,
  useHoverPercentSubscription,
  useHoverTimeSubscription,
  usePercentWindow,
  useSelectedLaps,
} from "@features/dashboard/state/useDashboard";
import { lapNeighbours, lapSeries, type Lap } from "@features/dashboard/utils/laps";
import {
  anchorAt,
  distanceAt,
  gapPath,
  headingAt,
  idealHeadingAt,
  idealLapPath,
  idealLapSection,
  idealPointAt,
  idealTickAt,
  lapPercentAt,
  lapPercentSpan,
  makeTrack,
  nearestIdealPercent,
  nearestSample,
  panView,
  positionAt,
  projectIdealLap,
  splitLapPercentWindow,
  tickAt,
  trackPath,
  windowPath,
  wrapPercent,
  zoomView,
  type View,
} from "@features/dashboard/utils/trackmap";
import { cx } from "@utils/classNames";
import { GpsTraceLayer } from "./GpsTraceLayer";
import { TrackVisualization, type DragMode, type LapPath } from "./TrackVisualization";
import { percentSelectionWindow, useIdealSlider, type PercentSelection } from "./useIdealSlider";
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
  // Lap mode with an ideal lap: the drag moves the ideal slider, from here.
  idealBefore?: PercentSelection;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// A press on empty space while zoomed in: the map follows the pointer.
type Pan = { pointerId: number; x: number; y: number; view: View; unitsPerPx: number };

// The pointer in SVG units: track points are in viewBox units, not screen pixels.
function toSvgPoint(svg: SVGSVGElement, e: { clientX: number; clientY: number }) {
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
// Lap mode (the run has lap percents, see useLapMode): only the picked laps are drawn, each in
// its lap strip color. The car and handles ride the active lap (the strip's
// outlined one), and the window they set is a stretch of the lap in lap percent:
// every picked lap highlights the same stretch, and the charts zoom to it.
//
// zoomable (the expanded map): scroll zooms about the pointer, dragging empty space pans.
export function TrackMap({ zoomable = false }: { zoomable?: boolean }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const ghostRef = useRef<SVGGElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const panRef = useRef<Pan | null>(null);
  const [dragMode, setDragMode] = useState<DragMode | null>(null);
  // The zoomed-in part of the drawing; null shows all of it.
  const [view, setView] = useState<View | null>(null);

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

  // Lap mode: the ideal lap, drawn as the track under the laps. While it's loaded,
  // the slider rides it in lap percent (useIdealSlider) instead of the active lap's
  // recorded positions, so it moves smoothly with nothing to snap to.
  const idealLap = useRunIdealLap();
  const idealShape = useMemo(
    () =>
      track && lapScope && idealLap
        ? projectIdealLap(track, idealLap.positions, idealLap.lap_percent)
        : null,
    [track, lapScope, idealLap],
  );
  const ideal = useIdealSlider();
  const idealSelectionRef = ideal.selectionRef;
  const idealUpdate = ideal.update;
  const idealCommit = ideal.commit;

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
  // With the ideal lap, its first point: exactly where every lap is 0%.
  const finishLine = useMemo(() => {
    if (track && idealShape) return idealTickAt(track, idealShape, 0, START_HALF_LENGTH);
    const secondLap = laps?.[1];
    return track && lapScope && secondLap
      ? tickAt(track, anchorAt(track, secondLap.window[0]), START_HALF_LENGTH)
      : null;
  }, [track, idealShape, lapScope, laps]);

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

  // Zoomed in, the car and handles are drawn smaller so they stay the same size on screen.
  const markerScale = view && track ? view.width / track.viewSize.width : 1;

  // The selection's layers, on every drag move.
  const idealSelection = ideal.selection;
  const shape = useMemo(() => {
    if (track && idealShape) {
      const [from, to] = percentSelectionWindow(idealSelection);
      const ends = [idealPointAt(idealShape, from), idealPointAt(idealShape, to)] as const;
      const car = idealPointAt(idealShape, idealSelection.center);
      const nearest = Math.min(...ends.map((end) => Math.hypot(end.x - car.x, end.y - car.y)));
      return {
        // Lap mode draws the window as the ideal lap's red band (idealTrack).
        window: "",
        car: {
          x: car.x,
          y: car.y,
          heading: idealHeadingAt(idealShape, idealSelection.center),
          hitRadius: clamp(nearest / 2, CAR_HIT_MIN_RADIUS, CAR_HIT_RADIUS),
        },
        edges: [
          idealTickAt(track, idealShape, from, HANDLE_HALF_LENGTH),
          idealTickAt(track, idealShape, to, HANDLE_HALF_LENGTH),
        ] as const,
      };
    }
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
        // In the car's own units, which markerScale shrinks.
        hitRadius: clamp(nearest / 2 / markerScale, CAR_HIT_MIN_RADIUS, CAR_HIT_RADIUS),
      },
      edges: [
        tickAt(track, ends[0], HANDLE_HALF_LENGTH * markerScale),
        tickAt(track, ends[1], HANDLE_HALF_LENGTH * markerScale),
      ] as const,
    };
  }, [track, selection, markerScale, idealShape, idealSelection]);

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
    if (idealShape) return percentSelectionWindow(idealSelection);
    if (!track || !selection) return null;
    const [from, to] = selectionWindow(track, selection);
    const a = lapPercentAt(track, lapScope.lap, from, lapScope.lapPercent);
    const b = lapPercentAt(track, lapScope.lap, to, lapScope.lapPercent);
    return a === null || b === null ? null : [Math.min(a, b), Math.max(a, b)];
  }, [track, selection, lapScope, dragMode, committedPercent, idealShape, idealSelection]);

  // While the car is dragged, the charts mark where it is (carCursor), in their x
  // units: run time, or lap percent in lap mode.
  const { setCarCursor } = useDashboardActions();
  const carCursor = useMemo((): number | null => {
    if (dragMode !== "car") return null;
    if (idealShape) return idealSelection.center;
    if (!track || !selection) return null;
    return lapScope
      ? lapPercentAt(track, lapScope.lap, selection.center, lapScope.lapPercent)
      : selection.center;
  }, [dragMode, idealShape, idealSelection, track, selection, lapScope]);
  useEffect(() => setCarCursor(carCursor), [carCursor, setCarCursor]);
  useEffect(() => () => setCarCursor(null), [setCarCursor]);

  const idealPath = useMemo(() => (idealShape ? idealLapPath(idealShape) : ""), [idealShape]);
  const idealTrack = useMemo(
    () =>
      idealShape
        ? {
            path: idealPath,
            // No window yet means the whole lap: the band covers all of it, so it's
            // clear the slider can go anywhere round, data or not.
            window: percentWindow ? idealLapSection(idealShape, percentWindow) : idealPath,
          }
        : null,
    [idealShape, idealPath, percentWindow],
  );

  // Lap mode: each picked lap whole, and its stretch inside the window. A window
  // through the start/finish line carries on into the laps either side, like the
  // charts: before 0% it's the previous lap's end, past 100% the next lap's start,
  // each drawn in its own lap's color (as in the charts), not this lap's.
  const lapPaths = useMemo((): LapPath[] => {
    if (!track || !lapScope || !laps) return [];
    const { lapPercent } = lapScope;
    const partsOf = (lap: Lap, window: readonly [number, number]) => {
      const { prev, next } = lapNeighbours(laps, lap.id);
      return splitLapPercentWindow(window).flatMap((piece) => {
        const owner = piece.lap === -1 ? prev : piece.lap === 1 ? next : lap;
        const span = owner ? lapPercentSpan(track, owner, piece.window, lapPercent) : null;
        return owner && span
          ? [
              {
                d: windowPath(track, span[0], span[1]),
                color: seriesColor(lapSeries(selectedLaps, owner.id)),
              },
            ]
          : [];
      });
    };
    return laps
      .filter((lap) => selectedLaps.includes(lap.id))
      .map((lap): LapPath => {
        const whole = lapPercentSpan(track, lap, [0, 100], lapPercent) ?? lap.window;
        return {
          lapId: lap.id,
          color: seriesColor(lapSeries(selectedLaps, lap.id)),
          whole: windowPath(track, whole[0], whole[1]),
          parts: percentWindow ? partsOf(lap, percentWindow) : null,
        };
      });
  }, [track, lapScope, laps, selectedLaps, percentWindow]);

  // Hover in the charts shows as a faded ghost car, pointing along the track.
  // Moved directly, not through React state, so the map doesn't re-render per frame.
  const placeGhost = (at: { x: number; y: number; heading: number } | null) => {
    const ghost = ghostRef.current;
    if (!ghost) return;
    ghost.setAttribute("visibility", at ? "visible" : "hidden");
    // Scaled like the real car, so it stays the car's size when the map is zoomed.
    if (at) {
      ghost.setAttribute(
        "transform",
        `translate(${at.x} ${at.y}) rotate(${at.heading}) scale(${markerScale})`,
      );
    }
  };
  // Time charts: the run time, hidden where there's no fix (outside the run, in a dropout).
  useHoverTimeSubscription((t) => {
    if (!track || t === null || !positionAt(track, t)) return placeGhost(null);
    const pos = anchorAt(track, t);
    placeGhost({ ...pos, heading: headingAt(track, pos) });
  });
  // Lap charts: the lap percent, on the ideal lap the car rides in lap mode.
  useHoverPercentSubscription((percent) => {
    if (!idealShape || percent === null) return placeGhost(null);
    const at = wrapPercent(percent);
    placeGhost({ ...idealPointAt(idealShape, at), heading: idealHeadingAt(idealShape, at) });
  });

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setDragMode(null);
  }, []);

  const cancelDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    endDrag();
    if (drag.idealBefore) idealUpdate(drag.idealBefore);
    else update(drag.before);
  }, [update, idealUpdate, endDrag]);

  // Release: commit the window. Also reached if the pointer is lost or released
  // without a pointerup, so a drag can never get stuck following the pointer.
  const finishDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    endDrag();
    if (drag.idealBefore) idealCommit();
    else commit();
  }, [commit, idealCommit, endDrag]);

  // Pointer events end or cancel the drag only for the pointer that started it.
  const isDragPointer = (e: ReactPointerEvent) => dragRef.current?.pointerId === e.pointerId;
  const endPan = (e: ReactPointerEvent) => {
    if (panRef.current?.pointerId === e.pointerId) panRef.current = null;
  };
  // Zoomed in, a press that doesn't grab the car, a handle or the road drags the
  // map. Shared by the run and ideal-lap handlers, so panning works in every mode.
  const startPan = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>, unitsPerPx: number) => {
      const svg = svgRef.current;
      if (!svg || !view) return;
      const { clientX: x, clientY: y, pointerId } = e;
      panRef.current = { pointerId, x, y, view, unitsPerPx };
      e.preventDefault();
      try {
        svg.setPointerCapture(pointerId);
      } catch {
        // The pointer is already gone; nothing to pan.
      }
    },
    [view],
  );
  // Follows the pointer while panning; true if this move was a pan.
  const movePan = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const pan = panRef.current;
      if (!pan || !track || e.pointerId !== pan.pointerId) return false;
      const dx = (pan.x - e.clientX) * pan.unitsPerPx;
      const dy = (pan.y - e.clientY) * pan.unitsPerPx;
      setView(panView(pan.view, track.viewSize, dx, dy));
      return true;
    },
    [track],
  );
  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    endPan(e);
    if (isDragPointer(e)) finishDrag();
  };
  const handlePointerCancel = (e: ReactPointerEvent<SVGSVGElement>) => {
    endPan(e);
    if (isDragPointer(e)) cancelDrag();
  };

  // Scroll (or pinch) to zoom about the pointer. A native listener: React's onWheel is
  // passive, so it couldn't stop the page from scrolling or zooming too.
  const hasMap = !!(track && base && shape);
  useEffect(() => {
    const svg = svgRef.current;
    if (!zoomable || !svg || !track) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = toSvgPoint(svg, e);
      if (!p) return;
      // Pinch arrives as ctrl+wheel with small deltas: scale those up.
      const factor = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.002));
      setView((v) => zoomView(v, track.viewSize, factor, p));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [zoomable, track, hasMap]);

  // Esc abandons the drag and puts the window back where it was.
  useEffect(() => {
    if (!dragMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelDrag();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragMode, cancelDrag]);

  // The ideal lap's slider, in lap percent.
  const handleIdealPointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      const current = idealSelectionRef.current;
      if (!svg || !idealShape || !selectionRef.current || dragRef.current) return;
      if (!e.isPrimary || e.button !== 0) return;
      const p = toSvgPoint(svg, e);
      if (!p) return;

      const role = (e.target as Element).closest("[data-handle]")?.getAttribute("data-handle");
      const start = { pointerId: e.pointerId, before: selectionRef.current, idealBefore: current };
      let drag: Drag;
      if (role === "car") {
        drag = { ...start, mode: "car", side: 1 };
      } else if (role === "start" || role === "end") {
        drag = { ...start, mode: "edge", side: role === "start" ? -1 : 1 };
      } else {
        // A press on the track moves the arrow there; empty space pans when zoomed in.
        const at = nearestIdealPercent(idealShape, p.x, p.y, undefined, ROAD_HIT_PX * p.unitsPerPx);
        if (at === null) {
          startPan(e, p.unitsPerPx);
          return;
        }
        drag = { ...start, mode: "car", side: 1 };
        idealUpdate({ ...current, center: at });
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
    [idealShape, idealSelectionRef, selectionRef, idealUpdate, startPan],
  );

  const handleIdealPointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (movePan(e)) return;
      const drag = dragRef.current;
      const svg = svgRef.current;
      const current = idealSelectionRef.current;
      if (!drag || !svg || !idealShape || e.pointerId !== drag.pointerId) return;
      if (e.buttons === 0) {
        finishDrag();
        return;
      }
      const p = toSvgPoint(svg, e);
      if (!p) return;

      if (drag.mode === "car") {
        // Following the stretch it's on: spots far round the lap are penalized.
        const at = nearestIdealPercent(idealShape, p.x, p.y, current.center);
        if (at !== null && at !== current.center) idealUpdate({ ...current, center: at });
        return;
      }
      // Edge: the held edge follows the pointer; the other mirrors it around the
      // arrow by the same lap percent.
      const [from, to] = percentSelectionWindow(current);
      const at = nearestIdealPercent(idealShape, p.x, p.y, drag.side < 0 ? from : to);
      if (at === null) return;
      const offset = at - current.center;
      if (offset !== 0) drag.side = offset < 0 ? -1 : 1;
      const half = Math.abs(offset);
      if (half !== current.half) idealUpdate({ ...current, half });
    },
    [idealShape, idealSelectionRef, idealUpdate, finishDrag, movePan],
  );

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
        // Lap mode: only the active lap's own road counts; anything else pans.
        const lap = lapScope?.lap;
        if (!hit || (lap && (hit.time < lap.window[0] || hit.time > lap.window[1]))) {
          startPan(e, p.unitsPerPx);
          return;
        }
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
    [track, selectionRef, update, lapScope, startPan],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (movePan(e)) return;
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
    [track, selectionRef, update, finishDrag, movePan],
  );

  // Whether the window is set, for the slider on screen.
  const shownApplied = idealShape ? ideal.applied : applied;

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
        view={view}
        markerScale={markerScale}
        pannable={view !== null}
        road={base.road}
        gaps={base.gaps}
        start={finishLine ?? base.start}
        lapMode={lapScope !== null}
        lapPaths={lapPaths}
        idealTrack={idealTrack}
        overlay={gpsLayer}
        window={shape.window}
        car={shape.car}
        edges={shape.edges}
        pending={!shownApplied && !dragMode}
        dragMode={dragMode}
        onPointerDown={idealShape ? handleIdealPointerDown : handlePointerDown}
        onPointerMove={idealShape ? handleIdealPointerMove : handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerUp}
      />

      {zoomable && (
        <div className={styles.footer}>
          <div className={styles.zoomButtons}>
            <IconButton
              label="Zoom in"
              onClick={() => setView((v) => zoomView(v, track.viewSize, 0.5))}
            >
              <ZoomIn />
            </IconButton>
            <IconButton
              label="Zoom out"
              onClick={() => setView((v) => zoomView(v, track.viewSize, 2))}
              disabled={!view}
            >
              <ZoomOut />
            </IconButton>
            <IconButton label="Fit track" onClick={() => setView(null)} disabled={!view}>
              <Scan />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  );
}

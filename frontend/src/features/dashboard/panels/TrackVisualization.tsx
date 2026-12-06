import { memo } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from "react";
import type { Point, Tick, View } from "@features/dashboard/utils/trackmap";
import { cx } from "@utils/classNames";
import styles from "./TrackMap.module.css";

export type DragMode = "car" | "edge";

// Lap mode: one picked lap, in its lap color (a CSS color).
export type LapPath = {
  lapId: number;
  color: string;
  whole: string;
  parts: { d: string; color: string }[] | null;
};

type PointerHandler = (e: ReactPointerEvent<SVGSVGElement>) => void;

export interface TrackVisualizationProps {
  svgRef: RefObject<SVGSVGElement | null>;
  // A faded copy of the car at the charts' hover point; TrackMap moves it directly.
  ghostRef: RefObject<SVGGElement | null>;
  // The drawing's size in SVG units; also sets the element's aspect ratio.
  viewSize: { width: number; height: number };
  // The zoomed-in part of the drawing (TrackMap zoomable); null or absent shows all of it.
  view?: View | null;
  // Scales the car, so zoomed in it stays the same size on screen. 1 when not zoomed.
  markerScale?: number;
  // Zoomed in: empty space can be dragged to pan, so show a grab cursor.
  pannable?: boolean;
  // Path `d` strings, in SVG units: the whole run, its dropouts, the window.
  road: string;
  gaps: string;
  window: string;
  // A line across the track where the run starts (the start/finish line in lap mode).
  start: Tick;
  // Lap mode: only the picked laps are drawn (`lapPaths`), each in its own color
  // with its part of the window highlighted, instead of the run and a red window.
  lapMode?: boolean;
  lapPaths?: readonly LapPath[];
  // Lap mode: the run's ideal lap drawn as the track under the laps (Figma "Track":
  // runoff, asphalt, edges, centerline), and its stretch inside the window, if any.
  idealTrack?: { path: string; window: string | null } | null;
  // Extra layers drawn over the road, under the window (e.g. GpsTraceLayer). Keep
  // it stable (memoised) so it doesn't defeat this component's memo.
  overlay?: ReactNode;
  // The car, pointing in its direction of travel (degrees, SVG rotation), and
  // the radius of its grab circle (SVG units): small enough not to cover the
  // handles, since the car is drawn above them.
  car: Point & { heading: number; hitRadius: number };
  // Lines across the track at the window's start and end; both are handles.
  edges: readonly [Tick, Tick];
  // The window is only a suggestion until it's committed: drawn fainter.
  pending: boolean;
  dragMode: DragMode | null;
  onPointerDown: PointerHandler;
  onPointerMove: PointerHandler;
  onPointerUp: PointerHandler;
  onPointerCancel: PointerHandler;
  onLostPointerCapture: PointerHandler;
}

// How far the "START" label sits past the outer end of the start line, in SVG units.
const LABEL_GAP = 1.2;

// "START" right beside the start line, continuing it past its outer end (away
// from the track): anchored at its near end, so it reads outward from the line.
function startLabel(tick: Tick) {
  const { outer } = tick;
  // The line's other end: the direction from it to `outer` points outward.
  const [ix, iy] =
    outer.x === tick.x1 && outer.y === tick.y1 ? [tick.x2, tick.y2] : [tick.x1, tick.y1];
  const length = Math.hypot(outer.x - ix, outer.y - iy) || 1;
  const dx = (outer.x - ix) / length;
  const dy = (outer.y - iy) / length;
  const across = Math.abs(dx) >= Math.abs(dy);
  return {
    x: outer.x + dx * LABEL_GAP,
    y: outer.y + dy * LABEL_GAP,
    // Mostly sideways: start or end at the line; mostly up/down: centred on it.
    textAnchor: across ? (dx >= 0 ? "start" : "end") : "middle",
    dominantBaseline: across ? "middle" : dy >= 0 ? "hanging" : "auto",
  } as const;
}

// A top-down open-wheel race car pointing along +x (rotated to the heading),
// centred on the car's position, in SVG units: about 6 long and 3.3 wide, drawn
// at 1.5x (RaceCar).
const CAR_BODY =
  "M3 0 L2 0.35 L0.9 0.45 L0.5 0.95 L-1.4 0.95 L-1.8 0.5 L-2.3 0.5 " +
  "L-2.3 -0.5 L-1.8 -0.5 L-1.4 -0.95 L0.5 -0.95 L0.9 -0.45 L2 -0.35 Z";
// Each tyre's [x, y] corner; front tyres are narrower than the rears.
const CAR_FRONT_TYRES = [
  [1, 0.85],
  [1, -1.45],
] as const;
const CAR_REAR_TYRES = [
  [-1.9, 1.05],
  [-1.9, -1.7],
] as const;

function RaceCar() {
  return (
    <g className={styles.carShape} transform="scale(1.5)">
      {CAR_FRONT_TYRES.map(([x, y]) => (
        <rect key={y} className={styles.carTyre} x={x} y={y} width={0.8} height={0.6} rx={0.15} />
      ))}
      {CAR_REAR_TYRES.map(([x, y]) => (
        <rect key={y} className={styles.carTyre} x={x} y={y} width={1} height={0.65} rx={0.15} />
      ))}
      {/* Front and rear wings. */}
      <rect className={styles.carBody} x={2.1} y={-1.4} width={0.45} height={2.8} rx={0.1} />
      <rect className={styles.carBody} x={-2.9} y={-1.3} width={0.6} height={2.6} rx={0.1} />
      <path className={styles.carBody} d={CAR_BODY} />
      <ellipse className={styles.carCockpit} cx={0.1} rx={0.5} ry={0.3} />
    </g>
  );
}

// The start line as a chequered flag strip (Figma "Track · S/F"): two rows of
// squares across the track, alternating light and dark, centred on the line. In
// SVG units, so it scales with the map like the road.
const CHECKER_COLUMNS = 8;

function checkerPaths(tick: Tick) {
  // One square's side along the line, and the same turned 90° to step across it.
  const ux = (tick.x2 - tick.x1) / CHECKER_COLUMNS;
  const uy = (tick.y2 - tick.y1) / CHECKER_COLUMNS;
  const nx = -uy;
  const ny = ux;
  const paths = { light: "", dark: "" };
  for (const row of [-1, 0]) {
    for (let col = 0; col < CHECKER_COLUMNS; col++) {
      const x = tick.x1 + ux * col + nx * row;
      const y = tick.y1 + uy * col + ny * row;
      const square =
        `M${x.toFixed(3)} ${y.toFixed(3)}` +
        `l${ux.toFixed(3)} ${uy.toFixed(3)}` +
        `l${nx.toFixed(3)} ${ny.toFixed(3)}` +
        `l${(-ux).toFixed(3)} ${(-uy).toFixed(3)}z`;
      if ((col + row) % 2 === 0) paths.light += square;
      else paths.dark += square;
    }
  }
  return paths;
}

function StartLine({ tick }: { tick: Tick }) {
  const { light, dark } = checkerPaths(tick);
  return (
    <g className={styles.checker}>
      <path className={styles.checkerDark} d={dark} />
      <path className={styles.checkerLight} d={light} />
    </g>
  );
}

// A window edge: a bar across the track, like the ends of a range slider. Shaped
// differently from the car so it's clear which one moves and which one resizes.
function EdgeHandle({ tick, role }: { tick: Tick; role: "start" | "end" }) {
  const line = { x1: tick.x1, y1: tick.y1, x2: tick.x2, y2: tick.y2 };
  return (
    <g className={styles.handle} data-handle={role}>
      <title>Drag to resize the window</title>
      <line className={styles.handleOutline} {...line} />
      <line className={styles.handleBar} {...line} />
      <line className={styles.handleHit} {...line} />
    </g>
  );
}

export const TrackVisualization = memo(function TrackVisualization({
  svgRef,
  ghostRef,
  viewSize,
  road,
  gaps,
  window,
  start,
  lapMode = false,
  lapPaths = [],
  idealTrack = null,
  overlay,
  car,
  edges,
  pending,
  dragMode,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  view,
  markerScale = 1,
  pannable = false,
}: TrackVisualizationProps) {
  const label = startLabel(start);
  return (
    <svg
      ref={svgRef}
      viewBox={
        view
          ? `${view.x} ${view.y} ${view.width} ${view.height}`
          : `0 0 ${viewSize.width} ${viewSize.height}`
      }
      preserveAspectRatio="xMidYMid meet"
      style={{ aspectRatio: viewSize.width / viewSize.height }}
      className={cx(styles.stage, dragMode && styles.dragging, pannable && styles.pannable)}
      role="group"
      aria-label="Track map. Drag the car to move the selected window, or a handle to resize it."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
    >
      {lapMode && idealTrack && (
        <g className={styles.ideal}>
          <path className={styles.idealRunoff} d={idealTrack.path} />
          {/* A wider stroke under the asphalt shows as its two edge lines. */}
          <path className={styles.idealEdges} d={idealTrack.path} />
          <path className={styles.idealAsphalt} d={idealTrack.path} />
          <path className={styles.idealCenterline} d={idealTrack.path} />
          {idealTrack.window && <path className={styles.idealWindow} d={idealTrack.window} />}
        </g>
      )}

      {lapMode ? (
        lapPaths.map(({ lapId, color, whole, parts }) => (
          <g key={lapId} className={styles.lap} style={{ stroke: color }}>
            <path className={cx(styles.lapLine, parts !== null && styles.lapFaded)} d={whole} />
            {parts?.map((part, i) => (
              <path key={i} className={styles.lapPart} style={{ stroke: part.color }} d={part.d} />
            ))}
          </g>
        ))
      ) : (
        <>
          <path className={styles.roadCasing} d={road} />
          <path className={styles.road} d={road} />
          <path className={styles.gap} d={gaps} />
        </>
      )}

      <g className={styles.start}>
        <StartLine tick={start} />
        <text {...label}>START</text>
      </g>

      {!lapMode && (
        <g className={cx(styles.window, pending && styles.pending)}>
          <path className={styles.windowGlow} d={window} />
          <path className={styles.windowLine} d={window} />
        </g>
      )}

      {/* Over the laps and the window, so the readings show on top of them. */}
      {overlay}

      <EdgeHandle tick={edges[0]} role="start" />
      <EdgeHandle tick={edges[1]} role="end" />

      {/* Under the real car, so the car stays on top and grabbable. */}
      <g ref={ghostRef} className={styles.ghost} visibility="hidden">
        <circle className={styles.ghostHalo} r={5.7} />
        <RaceCar />
      </g>

      <g
        className={styles.car}
        data-handle="car"
        transform={`translate(${car.x} ${car.y}) rotate(${car.heading}) scale(${markerScale})`}
      >
        <title>Drag to move the window</title>
        <circle className={styles.carHalo} r={5.7} />
        <RaceCar />
        <circle className={styles.hitArea} r={car.hitRadius} />
      </g>
    </svg>
  );
});

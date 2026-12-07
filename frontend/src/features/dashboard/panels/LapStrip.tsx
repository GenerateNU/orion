import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import IconButton from "@components/ui/IconButton";
import Tooltip from "@components/ui/Tooltip";
import { seriesColor } from "@components/charts/series";
import { useLaps } from "@features/dashboard/data/useDashboardData";
import {
  useActiveLap,
  useDashboardActions,
  useDashboardRun,
  useSelectedLaps,
} from "@features/dashboard/state/useDashboard";
import { lapSeries, stepLaps, type Lap } from "@features/dashboard/utils/laps";
import { cx } from "@utils/classNames";
import { describeError } from "@utils/describeError";
import { formatDuration, formatLapTime } from "@utils/format";
import styles from "./LapStrip.module.css";

const lapSeconds = (lap: Lap) => (lap.window[1] - lap.window[0]) / 1000;

const formatGap = (seconds: number) =>
  seconds < 60 ? `+${seconds.toFixed(2)}s` : `+${formatLapTime(seconds)}`;

// Figma "Laps · lap strip": every lap in run order with arrows either side.
//   click            only that lap
//   shift/⌘-click    add or remove a lap to compare (the last one can't be removed)
// A lap is always picked: lap 1 when the dashboard opens with none in the URL.
//   ‹ › or ← →       move the active lap (the last one clicked) to the previous /
//                    next lap that isn't picked; the other picked laps stay
export default function LapStrip() {
  const { run } = useDashboardRun();
  const { laps, lapsIsLoading, lapsError } = useLaps();
  const selected = useSelectedLaps();
  const active = useActiveLap();
  const { selectLaps, selectDefaultLap } = useDashboardActions();
  const buttons = useRef(new Map<number, HTMLButtonElement>());

  // Opened with no lap picked (e.g. from the Runs calendar): pick the first.
  const firstLap = laps?.[0]?.id;
  const noneSelected = selected.length === 0;
  useEffect(() => {
    if (noneSelected && firstLap !== undefined) {
      selectDefaultLap(firstLap);
    }
  }, [noneSelected, firstLap, selectDefaultLap]);

  // Keep the active lap in view as the arrows walk it along the strip.
  useEffect(() => {
    if (active !== null) {
      buttons.current.get(active)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [active]);

  const header = (summary?: string) => (
    <div className={styles.header}>
      <h2 className={styles.title}>Laps{laps && laps.length > 0 ? ` · ${laps.length}` : ""}</h2>
      {summary && <span className={styles.summary}>{summary}</span>}
    </div>
  );

  if (lapsError) {
    return (
      <div className={styles.strip}>
        {header()}
        <p className={styles.note}>Couldn't load laps: {describeError(lapsError)}</p>
      </div>
    );
  }
  if (lapsIsLoading || !laps) {
    return (
      <div className={styles.strip}>
        {header()}
        <p className={styles.note}>Loading laps…</p>
      </div>
    );
  }
  if (laps.length === 0) {
    return (
      <div className={styles.strip}>
        {header()}
        <p className={styles.note}>No laps yet.</p>
      </div>
    );
  }

  const ids = laps.map((lap) => lap.id);
  const best = laps.reduce((a, b) => (lapSeconds(b) < lapSeconds(a) ? b : a));
  const bestSeconds = lapSeconds(best);
  const previous = stepLaps(ids, selected, active, -1);
  const next = stepLaps(ids, selected, active, 1);

  const go = (step: ReturnType<typeof stepLaps>) => {
    if (!step) return;
    selectLaps(step.laps, step.active);
  };

  const pick = (lapId: number, event: MouseEvent) => {
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      selectLaps(
        selected.includes(lapId) ? selected.filter((id) => id !== lapId) : [...selected, lapId],
        lapId,
      );
    } else {
      selectLaps([lapId], lapId);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    go(event.key === "ArrowLeft" ? previous : next);
  };

  // The picked laps' count and the fastest one's time (one lap: its own time).
  const pickedLaps = laps.filter((l) => selected.includes(l.id));
  const fastest = pickedLaps.length
    ? pickedLaps.reduce((a, b) => (lapSeconds(b) < lapSeconds(a) ? b : a))
    : null;
  let summary: string;
  if (selected.length === 0) {
    summary = `Whole run · ${formatDuration(run?.duration_s ?? null)}`;
  } else if (!fastest) {
    summary = `${selected.length} ${selected.length === 1 ? "lap" : "laps"}`;
  } else if (selected.length === 1) {
    summary = `1 lap · ${formatLapTime(lapSeconds(fastest))}${fastest.id === best.id ? " · best lap" : ""}`;
  } else {
    summary = `${selected.length} laps · best ${formatLapTime(lapSeconds(fastest))}`;
  }

  return (
    <div className={styles.strip}>
      {header(summary)}
      <div className={styles.row} onKeyDown={onKeyDown}>
        <IconButton
          label={previous ? `Lap ${previous.active}` : "Previous lap"}
          disabled={!previous}
          onClick={() => go(previous)}
        >
          <ChevronLeft />
        </IconButton>
        <div className={styles.laps} role="group" aria-label="Laps">
          {laps.map((lap) => {
            const picked = selected.includes(lap.id);
            const seconds = lapSeconds(lap);
            const gap = seconds - bestSeconds;
            return (
              <Tooltip
                key={lap.id}
                content={`L${lap.id} · ${formatLapTime(seconds)} · ${lap.id === best.id ? "best lap" : formatGap(gap)}`}
              >
                <button
                  type="button"
                  ref={(el) => {
                    if (el) buttons.current.set(lap.id, el);
                    else buttons.current.delete(lap.id);
                  }}
                  className={cx(
                    styles.lap,
                    picked && styles.picked,
                    picked && selected.length > 1 && lap.id === active && styles.active,
                  )}
                  style={
                    picked ? { background: seriesColor(lapSeries(selected, lap.id)) } : undefined
                  }
                  aria-pressed={picked}
                  aria-label={`Lap ${lap.id}`}
                  onClick={(event) => pick(lap.id, event)}
                >
                  L{lap.id}
                </button>
              </Tooltip>
            );
          })}
        </div>
        <IconButton
          label={next ? `Lap ${next.active}` : "Next lap"}
          disabled={!next}
          onClick={() => go(next)}
        >
          <ChevronRight />
        </IconButton>
      </div>
    </div>
  );
}

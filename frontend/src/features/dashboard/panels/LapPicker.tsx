import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import IconButton from "@components/ui/IconButton";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import { seriesColor } from "@components/charts/series";
import { useLaps } from "@features/dashboard/data/useDashboardData";
import {
  nextUnpickedLap,
  useActiveLap,
  useDashboardActions,
  useSelectedLaps,
} from "@features/dashboard/state/useDashboard";
import { lapSeries } from "@features/dashboard/utils/laps";
import { cx } from "@utils/classNames";
import { formatLapTime } from "@utils/format";
import styles from "./LapPicker.module.css";

// How much of the strip the side arrows scroll, as a share of its width.
const SCROLL_SHARE = 0.8;

// The lap chips: every lap starts picked; click a lap to drop or pick it. "whole
// run" (or dropping every lap) shows the whole run over time, "all laps" picks
// every lap again. Picked
// laps take their chart color. ‹ › (or ←/→ inside the panel) swap the active lap,
// the one picked last, for the nearest unpicked lap either side.
export function LapPicker() {
  const { laps, lapsIsLoading, lapsError } = useLaps();
  const picked = useSelectedLaps();
  const active = useActiveLap();
  const { toggleLap, moveLap, selectLaps, selectAllLaps } = useDashboardActions();
  const stripRef = useRef<HTMLDivElement>(null);

  // Keep the active lap's chip in view as the stepper moves it.
  useLayoutEffect(() => {
    if (active === null) return;
    const chip = stripRef.current?.querySelector(`[data-lap="${active}"]`);
    chip?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  const ids = laps?.map((lap) => lap.id) ?? [];
  const canMove = (step: -1 | 1) =>
    active !== null && nextUnpickedLap(ids, picked, active, step) !== null;
  const move = (step: -1 | 1) => {
    if (active !== null) moveLap(picked, active, step);
  };
  const scroll = (direction: -1 | 1) => {
    const strip = stripRef.current;
    strip?.scrollBy({ left: direction * strip.clientWidth * SCROLL_SHARE, behavior: "smooth" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    move(e.key === "ArrowLeft" ? -1 : 1);
  };

  return (
    <div className={styles.picker} onKeyDown={onKeyDown}>
      <div className={styles.header}>
        <h2 id="laps-heading" className={styles.heading}>
          Laps{laps ? ` · ${laps.length}` : ""}
        </h2>
        <div className={styles.status}>
          {active === null ? (
            laps &&
            laps.length > 0 && (
              <>
                <span>Whole run ·</span>
                <button type="button" className={styles.step} onClick={selectAllLaps}>
                  all laps
                </button>
              </>
            )
          ) : (
            <>
              <span>
                {picked.length} {picked.length === 1 ? "lap" : "laps"} ·
              </span>
              <button
                type="button"
                className={styles.step}
                aria-label={`Move L${active} to the previous lap`}
                title="Previous lap (←)"
                disabled={!canMove(-1)}
                onClick={() => move(-1)}
              >
                ‹
              </button>
              <button
                type="button"
                className={styles.step}
                aria-label={`Move L${active} to the next lap`}
                title="Next lap (→)"
                disabled={!canMove(1)}
                onClick={() => move(1)}
              >
                ›
              </button>
              <span>move L{active} ·</span>
              {picked.length < ids.length && (
                <>
                  <button type="button" className={styles.step} onClick={selectAllLaps}>
                    all laps
                  </button>
                  <span>·</span>
                </>
              )}
              <button type="button" className={styles.step} onClick={() => selectLaps([])}>
                whole run
              </button>
            </>
          )}
        </div>
      </div>

      {lapsError ? (
        <ErrorState error={lapsError} />
      ) : lapsIsLoading || !laps ? (
        <p className={styles.hint}>Loading laps…</p>
      ) : laps.length === 0 ? (
        <EmptyState message="No laps detected. Run the pipeline to find them." />
      ) : (
        <div className={styles.row}>
          <IconButton label="Scroll laps left" onClick={() => scroll(-1)}>
            <ChevronLeft />
          </IconButton>
          <div ref={stripRef} className={styles.strip} role="group" aria-labelledby="laps-heading">
            {laps.map((lap) => {
              const series = lapSeries(picked, lap.id);
              return (
                <button
                  key={lap.id}
                  type="button"
                  data-lap={lap.id}
                  className={cx(
                    styles.chip,
                    series !== null && styles.picked,
                    lap.id === active && styles.active,
                  )}
                  style={series !== null ? { background: seriesColor(series) } : undefined}
                  aria-pressed={series !== null}
                  title={`Lap ${lap.id} · ${formatLapTime(lap.durationS)}`}
                  onClick={() => toggleLap(lap.id)}
                >
                  L{lap.id}
                </button>
              );
            })}
          </div>
          <IconButton label="Scroll laps right" onClick={() => scroll(1)}>
            <ChevronRight />
          </IconButton>
        </div>
      )}
    </div>
  );
}

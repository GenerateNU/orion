import { useEffect, useRef, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import DayRunRow from "@components/runs/DayRunRow";
import SelectedRunDetails from "@components/runs/SelectedRunDetails";
import EmptyState from "@components/ui/EmptyState";
import { formatDayHeading, formatDayShort, type DayKey } from "@utils/calendar";
import type { RunRow } from "@utils/runRows";
import styles from "./DayRunsPanel.module.css";

type DayRunsPanelProps = {
  day: DayKey;
  // The day's runs, by status, then time.
  runs: readonly RunRow[];
  selectedRunId: string | null;
  pendingRunId: string | null;
  // Shown under the heading on every day: a RunSearch.
  search: ReactNode;
  // When the day has no runs: the closest earlier and later days that do.
  nearestDays: readonly { day: DayKey; runCount: number }[];
  onSelectRun: (runId: string) => void;
  onSelectDay: (day: DayKey) => void;
  onQueue: (runId: string) => void;
};

const plural = (count: number) => (count === 1 ? "1 run" : `${count} runs`);

// Figma "Runs on the selected day": the side panel beside the calendar, always
// open on the selected day (today by default). Search, then the day's runs by
// time, scrolling past about four so the selected run's details below always stay
// in view. A day without runs points to the nearest days that have some.
export default function DayRunsPanel({
  day,
  runs,
  selectedRunId,
  pendingRunId,
  search,
  nearestDays,
  onSelectRun,
  onSelectDay,
  onQueue,
}: DayRunsPanelProps) {
  const listRef = useRef<HTMLUListElement>(null);
  // The list scrolls past ~4 runs: keep the selected one in view (e.g. picked from search).
  useEffect(() => {
    listRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedRunId, day]);

  const selected = runs.find((run) => run.runId === selectedRunId) ?? null;

  return (
    <aside className={styles.panel} aria-labelledby="day-panel-heading">
      <div className={styles.text}>
        <h2 id="day-panel-heading" className={styles.heading}>
          {formatDayHeading(day)}
        </h2>
        {runs.length > 0 && (
          <p className={styles.description}>{plural(runs.length)} · Click a run to see stats</p>
        )}
      </div>

      {search}

      {runs.length === 0 ? (
        <>
          <EmptyState message={`No runs on ${formatDayHeading(day)}.`} />
          {nearestDays.length > 0 && (
            <section className={styles.nearest} aria-labelledby="nearest-days-heading">
              <h3 id="nearest-days-heading" className={styles.nearestHeading}>
                Nearest days with runs
              </h3>
              <ul className={styles.nearestList}>
                {nearestDays.map((nearest) => (
                  <li key={nearest.day}>
                    <button
                      type="button"
                      className={styles.nearestDay}
                      onClick={() => onSelectDay(nearest.day)}
                    >
                      <span className={styles.nearestDate}>{formatDayShort(nearest.day)}</span>
                      <span className={styles.nearestCount}>{plural(nearest.runCount)}</span>
                      <ChevronRight aria-hidden="true" size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : (
        <>
          {/* Column titles, lined up with DayRunRow's; screen readers get them from
              each row's sr-only text. */}
          <div className={styles.columns} aria-hidden="true">
            <span className={styles.columnRun}>
              <span>Run</span>
            </span>
            <span className={styles.columnDuration}>Duration</span>
            <span className={styles.columnStatus}>Status</span>
          </div>
          <ul ref={listRef} className={styles.runs} aria-label={`Runs on ${formatDayHeading(day)}`}>
            {runs.map((run) => (
              <li key={run.runId}>
                <DayRunRow
                  row={run}
                  selected={run.runId === selectedRunId}
                  onSelect={onSelectRun}
                />
              </li>
            ))}
          </ul>
        </>
      )}

      {selected && (
        <SelectedRunDetails
          // Remount per run so a half-finished rename doesn't carry over.
          key={selected.runId}
          row={selected}
          isPending={selected.runId === pendingRunId}
          onQueue={onQueue}
        />
      )}
    </aside>
  );
}

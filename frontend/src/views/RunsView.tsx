import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import MonthCalendar from "@components/calendar/MonthCalendar";
import ResizeHandle from "@components/layout/ResizeHandle";
import TopBar from "@components/layout/TopBar";
import DayRunsPanel from "@components/runs/DayRunsPanel";
import RunSearch from "@components/runs/RunSearch";
import Button from "@components/ui/Button";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import Notice from "@components/ui/Notice";
import { showToast } from "@components/ui/toastStore";
import { usePipelineMutations } from "@hooks/usePipelineRuns";
import { useRunRows } from "@hooks/useRunRows";
import { useSyncRuns } from "@hooks/useRuns";
import {
  addMonths,
  groupRunsByDay,
  monthOfDay,
  runDayKey,
  toDayKey,
  toMonthKey,
  type DayKey,
} from "@utils/calendar";
import { describeError } from "@utils/describeError";
import type { RunRow } from "@utils/runRows";
import type { RunSyncResponse } from "@schemas/run.schema";
import type { RunsSearch } from "@utils/runsSearchParams";
import styles from "./RunsView.module.css";

const NO_RUNS: readonly RunRow[] = [];

// The day panel's width once the user has dragged it; the default is a third of the
// page (RunsView.module.css). Remembered per browser.
const PANEL_WIDTH_KEY = "orion.runs.panelWidth";
const PANEL_MIN_WIDTH = 360;
// Width the calendar always keeps beside the panel (the 504px in the CSS is this
// plus the handle).
const CALENDAR_MIN_WIDTH = 480;
const HANDLE_WIDTH = 24;

function readPanelWidth(): number | null {
  try {
    const value = Number(localStorage.getItem(PANEL_WIDTH_KEY));
    return value >= PANEL_MIN_WIDTH ? value : null;
  } catch {
    return null;
  }
}

function storePanelWidth(width: number | null) {
  try {
    if (width === null) localStorage.removeItem(PANEL_WIDTH_KEY);
    else localStorage.setItem(PANEL_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Storage blocked (private window…): the width just isn't remembered.
  }
}

// The toast shown once a Penelope sync lands.
function announceSync({ added, updated }: RunSyncResponse) {
  if (added === 0 && updated === 0) {
    showToast("success", "Runs are up to date with Penelope");
    return;
  }
  const parts = [];
  if (added > 0) parts.push(added === 1 ? "1 new run" : `${added} new runs`);
  if (updated > 0) parts.push(updated === 1 ? "1 run updated" : `${updated} runs updated`);
  showToast("success", `Synced from Penelope: ${parts.join(", ")}`);
}

// Figma "Runs · Calendar": every run on a month calendar. Clicking a day opens its
// runs in a side panel; a selected run opens its dashboard. The month, day and run
// live in the URL (utils/runsSearchParams.ts) so Back from a dashboard returns here.
export default function RunsView() {
  const search = useSearch({ from: "/runs" });
  const navigate = useNavigate({ from: "/runs" });
  const { runRows, runRowsIsLoading, runRowsError, pipelineRunsError } = useRunRows();
  const { triggerPipeline, triggerPipelineError } = usePipelineMutations();
  const { syncRuns, isSyncingRuns, syncRunsError } = useSyncRuns();

  // Pull new Penelope runs into OrionDB each time the page opens. The list renders
  // from OrionDB meanwhile and refreshes when the sync lands. The ref keeps
  // StrictMode's double mount from syncing twice.
  const hasSynced = useRef(false);
  useEffect(() => {
    if (hasSynced.current) return;
    hasSynced.current = true;
    syncRuns(undefined, { onSuccess: announceSync });
  }, [syncRuns]);

  const runsByDay = useMemo(() => groupRunsByDay(runRows), [runRows]);
  const undatedCount = useMemo(() => runRows.filter((row) => !runDayKey(row)).length, [runRows]);

  const today = toDayKey(new Date());
  // The day panel is open by default, on today, even when it has no runs.
  const selectedDay = search.closed ? null : (search.day ?? today);
  const month = search.month ?? (selectedDay ? monthOfDay(selectedDay) : toMonthKey(new Date()));
  const dayRuns = (selectedDay && runsByDay.get(selectedDay)) || NO_RUNS;
  // A lone run is selected straight away (also on the default day, which has no ?run).
  const selectedRunId = search.run ?? (dayRuns.length === 1 ? dayRuns[0].runId : null);

  // In-page selection replaces the history entry; opening a dashboard pushes one.
  const setSearch = useCallback(
    (next: RunsSearch) => navigate({ search: next, replace: true }),
    [navigate],
  );

  const handleSelectDay = useCallback(
    (day: DayKey) => {
      if (day === selectedDay) {
        setSearch({ month, closed: true });
        return;
      }
      // A lone run is selected straight away; with several the user picks one.
      const runs = runsByDay.get(day) ?? [];
      setSearch({
        month: monthOfDay(day),
        day,
        run: runs.length === 1 ? runs[0].runId : undefined,
      });
    },
    [month, runsByDay, selectedDay, setSearch],
  );

  const handleSelectRun = useCallback(
    // The day is written out: the default day (today) isn't in the URL, and a run
    // without a day would be dropped.
    (runId: string) => setSearch({ ...search, day: selectedDay ?? undefined, run: runId }),
    [search, selectedDay, setSearch],
  );

  const handleSearchSelect = useCallback(
    (row: RunRow) => {
      const day = runDayKey(row);
      if (day) setSearch({ month: monthOfDay(day), day, run: row.runId });
    },
    [setSearch],
  );

  // Resizing the day panel: the width is measured when a drag starts, so the default
  // (a third of the page) works as a starting point too.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [panelWidth, setPanelWidth] = useState(readPanelWidth);
  const resizeStartWidth = useRef(0);
  const maxPanelWidth = () =>
    Math.max(
      PANEL_MIN_WIDTH,
      (bodyRef.current?.clientWidth ?? 0) - CALENDAR_MIN_WIDTH - HANDLE_WIDTH,
    );
  const handleResizeStart = () => {
    const panel = bodyRef.current?.lastElementChild;
    resizeStartWidth.current = panel?.getBoundingClientRect().width ?? PANEL_MIN_WIDTH;
  };
  const handleResize = (deltaX: number) => {
    // The panel is on the right: dragging left widens it.
    const width = Math.min(
      maxPanelWidth(),
      Math.max(PANEL_MIN_WIDTH, resizeStartWidth.current - deltaX),
    );
    setPanelWidth(width);
    storePanelWidth(width);
  };
  const handleResetWidth = () => {
    setPanelWidth(null);
    storePanelWidth(null);
  };

  const [pendingRunId, setPendingRunId] = useState<string | null>(null);
  const handleQueue = useCallback(
    async (runId: string) => {
      setPendingRunId(runId);
      try {
        await triggerPipeline({ run_id: runId });
      } catch {
        // Shown above the calendar via triggerPipelineError.
      } finally {
        setPendingRunId(null);
      }
    },
    [triggerPipeline],
  );

  return (
    <>
      <h1 className="sr-only">Runs</h1>
      <TopBar
        className={styles.topBar}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => syncRuns(undefined, { onSuccess: announceSync })}
              disabled={isSyncingRuns}
              title="Copy new runs from Penelope into Orion"
            >
              <RefreshCw aria-hidden="true" />
              {isSyncingRuns ? "Syncing…" : "Sync from Penelope"}
            </Button>
            <RunSearch rows={runRows} onSelect={handleSearchSelect} />
          </>
        }
      />

      {syncRunsError && !isSyncingRuns && (
        <Notice tone="warning" title="Couldn't sync runs from Penelope">
          New runs may be missing; runs already in Orion are shown. {describeError(syncRunsError)}
        </Notice>
      )}

      {pipelineRunsError && (
        <Notice tone="warning" title="Pipeline jobs couldn't be loaded">
          Statuses may be out of date. {describeError(pipelineRunsError)}
        </Notice>
      )}
      {triggerPipelineError && (
        <Notice tone="error" title="Couldn't queue the pipeline">
          {describeError(triggerPipelineError)}
        </Notice>
      )}
      {undatedCount > 0 && (
        <Notice tone="info" title="Some runs have no date">
          {undatedCount === 1 ? "1 run has" : `${undatedCount} runs have`} no recorded time, so{" "}
          {undatedCount === 1 ? "it isn't" : "they aren't"} on the calendar.
        </Notice>
      )}

      {runRowsIsLoading ? (
        <LoadingState message="Loading runs…" />
      ) : runRowsError ? (
        <ErrorState error={runRowsError} />
      ) : (
        <div
          ref={bodyRef}
          className={styles.body}
          data-panel-open={selectedDay !== null}
          style={
            panelWidth === null
              ? undefined
              : ({ "--panel-width": `${panelWidth}px` } as CSSProperties)
          }
        >
          <MonthCalendar
            month={month}
            runsByDay={runsByDay}
            selectedDay={selectedDay}
            today={today}
            onSelectDay={handleSelectDay}
            onMonthChange={(delta) => setSearch({ ...search, month: addMonths(month, delta) })}
            onMonthSelect={(next) => setSearch({ ...search, month: next })}
            // Back to today: its month, with its day selected (and the panel open).
            onToday={() => setSearch({ month: monthOfDay(today), day: today })}
          />
          {selectedDay && (
            <ResizeHandle
              className={styles.resizeHandle}
              label="Resize day panel"
              value={panelWidth ?? undefined}
              min={PANEL_MIN_WIDTH}
              max={maxPanelWidth()}
              onResizeStart={handleResizeStart}
              onResize={handleResize}
              onReset={handleResetWidth}
            />
          )}
          {selectedDay && (
            <DayRunsPanel
              day={selectedDay}
              runs={dayRuns}
              selectedRunId={selectedRunId}
              pendingRunId={pendingRunId}
              onSelectRun={handleSelectRun}
              onQueue={handleQueue}
              onClose={() => setSearch({ month, closed: true })}
            />
          )}
        </div>
      )}
    </>
  );
}

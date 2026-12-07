import { useEffect, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import PipelineLoader, { type PipelineLoaderState } from "@components/runs/PipelineLoader";
import RunActions from "@components/runs/RunActions";
import RunTitle from "@components/runs/RunTitle";
import Button, { ButtonLink } from "@components/ui/Button";
import StatTile from "@components/ui/StatTile";
import { useRunLapSummary } from "@hooks/useRuns";
import { runName } from "@utils/calendar";
import { formatLapTime } from "@utils/format";
import type { RunRow } from "@utils/runRows";
import styles from "./SelectedRunDetails.module.css";

// How long the loader stays after the job ends, so its finish plays out: done is
// over by 1.7s, failed by 6.1s (the .done / .failed timelines in
// PipelineLoader.module.css).
const ENDING_MS = { done: 1800, failed: 6200 };

type SelectedRunDetailsProps = {
  row: RunRow;
  // A pipeline request for this run is in flight.
  isPending: boolean;
  onQueue: (runId: string) => void;
};

// Figma "Selected run": the run's name (renamable once it's in OrionDB, with Re-run
// once it's loaded), its headline numbers, why it failed, then its main action:
// Open dashboard when it has data, otherwise RunActions (Queue pipeline, or Open
// dashboard for a failed run that got past cleaning).
// While the pipeline is queued or running, the PipelineLoader shows below.
export default function SelectedRunDetails({ row, isPending, onQueue }: SelectedRunDetailsProps) {
  const isRunning = row.status === "processing" || row.status === "queued";

  // When this run's job ends, the loader stays a moment: the car zooms off if it
  // succeeded, blows up if it failed. Not when another run is picked.
  const [previous, setPrevious] = useState({ runId: row.runId, isRunning });
  const [ending, setEnding] = useState<"done" | "failed" | null>(null);
  if (previous.runId !== row.runId || previous.isRunning !== isRunning) {
    setPrevious({ runId: row.runId, isRunning });
    const ended = previous.runId === row.runId && previous.isRunning;
    setEnding(
      ended && row.status === "loaded"
        ? "done"
        : ended && row.status === "failed"
          ? "failed"
          : null,
    );
  }
  useEffect(() => {
    if (!ending) return;
    const timer = setTimeout(() => setEnding(null), ENDING_MS[ending]);
    return () => clearTimeout(timer);
  }, [ending]);
  const loaderState: PipelineLoaderState | null =
    ending ?? (row.status === "queued" ? "queued" : row.status === "processing" ? "running" : null);

  // Only runs in OrionDB have laps; others would 404.
  const { lapSummary, lapSummaryIsLoading, lapSummaryError } = useRunLapSummary(row.runId, {
    enabled: row.canOpen,
  });
  const lapsNote = lapSummaryIsLoading
    ? "Loading…"
    : lapSummaryError
      ? "Couldn't load laps"
      : undefined;

  // Re-run and Retry share the header spot; Retry when the last job failed.
  const retryLabel = row.status === "failed" ? "Retry" : "Re-run";

  return (
    <section className={styles.details} aria-labelledby="selected-run-heading">
      <div className={styles.header}>
        {/* Names live on the OrionDB run, which exists once a job has been queued. */}
        <RunTitle
          key={row.runId}
          run={row}
          canRename={row.inOrion}
          as="h3"
          id="selected-run-heading"
          className={styles.title}
        />
        {(row.status === "loaded" || row.status === "failed") && (
          <Button
            variant="secondary"
            size="sm"
            disabled={isPending}
            aria-label={`${isPending ? "Queuing pipeline" : `${retryLabel} pipeline`} for ${runName(row)}`}
            onClick={() => onQueue(row.runId)}
          >
            <RefreshCw aria-hidden="true" />
            {isPending ? "Queuing…" : retryLabel}
          </Button>
        )}
      </div>
      <div className={styles.stats}>
        <StatTile
          size="sm"
          label="Laps"
          value={lapSummary?.lap_count ? String(lapSummary.lap_count) : "—"}
          note={lapsNote}
        />
        <StatTile
          size="sm"
          label={
            lapSummary?.best_lap_id != null
              ? `Best lap · Lap ${lapSummary.best_lap_id}`
              : "Best lap"
          }
          value={formatLapTime(lapSummary?.best_lap_time_s ?? null)}
        />
      </div>
      {row.failureReason && (
        <p className={styles.failure} role="note">
          {row.failureReason}
        </p>
      )}
      {row.status === "loaded" || (isRunning && row.canOpen) ? (
        <div className={styles.action}>
          <ButtonLink
            to="/runs/$runId/dashboard"
            params={{ runId: row.runId }}
            disabled={!row.canOpen}
            aria-label={`Open dashboard for ${runName(row)}`}
          >
            Open dashboard <ArrowRight aria-hidden="true" />
          </ButtonLink>
        </div>
      ) : (
        (row.status === "not-processed" || row.status === "failed") && (
          <div className={styles.action}>
            <RunActions row={row} isPending={isPending} onQueue={onQueue} />
          </div>
        )
      )}
      {loaderState && (
        <PipelineLoader
          label={`${row.status === "queued" ? "Queued" : "Processing"}: ${runName(row)}`}
          detail={row.queuePosition !== null ? `· #${row.queuePosition} in queue` : undefined}
          state={loaderState}
        />
      )}
    </section>
  );
}

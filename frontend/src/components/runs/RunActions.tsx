import { ArrowRight } from "lucide-react";
import Button, { ButtonLink } from "@components/ui/Button";
import ProgressBar from "@components/ui/ProgressBar";
import type { RunRow } from "@utils/runRows";
import { cx } from "@utils/classNames";
import styles from "./RunActions.module.css";

type RunActionsProps = {
  row: RunRow;
  // A pipeline request for this run is in flight.
  isPending: boolean;
  onQueue: (runId: string) => void;
};

// The selected run's next action in the day panel (SelectedRunDetails), by status.
export default function RunActions({ row, isPending, onQueue }: RunActionsProps) {
  switch (row.status) {
    case "processing":
      // The backend reports no progress yet, so the bar is indeterminate.
      return (
        <div className={cx(styles.actions, styles.stacked)}>
          {row.latestJob && <span className={styles.meta}>Job #{row.latestJob.id}</span>}
          <ProgressBar label={`Processing run ${row.runId}`} />
        </div>
      );

    case "queued":
      return (
        <div className={styles.actions}>
          {row.queuePosition !== null && (
            <span className={styles.meta}>#{row.queuePosition} in queue</span>
          )}
        </div>
      );

    case "not-processed":
      return (
        <Button
          variant="primary"
          disabled={isPending}
          aria-label={`${isPending ? "Queuing…" : "Queue pipeline"} for run ${row.runId}`}
          onClick={() => onQueue(row.runId)}
        >
          {isPending ? "Queuing…" : "Queue pipeline"}
        </Button>
      );

    // A run that failed after its clean step (e.g. no position estimate) still has
    // sensor data to look at over time, so it can be opened as well as retried.
    case "failed": {
      const label = isPending ? "Queuing…" : "Retry pipeline";
      return (
        <div className={styles.actions}>
          <Button
            variant={row.canOpen ? "ghost" : "secondary"}
            disabled={isPending}
            aria-label={`${label} for run ${row.runId}`}
            onClick={() => onQueue(row.runId)}
          >
            {label}
          </Button>
          {row.canOpen && (
            <ButtonLink
              variant="secondary"
              to="/runs/$runId/dashboard"
              params={{ runId: row.runId }}
              aria-label={`Open dashboard for run ${row.runId}`}
            >
              Open dashboard <ArrowRight aria-hidden="true" />
            </ButtonLink>
          )}
        </div>
      );
    }

    case "loaded": {
      const rerunLabel = isPending ? "Queuing…" : "Re-run";
      return (
        <div className={styles.actions}>
          <Button
            variant="ghost"
            disabled={isPending}
            aria-label={`${isPending ? "Queuing pipeline" : "Re-run pipeline"} for run ${row.runId}`}
            onClick={() => onQueue(row.runId)}
          >
            {rerunLabel}
          </Button>
          <ButtonLink
            variant="secondary"
            to="/runs/$runId/dashboard"
            params={{ runId: row.runId }}
            disabled={!row.canOpen}
            aria-label={`Open dashboard for run ${row.runId}`}
          >
            Open dashboard <ArrowRight aria-hidden="true" />
          </ButtonLink>
        </div>
      );
    }
  }
}

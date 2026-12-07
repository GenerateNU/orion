import { ArrowRight } from "lucide-react";
import Button, { ButtonLink } from "@components/ui/Button";
import type { RunRow } from "@utils/runRows";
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
    case "queued":
      // SelectedRunDetails shows the PipelineLoader instead.
      return null;

    case "failed":
      // SelectedRunDetails shows Retry beside the run's name instead.
      return null;

    case "not-processed": {
      const label = isPending ? "Queuing…" : "Queue pipeline";
      return (
        <Button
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

    // A run that failed after cleaning (e.g. no track) can still be opened.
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

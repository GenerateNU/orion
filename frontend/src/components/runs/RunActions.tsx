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

    case "not-processed":
    case "failed": {
      const label = isPending
        ? "Queuing…"
        : row.status === "failed"
          ? "Retry pipeline"
          : "Queue pipeline";
      return (
        <Button
          variant={row.status === "failed" ? "secondary" : "primary"}
          disabled={isPending}
          aria-label={`${label} for run ${row.runId}`}
          onClick={() => onQueue(row.runId)}
        >
          {label}
        </Button>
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

import { useMemo } from "react";
import type { PipelineRunFilters } from "@schemas/pipeline.schema";
import { usePenelopeRuns } from "@hooks/usePenelopeRuns";
import { usePipelineRuns } from "@hooks/usePipelineRuns";
import { useRuns } from "@hooks/useRuns";
import { buildRunRows } from "@utils/runRows";

// The backend maximum; enough to cover every queued/running job and recent failures.
const RECENT_JOBS: PipelineRunFilters = { limit: 200 };

// Hook for the Runs table: every run with its pipeline status, newest first.
// One failed source doesn't hide the others; each error is returned separately.
export const useRunRows = () => {
  const { penelopeRuns, penelopeRunsIsLoading, penelopeRunsError } = usePenelopeRuns();
  // Every OrionDB run: rows can open the ones with sensor data and rename all of them.
  const { runs, runsIsLoading, runsError } = useRuns();
  const { pipelineRuns, pipelineRunsIsLoading, pipelineRunsError } = usePipelineRuns(RECENT_JOBS);

  const runRows = useMemo(
    () => buildRunRows({ penelopeRuns, orionRuns: runs, jobs: pipelineRuns }),
    [penelopeRuns, runs, pipelineRuns],
  );

  return {
    runRows,
    runRowsIsLoading: penelopeRunsIsLoading || runsIsLoading || pipelineRunsIsLoading,
    // Set only when neither source of runs answered, so there is nothing to list.
    runRowsError: penelopeRunsError && runsError ? runsError : null,
    penelopeRunsError,
    runsError,
    pipelineRunsError,
  };
};

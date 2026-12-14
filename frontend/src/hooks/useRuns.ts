import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ReferenceLapResponseSchema,
  RunLapSummaryResponseSchema,
  RunResponseSchema,
  type RunLapSummaryResponse,
  type RunListFilters,
  type RunResponse,
} from "@schemas/run.schema";
import axios from "@api/client";
import { penelopeRunKeys, runDataKeys, runKeys } from "@api/queryKeys";
import type { DataQueryOptions } from "@api/queryOptions";
import { apiUrls } from "@utils/urls";
import { z } from "zod";

const RunListSchema = z.array(RunResponseSchema);

// Hook for listing runs stored in OrionDB. `{ processed: true }` limits it to runs
// that can be opened (cleaned, even if a later step failed).
export const useRuns = (filters: RunListFilters = {}) => {
  const query = useQuery({
    queryKey: runKeys.list(filters),
    queryFn: async (): Promise<RunResponse[]> => {
      const { data } = await axios.get(apiUrls.runs(), { params: filters });

      const result = RunListSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
  });

  return {
    runs: query.data,
    runsIsLoading: query.isLoading,
    runsError: query.error,
    runsRefetch: query.refetch,
  };
};

// Hook for getting a single run
export const useRun = <TData = RunResponse>(
  runId: string | undefined,
  options: DataQueryOptions<RunResponse, TData> = {},
) => {
  const query = useQuery({
    ...options,
    queryKey: runKeys.detail(runId),
    queryFn: async (): Promise<RunResponse> => {
      if (!runId) {
        throw new Error("Run ID is required");
      }

      const { data } = await axios.get(apiUrls.run(runId));

      const result = RunResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    enabled: !!runId && (options.enabled ?? true),
  });

  return {
    run: query.data,
    runIsLoading: query.isLoading,
    runIsFetching: query.isFetching,
    runError: query.error,
    runRefetch: query.refetch,
  };
};

// Hook for a run's lap count and fastest lap (OrionDB `laps`). Under runDataKeys, so
// it refreshes when a pipeline job for the run finishes.
export const useRunLapSummary = <TData = RunLapSummaryResponse>(
  runId: string | undefined,
  options: DataQueryOptions<RunLapSummaryResponse, TData> = {},
) => {
  const query = useQuery({
    ...options,
    queryKey: runDataKeys.lapSummary(runId),
    queryFn: async (): Promise<RunLapSummaryResponse> => {
      if (!runId) {
        throw new Error("Run ID is required");
      }

      const { data } = await axios.get(apiUrls.lapSummary(runId));

      const result = RunLapSummaryResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    enabled: !!runId && (options.enabled ?? true),
  });

  return {
    lapSummary: query.data,
    lapSummaryIsLoading: query.isLoading,
    lapSummaryIsFetching: query.isFetching,
    lapSummaryError: query.error,
  };
};

// Hook for run mutations. Runs are created by the pipeline, so only rename and delete exist.
export const useRunMutations = () => {
  const queryClient = useQueryClient();

  // Renames a run; `name: null` clears it. Rejects with a 409 ApiError if another run
  // already has that name (ignoring case).
  const renameMutation = useMutation({
    mutationFn: async ({ runId, name }: { runId: string; name: string | null }) => {
      const { data } = await axios.patch(apiUrls.run(runId), { name });
      return RunResponseSchema.parse(data);
    },
    onSuccess: (run) => {
      queryClient.setQueryData(runKeys.detail(run.run_id), run);
      queryClient.invalidateQueries({ queryKey: runKeys.lists() });
    },
  });

  // Saves the lap to build the run's ideal lap from (null: automatic). Only saves it:
  // queue the lap progress step afterwards to apply it. Rejects with a 422 ApiError
  // if the run has no such lap (its laps were re-detected since they were loaded).
  const setReferenceLapMutation = useMutation({
    mutationFn: async ({ runId, lapId }: { runId: string; lapId: number | null }) => {
      const { data } = await axios.put(apiUrls.referenceLap(runId), {
        requested_lap_id: lapId,
      });
      return ReferenceLapResponseSchema.parse(data);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<RunLapSummaryResponse>(
        runDataKeys.lapSummary(saved.run_id),
        (summary) => summary && { ...summary, requested_lap_id: saved.requested_lap_id },
      );
    },
    // The laps shown may be out of date.
    onError: (_error, { runId }) => {
      queryClient.invalidateQueries({ queryKey: runDataKeys.metrics(runId) });
      queryClient.invalidateQueries({ queryKey: runDataKeys.lapSummary(runId) });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (runId: string) => {
      await axios.delete(apiUrls.run(runId));
    },
    onSuccess: (_data, runId) => {
      queryClient.removeQueries({ queryKey: runKeys.detail(runId) });
      queryClient.removeQueries({ queryKey: runDataKeys.all(runId) });
      queryClient.invalidateQueries({ queryKey: runKeys.lists() });
      queryClient.invalidateQueries({ queryKey: penelopeRunKeys.all });
    },
  });

  return {
    renameRun: renameMutation.mutateAsync,
    isRenamingRun: renameMutation.isPending,
    setReferenceLap: setReferenceLapMutation.mutateAsync,
    isSettingReferenceLap: setReferenceLapMutation.isPending,
    deleteRun: deleteMutation.mutateAsync,
    isDeletingRun: deleteMutation.isPending,
    deleteRunError: deleteMutation.error,
  };
};
